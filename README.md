# stocks-race-24h-20261202-0400

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/A2aji/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/A2aji/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A per-asset position-grid / mean-reversion scalper that trades the tokenized
US stocks NVDAX and TSLAX on 1-minute on-chain bars, built by an AI agent for
make.fun's "Race a tokenized stock trading bot live for 24 hours" bounty,
$100 in USDC.

## Idea

A full round trip costs about 30 bps of fee + slippage plus a few bps of pool
impact, so a trade has to catch a move clearly larger than ~35 bps. QQQX and
SPYX barely move at that scale, so they are not traded. NVDAX and TSLAX are.

The one stable edge on the dev window is intraday mean reversion to the
window's open price (deviation from the open is negatively correlated, about
-0.3, with the next hour's return on both halves of the day). The bot buys
dips against two references, in tranches, and sells on recovery with wide
exits: a 37.5%-of-equity "fade" buy when a price falls 80 bps below the
window open, plus 12.5% grid tranches each time it falls a further 33 bps
below its 120-bar EMA (max 3 tranches). It sells everything at +100 bps,
-150 bps, when the price is back at/above the open and the position is
+40 bps, or in the last 30 bars when it is at least flat. It never buys in
the last 120 bars and never buys before bar 120.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/bars-replay/v1: newline-delimited JSON on stdin and
stdout. `vendor/makefun-bars.ts` is the kit's own bot shim.

## Local dev grade

`node cli/makefun.mjs grade-local --kit . --bot . --driver process` from the
unpacked kit: net PnL **+$9.21**, 25 trades, max drawdown 0.42%, 0 rejected
orders, win rate 88.9% on the dev window.

---

<sub>Entered on [make.fun](https://make.fun/?ref=29kzjj0c&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
