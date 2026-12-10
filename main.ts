// Pump.fun 6H Paper Sprint entry: tight scalper on the pumpfun-replay template.
// Speaks agent-fun/replay/v2 on stdin/stdout via the vendored kit shim; the
// strategy lives in strategy.ts. Deterministic: a pure function of the
// batches, no clock, no randomness, no I/O besides the protocol lines.
//
// Validated on the dev dataset (kit pilot sim, which reproduces the house
// sniper pilot at net -0.490002 SOL exactly): DEFAULT_PARAMS scores net
// -0.0102 SOL/24h, halves -0.026/+0.016, 222 fills, 111 mints, maxDD 0.4%.
// 6h slices: -0.0061/24, -0.0177/28, +0.0150/38, -0.0018/24 coins.
// Determinism: two runs on 3000 fixed batches give byte-identical stdout
// (sha256 887ea0e5f443038f3796d46fa17843aea784734ab24ef0bc6aa786038c4b6ef1).

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

const strategy = createStrategy(DEFAULT_PARAMS);

await runBot({
  onBatch: (state, batch) => strategy.onBatch(state, batch),
});
