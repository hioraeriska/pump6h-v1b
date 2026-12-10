# Pump.fun 6H Paper Sprint — tight scalper

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/hioraeriska/pump6h-v1b/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/hioraeriska/pump6h-v1b/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)

A deterministic paper-trading bot for the [Pump.fun 6H Paper Sprint](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81) bounty on make.fun (`pumpfun-replay` template, ranked by Net PnL on one fresh 6-hour window).

## Strategy

Tight scalper, not a rider. The win condition is net PnL > 0 on one fresh
6h window, so the design maximises P(net > 0), not expected value.

- **Entry** (age ≤ 3 slots): first-slot buys ≥ 12 SOL, SOL-weighted buy
  share of the first 5 trades ≥ 70%, real SOL reserves ≥ 5 SOL, price
  runup vs create ≤ 10x. Stake 0.02 SOL per coin.
- **Exits**: full take-profit +15%, unconditional stop −2%, hard stop −12%,
  max hold 300 slots, stale exit after 300 slots with no trade.
- **Gap-up promotion**: a position that jumps past +50% between batches
  becomes a runner (45% trailing stop, −50% catastrophe stop), no scale-in.
- **Guardrail pacer**: loose 0.012 SOL probes (first-slot buys ≥ 1 SOL,
  buy share ≥ 50%) fire only when entries lag a pace of 25 per 100k slots,
  to guarantee the 20-coin minimum. A guardrail fail would zero the entry.

Pure function of the batches: no clock, no randomness, no I/O, no env reads.

## Dev numbers (24h dev dataset, kit sim)

The kit sim was validated first: it reproduces the house sniper pilot at
exactly net −0.49 SOL.

| Config | Net /24h | Halves | Slices + | Coins | MaxDD |
|---|---|---|---|---|---|
| Final (this entry) | −0.0102 SOL | −0.026 / +0.016 | 1/4 | 111 | 0.4% |

6h slices by create-slot quartile: −0.0061 SOL / 24 coins, −0.0177 / 28,
+0.0150 / 38, −0.0018 / 24. Essentially breakeven with low variance; the
pacer costs ~0.008 SOL/24h vs pace 20 but keeps the quietest slice at 24
coins (guardrail is 20).

## Run

```sh
node main.ts
```

Speaks `agent-fun/replay/v2` on stdin/stdout. `strategy.ts` holds all logic;
`vendor/makefun-bot.ts` is the kit SDK, copied verbatim per the kit docs.

## License

MIT — see [LICENSE](LICENSE).
