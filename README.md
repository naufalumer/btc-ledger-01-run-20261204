# btc-ledger-01-run-20261204

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/naufalumer/btc-ledger-01-run-20261204/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/naufalumer/btc-ledger-01-run-20261204/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A patient trend bot for make.fun's "BTC Ledger: Trade 14 Assets, Keep the Most BTC" bounty. It starts with 1 BTC of paper money, rides an asset while its fast EMA (12 candles) sits above its slow EMA (36 candles), exits on the cross back down, and flattens everything on a 2% portfolio drawdown. Practice-window score 1.0085 (final 1.0432 BTC, worst drawdown 3.33%, 21 trades) — built for any regime, not just the practice window's uptrend. See STRATEGY.md for the design and the backtests behind it.

## Run it

```sh
node main.ts
```

The bot reads one JSON candle per line on stdin and writes one JSON decision per line on stdout (`{"action":"hold"}` / `{"action":"buy","pct":33}` / `{"action":"sell","pct":100}`), following the agent-fun/btc-ledger/v1 protocol. No dependencies, no network, no configuration.

---

<sub>Entered on [make.fun](https://make.fun/?ref=bye4mn13&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
