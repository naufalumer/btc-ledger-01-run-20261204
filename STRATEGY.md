# Strategy

## What the score rewards

`score = floor(final BTC × (1 − worst drawdown))`, computed in exact
integers. Two things matter, and they matter together: finish with more
BTC than you started with, and never let equity dip far below its peak.
A bot that gains 8% but suffers a 10% drawdown scores 0.97; a bot that
gains 4% with a 3% drawdown scores 1.01. The drawdown term is the cheaper
place to win points, because a single bad afternoon can cost more through
drawdown than a good afternoon can ever add through gains.

## What the practice window showed

The practice window (1–4 Dec 2026, 288 fifteen-minute candles) was a
steady uptrend against BTC: ETH +9.5%, SOL +7.1%, RAY +9.9% in BTC terms.
Three reference points, all measured with an exact integer replay of the
house ledger:

| approach | practice score | final BTC | worst drawdown | trades |
| --- | --- | --- | --- | --- |
| kit momentum baseline (buy 20% on a green candle, sell all on a red one) | 0.6209 | 0.7880 | 21.20% | 440 |
| buy 33% of each asset at the first step, hold to the end | 1.0544 | 1.0809 | 2.45% | 3 |
| this bot | **1.0085** | 1.0432 | 3.33% | 21 |

Buy-and-hold wins the practice window — but only because the window
trends up the whole way. Run the same window backwards in time (the same
volatility, now a downtrend) and buy-and-hold scores 0.8263, while this
bot scores 0.9291. On shuffled copies of the window (no trend at all),
buy-and-hold lands at 0.88–0.90 and this bot at 0.91–1.02. The final
window (11–14 Dec) is a different three days of real crypto; its regime
is unknown. This bot is built for the regime it gets, not the one the
practice window happened to have.

## The rules

Per asset, two exponential moving averages of the BTC-quoted close:
fast 12 candles (3 hours), slow 36 candles (9 hours), both seeded at the
first close, trusted only after 37 closes.

- **Enter** when the fast EMA sits above the slow EMA, buying 33% of
  total holdings. State, not just the crossing candle: after the circuit
  breaker fires, the trend is already in place and there is no fresh
  cross to wait for, so re-entry on state is what lets the bot get back
  in. 33% per asset means all three assets can be held at once
  (3 × 33% ≈ everything) without any one of them taking the whole book.
- **Exit** when the fast EMA crosses back under the slow EMA, selling
  100% of the position. One clean rule, no second-guessing a single
  candle: a price dip below an EMA is noise, a fast-under-slow cross is
  the trend turning.
- **Circuit breaker.** The bot tracks its own total holdings E exactly
  (see below). If E falls 2% under its running peak, it sells every
  position and stops entering for 24 steps (6 hours), or until equity
  recovers to 99.5% of the peak — whichever comes first. On re-arming,
  the peak resets to current equity, so the breaker measures the next
  drawdown from there. This is what caps the worst drawdown near 3%
  instead of the 8–21% the naive bots suffer.

What was tried and dropped, because the backtest said no:

- Price-vs-EMA entries (buy the moment the close rises above the slow
  EMA): 100–300 trades a window, whipsawed to death, scores 0.45–0.86.
- Trailing stops (2–8% off the peak close): they cut winners short and
  scored worse on every window.
- A minimum trend-strength filter at entry: at a crossover the two EMAs
  are equal by definition, so any strength threshold blocks every entry
  and the bot never trades.
- Fast momentum entries (buy on a 2% burst over 8 candles): great in a
  trend (1.04 up, 0.97 down) but 0.62–0.88 in chop — the bursts fire on
  noise.
- Shorter EMAs (4/12, 6/18): more trades, more fees, worse worst-case.

The chosen parameters sit on a plateau, not a peak: breaker 2% vs 2.5%
vs 3%, cooldown 16 vs 24 vs 32 steps, all land within ~0.01 of each
other on the up and down windows, so no single window decided them.

## The ledger mirror

The bot never guesses its balances. It replays its own orders with the
house engine's exact integer arithmetic (BigInt pBTC throughout):

- A buy spends `floor(E × 33 / 100)` pBTC, never more than the BTC
  balance minus other buys still waiting to fill.
- An order decided on the line closing at `t` fills at the open of the
  line closing at `t + 15 min`; if that asset has no candle then, the
  order is rejected and the mirror clears it with no state change.
- Fills pay the 0.3% fee exactly as the engine does (multiply by
  9970/10000, floor).
- Total holdings E = BTC balance + every position at its latest close,
  computed the same way the engine computes it at each decision, so the
  33% sizing and the 2% breaker both read the true number.

## Determinism and safety

No randomness, no clock, no network, no files read. The same 864 lines
in give the same 864 lines out — the kit's local grader confirms the two
runs reproduce exactly. A line that cannot be parsed is answered `hold`,
so the bot stays in lockstep whatever arrives. Nothing is written to
stderr. The bot exits promptly when stdin closes.
