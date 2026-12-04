// btc-ledger bot: patient trend-following on BTC-quoted 15-minute candles.
//
// The idea, in one paragraph: crypto trends in BTC terms last hours, not
// minutes, and every trade costs 0.3%, so this bot trades rarely and only
// with the trend. It rides an asset while its fast EMA sits above its slow
// EMA, exits the moment that flips, and never chases a single candle. A
// portfolio-level circuit breaker is the second half of the design: the
// score multiplies final BTC by one minus the worst drawdown, so a 2%
// equity dip flattens everything and pauses new entries for six hours.
// That cap on drawdown is worth more than squeezing the last percent out
// of a rally.
//
// The bot keeps its own exact ledger (BigInt pBTC throughout) so it always
// knows its real BTC balance, its real quantities and its real total
// holdings E. Nothing is guessed from the outside: every fill is derived
// from the opens the replay itself sends, using the same arithmetic the
// house engine uses. Decisions are deterministic: same lines in, same
// lines out, no randomness, no clock, no network.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle per stdin line,
// exactly one JSON decision per line on stdout, nothing else either way.
//   in:  {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//   out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
// Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n; // pBTC per BTC; also 10^-12 units per whole unit
const START_PBTC = PBTC; // the bot starts with 1 BTC of paper money

// Strategy knobs. Chosen by backtesting the kit's practice window plus a
// time-reversed copy of it (a downtrend of the same volatility) and shuffled
// copies (no trend at all): the plateau, not a peak, so no single window
// decides them. See STRATEGY.md for the numbers.
const FAST_N = 12; // fast EMA length, in candles (3 hours)
const SLOW_N = 36; // slow EMA length, in candles (9 hours)
const WARMUP = SLOW_N + 1; // candles before the slow EMA is trusted
const BUY_PCT = 33; // percent of total holdings per entry, one asset at a time
const BREAKER_NUM = 98n; // flatten when equity falls under 98% of its peak
const BREAKER_DEN = 100n;
const REARM_NUM = 995n; // ...or re-arm early on a near-full recovery
const REARM_DEN = 1000n;
const COOLDOWN_STEPS = 24; // six hours flat after the breaker fires

const HOLD_LINE = '{"action":"hold"}\n';

/** One asset's trend state: two EMAs (plain doubles, seeded at first close). */
interface Trend {
  closes: number; // candles seen
  fast: number; // fast EMA of closes
  slow: number; // slow EMA of closes
  prevFast: number; // fast EMA one candle ago (for cross detection)
  prevSlow: number; // slow EMA one candle ago
  pending: PendingOrder | null;
}

interface PendingOrder {
  side: 'buy' | 'sell';
  t: number; // t of the line the order was decided on
  amount: bigint; // buy: pBTC spend; sell: quantity in 10^-12 units
}

/**
 * The bot's own ledger, mirroring the house engine exactly. Balances move
 * only when an order fills, and a fill is recognised from the next line
 * for that asset: the order decided on line t fills at the open of the
 * line closing at t + STEP_MS, and is rejected (no candle) when that
 * asset's next line closes later. Buys and sells of different assets never
 * depend on each other, so settling per asset, on its own next line, is
 * exact.
 */
class Ledger {
  btc = START_PBTC;
  qty = new Map<string, bigint>();
  latest = new Map<string, bigint>();
  peak = START_PBTC;
  halted = false;
  haltStep = -1;

  /** Total holdings E: BTC plus every position at its latest close, no fee. */
  equity(): bigint {
    let e = this.btc;
    for (const [asset, q] of this.qty) {
      if (q > 0n) e += (q * this.latest.get(asset)!) / PBTC;
    }
    return e;
  }

  /** pBTC still committed to buys waiting to fill (they still count as BTC). */
  pendingBuys(trends: Map<string, Trend>): bigint {
    let sum = 0n;
    for (const tr of trends.values()) {
      if (tr.pending !== null && tr.pending.side === 'buy') sum += tr.pending.amount;
    }
    return sum;
  }
}

const trends = new Map<string, Trend>();
const ledger = new Ledger();

function trendOf(asset: string): Trend {
  let tr = trends.get(asset);
  if (tr === undefined) {
    tr = { closes: 0, fast: 0, slow: 0, prevFast: 0, prevSlow: 0, pending: null };
    trends.set(asset, tr);
  }
  return tr;
}

/** Settle the asset's pending order against this line, if it filled here. */
function settle(tr: Trend, asset: string, t: number, open: bigint): void {
  const p = tr.pending;
  tr.pending = null;
  if (p === null) return;
  if (t !== p.t + STEP_MS) return; // rejected: no candle at the next step
  if (p.side === 'buy') {
    const qty = ((p.amount * 9970n) / 10000n) * PBTC / open;
    if (qty === 0n) return; // rejected at the fill: quantity floored to 0
    ledger.btc -= p.amount;
    ledger.qty.set(asset, (ledger.qty.get(asset) ?? 0n) + qty);
  } else {
    const gross = (p.amount * open) / PBTC;
    ledger.btc += (gross * 9970n) / 10000n;
    ledger.qty.set(asset, (ledger.qty.get(asset) ?? 0n) - p.amount);
  }
}

function buyLine(tr: Trend, t: number, e: bigint): string {
  const spend = (e * BigInt(BUY_PCT)) / 100n;
  if (spend > ledger.btc - ledger.pendingBuys(trends)) return HOLD_LINE;
  tr.pending = { side: 'buy', t, amount: spend };
  return `{"action":"buy","pct":${BUY_PCT}}\n`;
}

function sellLine(tr: Trend, asset: string, t: number): string {
  const q = ledger.qty.get(asset) ?? 0n;
  if (q <= 0n) return HOLD_LINE;
  tr.pending = { side: 'sell', t, amount: q };
  return '{"action":"sell","pct":100}\n';
}

/**
 * The decision for one candle line. Returns the exact line to write.
 * A line that cannot be read is answered hold, so the bot stays in
 * lockstep whatever comes.
 */
function decide(line: string, step: number): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD_LINE;
  }
  if (c === null || typeof c !== 'object') return HOLD_LINE;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD_LINE;
  }
  const tNum = t as number;
  const openB = BigInt(open);
  const closeB = BigInt(close);
  const tr = trendOf(asset);

  settle(tr, asset, tNum, openB);
  ledger.latest.set(asset, closeB);
  // Whether this asset is held is read after settling: the line this
  // order fills on is the first line the position exists on.
  const held = (ledger.qty.get(asset) ?? 0n) > 0n;

  // Portfolio peak and circuit breaker, on exact equity.
  const e = ledger.equity();
  if (e > ledger.peak) ledger.peak = e;
  if (!ledger.halted && (e * BREAKER_DEN) < ledger.peak * BREAKER_NUM) {
    ledger.halted = true;
    ledger.haltStep = step;
  }
  if (ledger.halted) {
    const recovered = (e * REARM_DEN) >= ledger.peak * REARM_NUM;
    if (step - ledger.haltStep >= COOLDOWN_STEPS || recovered) {
      ledger.halted = false;
      ledger.peak = e; // the breaker now measures from the re-arm point
    }
  }

  // Trend indicators, updated on every line.
  const price = Number(closeB);
  const aFast = 2 / (FAST_N + 1);
  const aSlow = 2 / (SLOW_N + 1);
  tr.prevFast = tr.fast;
  tr.prevSlow = tr.slow;
  tr.fast = tr.closes === 0 ? price : aFast * price + (1 - aFast) * tr.fast;
  tr.slow = tr.closes === 0 ? price : aSlow * price + (1 - aSlow) * tr.slow;
  tr.closes += 1;

  // No pending order can be live here: settle() clears it before any
  // decision, and one line per asset per step means no second order can
  // be decided for this asset before its next line settles the first.

  // Halted: sell anything still held, never buy.
  if (ledger.halted) {
    if (held) return sellLine(tr, asset, tNum);
    return HOLD_LINE;
  }

  if (!held) {
    // Enter when the fast EMA sits above the slow one. State, not just the
    // crossing candle: after a breaker halt the trend is already in place
    // and there is no fresh cross to wait for.
    if (tr.closes < WARMUP) return HOLD_LINE;
    if (tr.fast > tr.slow) return buyLine(tr, tNum, e);
    return HOLD_LINE;
  }

  // Held: exit the moment the fast EMA drops under the slow one.
  if (tr.closes >= WARMUP && tr.fast < tr.slow && tr.prevFast >= tr.prevSlow) {
    return sellLine(tr, asset, tNum);
  }
  return HOLD_LINE;
}

/**
 * Stdin lines, split on "\n" alone. Each line is answered before the next
 * is read, and the answer is flushed (drain awaited) so the replay never
 * waits on a buffered write.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

let step = -1; // 15-minute step index: one per distinct candle close time
let lastT = -1;
for await (const line of stdinLines()) {
  // The step advances when the close time changes; the three lines of one
  // step share a t, so counting lines would triple-count the cooldown.
  let peek: number | null = null;
  try {
    const parsed = JSON.parse(line) as { t?: unknown };
    if (parsed !== null && typeof parsed === 'object' && Number.isSafeInteger(parsed.t)) {
      peek = parsed.t as number;
    }
  } catch {
    peek = null;
  }
  if (peek !== null && peek !== lastT) {
    lastT = peek;
    step += 1;
  }
  const out = decide(line, step);
  if (!process.stdout.write(out)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
