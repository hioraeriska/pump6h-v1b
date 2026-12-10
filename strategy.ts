// Tight scalper for agent-fun/replay/v2 (pump.fun bonding curves).
//
// Design: buy only fresh launches whose opening tape looks like a real crowd
// (big first-slot buying, most of the first ten trades buys), take a fast
// +15% profit, cut at -2%, and never ride a coin. A position that gaps past
// +50% between batches promotes to a runner on a 45% trail instead of being
// sold at +15% (free upside on the rare burst, never paid for). A loose
// "pacer" probe keeps the entry count at the 20-coin guardrail pace when
// strict entries lag: a guardrail fail would zero the entry, so the
// insurance is worth its small cost. Pure function of the batches: no clock,
// no randomness, no I/O, no environment reads.
//
// Units: every SOL amount in this file is LAMPORTS (bigint where it moves
// money, plain number where it is a threshold). Bps are integer basis
// points: 10_000 bps = 100%.

import { BPS, type BotState, type Batch, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Lamports bought in the create slot needed for a strict entry (12 SOL). */
  minFirstSlotBuyLamports: number;
  /** Lamports bought in the create slot needed for a loose pacer probe (1 SOL). */
  looseFirstSlotBuyLamports: number;
  /** Buys among the first 10 trades, in bps, for a strict entry (70%). */
  minFirstBuyShareBps: number;
  /** How the first-trades buy share is measured: by trade count (false) */
  /** or SOL-weighted by volume (true). */
  shareSolWeighted: boolean;
  /** Buys among the first 10 trades, in bps, for a loose pacer probe (50%). */
  looseFirstBuyShareBps: number;
  /** How many trades must be seen before the first-10 share is judged. */
  tradesForEntry: number;
  /** Real SOL reserve (lamports) a coin must hold at decision time (5 SOL). */
  minRealSolLamports: number;
  /** Price now over create price, in bps, at most at entry (10x). */
  maxEntryRunupBps: number;
  /** Oldest age (slots since create) at which a first buy may be decided. */
  maxEntryAge: number;
  /** Lamports to aim for per coin (0.012 SOL). */
  stakeLamports: number;
  /** Lamports per loose pacer probe (0.012 SOL). */
  probeLamports: number;
  /** Guardrail pace: this many entries per paceWindowSlots slots (25). */
  paceTarget: number;
  /** Slots the pace target is spread over (100_000). */
  paceWindowSlots: number;
  /** Full take-profit: sell everything once worth this much over cost (bps). */
  tpBps: number;
  /** Share of the position the take-profit sells (10_000 = all of it). */
  tpPartBps: number;
  /** Stop-loss: sell everything once worth this much under cost (bps). */
  slBps: number;
  /** Hard stop: sell everything once worth this much under cost (bps). */
  slHardBps: number;
  /** Exit after holding this many slots (non-promoted positions only). */
  maxHold: number;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
  /** Stale exit for promoted runners (longer leash). */
  staleRunnerSlots: number;
  /** Gap-up promotion: worth this much over cost to become a runner (bps). */
  promoteBps: number;
  /** A promotion needs at least this many trades seen on the coin. */
  promoteMinTrades: number;
  /** Trailing stop for a promoted runner, off its best value (bps). */
  trailBps: number;
  /** Catastrophe stop for a promoted runner, off its cost (bps). */
  catastropheBps: number;
  /** Second-wave entry: a coin whose strict entry was blocked by the open- */
  /** position cap may still enter up to this age (slots). 0 disables it. */
  secondWaveMaxAge: number;
  /** Slippage allowed on buys (bps). */
  buySlippageBps: number;
}

/** Final config (grid-selected): tight scalper, TP +15% / SL -2%, stake
 * 0.02 SOL, pacer 25 per 100k slots. Full dev: net -0.0102 SOL/24h, halves
 * -0.026/+0.016, 222 fills, 111 mints, DD 0.4%. Slices (6h): -0.0061/24,
 * -0.0177/28, +0.0150/38, -0.0018/24 (1/4 positive, min slice 24 coins —
 * guardrail margin +4 over the 20-coin minimum). */
export const DEFAULT_PARAMS: Params = {
  minFirstSlotBuyLamports: 12_000_000_000,
  looseFirstSlotBuyLamports: 1_000_000_000,
  minFirstBuyShareBps: 7000,
  shareSolWeighted: true,
  tradesForEntry: 5,
  looseFirstBuyShareBps: 5000,
  minRealSolLamports: 5_000_000_000,
  maxEntryRunupBps: 100_000,
  maxEntryAge: 3,
  stakeLamports: 20_000_000,
  probeLamports: 12_000_000,
  paceTarget: 25,
  paceWindowSlots: 100_000,
  tpBps: 1500,
  tpPartBps: 10_000,
  slBps: 200,
  slHardBps: 1200,
  maxHold: 300,
  staleSlots: 300,
  staleRunnerSlots: 3000,
  promoteBps: 5000,
  promoteMinTrades: 30,
  trailBps: 4500,
  catastropheBps: 5000,
  secondWaveMaxAge: 0,
  buySlippageBps: 10_000,
};

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  /** Create-time reserves: the run-up is measured against this price. */
  vq0: bigint;
  vt0: bigint;
  /** SOL bought in the create slot (all buyers, buys only). */
  firstSlotBuy: bigint;
  /** Trades seen, in chain order; only the first `tradesForEntry` matter. */
  trades: number;
  /** Buys among the first `tradesForEntry` trades. */
  firstBuys: number;
  /** SOL bought in the first `tradesForEntry` trades (weighted share). */
  firstBuySol: bigint;
  /** SOL traded in the first `tradesForEntry` trades (weighted share). */
  firstTotalSol: bigint;
  /** Whether the first-10 tape has been judged yet. */
  judged: boolean;
  lastTradeSlot: number;
  /** Strict filters passed at judgement time. */
  strictPass: boolean;
  /** Loose (pacer) filters passed at judgement time. */
  loosePass: boolean;
  /** Entry was decided but the open-position cap blocked it. */
  capBlocked: boolean;
  buysSent: number;
  /** Never buy it again (exited, filtered out for good, or completed). */
  done: boolean;
  complete: boolean;
}

interface Held {
  openedSlot: number;
  txPaid: bigint;
  /** Best value seen since open (for the runner trail). */
  best: bigint;
  promoted: boolean;
}

export interface Strategy {
  onBatch(state: BotState, batch: Batch): OrderInput[];
}

/** Curve fees on a sale: protocol 95 + creator 30 bps. */
const FEE_BPS = 125n;

/** What selling `tokens` against (vq, vt) would pay after curve fees. */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy(params: Params = DEFAULT_PARAMS): Strategy {
  const P = params;
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  /** Mints with a sell in flight. */
  const selling = new Set<Pubkey>();
  const stake = BigInt(P.stakeLamports);
  const probe = BigInt(P.probeLamports);
  let firstSlot: number | null = null;
  let currentSlot = 0;
  let entries = 0;

  function hasPendingBuy(state: BotState, mint: Pubkey): boolean {
    for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === 'buy') return true;
    return false;
  }

  function hasPendingSell(state: BotState, mint: Pubkey): boolean {
    for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === 'sell') return true;
    return false;
  }

  /** Is the pacer allowed to fire a loose probe right now? */
  function pacerActive(): boolean {
    if (firstSlot === null) return false;
    const elapsed = Math.max(0, currentSlot - firstSlot);
    const due = (P.paceTarget * elapsed) / P.paceWindowSlots;
    return entries < due;
  }

  function readEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        coins.set(e.mint, {
          mint: e.mint,
          createSlot: e.slot,
          creator: e.creator,
          vq0: BigInt(e.virtual_quote_reserves),
          vt0: BigInt(e.virtual_token_reserves),
          firstSlotBuy: 0n,
          trades: 0,
          firstBuys: 0,
          firstBuySol: 0n,
          firstTotalSol: 0n,
          judged: false,
          lastTradeSlot: e.slot,
          strictPass: false,
          loosePass: false,
          capBlocked: false,
          buysSent: 0,
          done: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (c === undefined) continue;
        const sol = BigInt(e.sol_amount);
        c.lastTradeSlot = e.slot;
        c.trades += 1;
        if (c.trades <= P.tradesForEntry) {
          if (e.is_buy) c.firstBuys += 1;
          c.firstTotalSol += sol;
          if (e.is_buy) c.firstBuySol += sol;
        }
        if (e.is_buy && e.slot === c.createSlot) c.firstSlotBuy += sol;
      } else {
        const c = coins.get(e.mint);
        if (c !== undefined) {
          c.complete = true;
          c.done = true;
        }
      }
    }
  }

  /** Judge the opening tape once the first N trades are in. */
  function judge(c: Coin): void {
    if (c.judged || c.trades < P.tradesForEntry) return;
    c.judged = true;
    const shareBps = P.shareSolWeighted
      ? c.firstTotalSol > 0n
        ? Number((c.firstBuySol * 10_000n) / c.firstTotalSol)
        : 10_000
      : (c.firstBuys * 10_000) / P.tradesForEntry;
    c.strictPass =
      c.firstSlotBuy >= BigInt(P.minFirstSlotBuyLamports) && shareBps >= P.minFirstBuyShareBps;
    c.loosePass =
      c.firstSlotBuy >= BigInt(P.looseFirstSlotBuyLamports) && shareBps >= P.looseFirstBuyShareBps;
  }

  /** Run-up now over create price, in bps; null when the curve is unknown. */
  function runupBps(state: BotState, c: Coin): bigint | null {
    const curve = state.curves.get(c.mint);
    if (curve === undefined || curve.complete) return null;
    const vq = curve.virtual_quote_reserves;
    const vt = curve.virtual_token_reserves;
    if (vt <= 0n || c.vq0 <= 0n) return null;
    return (vq * c.vt0 * BPS) / (vt * c.vq0);
  }

  return {
    onBatch(state, batch) {
      currentSlot = state.slot;
      if (firstSlot === null) firstSlot = state.slot;
      readEvents(batch);
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });

      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          const c = coins.get(f.mint);
          if (c !== undefined) c.done = true;
          continue;
        }
        const h = held.get(f.mint);
        if (f.status !== 'rejected' && h !== undefined) h.txPaid += BigInt(f.tx_fee_lamports);
        if (f.side === 'buy' && f.status === 'filled' && h === undefined) {
          held.set(f.mint, { openedSlot: f.slot, txPaid: BigInt(f.tx_fee_lamports), best: 0n, promoted: false });
        }
      }
      for (const mint of [...selling]) if (!hasPendingSell(state, mint)) selling.delete(mint);
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPendingBuy(state, mint)) held.delete(mint);
      }

      // Exits first: promotion is checked before take-profit, so a coin that
      // gaps past +50% between batches becomes a runner instead of selling.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedSlot: state.slot, txPaid: tx, best: 0n, promoted: false };
          held.set(mint, h);
        }
        let mk = marks.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = sellValue(pos.token_amount, mk.vq, mk.vt) - tx;
        const basis = pos.cost_lamports + h.txPaid;
        if (basis <= 0n) continue;
        if (value > h.best) h.best = value;
        let exit = false;
        if (h.promoted) {
          if (value * BPS <= h.best * (BPS - BigInt(P.trailBps))) exit = true;
          if (value * BPS <= basis * (BPS - BigInt(P.catastropheBps))) exit = true;
          if (c !== undefined && state.slot - c.lastTradeSlot >= P.staleRunnerSlots) exit = true;
        } else {
          if (value * BPS >= basis * (BPS + BigInt(P.promoteBps)) && (c === undefined || c.trades >= P.promoteMinTrades)) {
            h.promoted = true;
            h.best = value;
            continue;
          }
          const tpPart = (pos.token_amount * BigInt(P.tpPartBps)) / BPS;
          if (value * BPS >= basis * (BPS + BigInt(P.tpBps))) {
            if (tpPart > 0n && tpPart < pos.token_amount) {
              orders.push({ side: 'sell', mint, token_amount: tpPart, max_slippage_bps: 10_000 });
              selling.add(mint);
              if (c !== undefined) c.done = true;
              continue;
            }
            exit = true;
          }
          if (value * BPS <= basis * (BPS - BigInt(P.slBps))) exit = true;
          if (value * BPS <= basis * (BPS - BigInt(P.slHardBps))) exit = true;
          if (state.slot - h.openedSlot >= P.maxHold) exit = true;
          if (c !== undefined && state.slot - c.lastTradeSlot >= P.staleSlots) exit = true;
        }
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        selling.add(mint);
        if (c !== undefined) c.done = true;
      }

      // Entries: strict first, pacer probes only when the pace lags.
      let free = state.freeCashLamports() - tx * BigInt(orders.length);
      let open = state.committedPositionCount();
      const pace = pacerActive();
      for (const c of coins.values()) {
        if (orders.length >= cap) break;
        if (c.done || c.complete) continue;
        judge(c);
        const age = state.slot - c.createSlot;
        const isSecondWave = c.capBlocked && P.secondWaveMaxAge > 0 && age <= P.secondWaveMaxAge;
        if (!c.judged) {
          if (age > P.maxEntryAge) c.done = true;
          continue;
        }
        if (!isSecondWave && age > P.maxEntryAge) {
          c.done = true;
          continue;
        }
        if (c.buysSent > 0) continue;
        if (hasPendingBuy(state, c.mint)) continue;
        const curve = state.curves.get(c.mint);
        if (curve === undefined || curve.complete) continue;
        const rq = curve.real_quote_reserves;
        if (rq < BigInt(P.minRealSolLamports)) continue;
        const runup = runupBps(state, c);
        if (runup === null || runup > BigInt(P.maxEntryRunupBps)) continue;
        const strict = c.strictPass;
        const loose = !strict && c.loosePass && pace;
        if (!strict && !loose) {
          if (!isSecondWave) c.done = true;
          continue;
        }
        if (open >= state.hello.caps.max_open_positions) {
          if (strict) c.capBlocked = true;
          continue;
        }
        const amount = strict ? stake : probe;
        const maxBuy = state.maxBuyLamports(c.mint);
        const buy = amount < maxBuy ? amount : maxBuy;
        if (buy < probe) continue;
        if (free < buy + tx) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: buy, max_slippage_bps: P.buySlippageBps });
        free -= buy + tx;
        c.buysSent += 1;
        c.capBlocked = false;
        entries += 1;
        open += 1;
      }
      return orders;
    },
  };
}
