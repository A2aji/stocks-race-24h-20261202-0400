// stocks-race-24h-20261202-0400 entry: a per-asset position-grid / mean-reversion
// scalper on 1-minute bars (agent-fun/bars-replay/v1).
//
// What the dev window (1 Dec 2026, 1,440 one-minute bars) showed, and what this
// bot is built on:
//  - A full round trip costs about 30 bps of fixed fee + slippage (10 bps fee,
//    5 bps slippage each way) plus a few bps of pool impact, so a trade has to
//    catch a move clearly larger than ~35 bps. QQQX and SPYX barely move at
//    that scale (their 60-minute return SD is ~24 / ~12 bps), so they are not
//    traded. NVDAX (60-min SD ~81 bps) and TSLAX (~37 bps) are.
//  - Short-term momentum signals whipsaw: 1-minute EMA crosses and breakout
//    entries lost $35-55 on the dev window through fees alone. Tight trailing
//    stops churn the same way.
//  - The one stable edge is intraday mean reversion to the window's open
//    price: the deviation of the close from the open price is negatively
//    correlated (about -0.3) with the next hour's return, on both halves of
//    the dev day, for NVDAX. Prices that fall well below the open tend to come
//    back; prices that run far above it tend to fade.
//  - So the bot buys dips against two references, in tranches, and sells on
//    recovery, with wide exits:
//      * a "fade" buy when a price falls 80 bps below the window open, sized
//        37.5% of equity (the big early dip is where the money is);
//      * grid buys of 12.5% of equity each time the price falls a further
//        33 bps below its slow (120-bar) EMA, up to 3 tranches;
//      * it sells everything when the average position is +100 bps, or -150
//        bps (stop), or when the price is back at/above the open and the
//        position is +40 bps, or in the last 30 bars when it is at least flat.
//  - It never buys in the last 120 bars: late entries have no time to revert
//    and are just flattened at a loss. It never buys before bar 120, so the
//    slow EMA is meaningful. It never chases a price far above its open: grid
//    buys only trigger on dips below the slow EMA, and the fade only below
//    the open.
//  - No randomness, no clock, no environment, no network: every decision is a
//    pure function of the bars the harness sent, so two runs agree exactly.
//
// Local dev grade (kit grade-local, process driver): net PnL +$9.21,
// 25 trades, max drawdown 0.42%, 0 rejected orders, win rate 88.9%.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

// --- strategy parameters (basis points unless noted) -----------------------
const ASSETS = ['NVDAX', 'TSLAX'] as const;
const EMA_BARS = 120; // slow reference for grid dips
const GRID_DIP_BPS = 33; // each tranche triggers a further 33 bps below the EMA
const GRID_TRANCHE_BPS = 1250; // 12.5% of equity per grid tranche
const MAX_TRANCHES = 3;
const FADE_DIP_BPS = 80; // fade buy when 80 bps below the window open
const FADE_SIZE_BPS = 3750; // 37.5% of equity for the fade buy
const TAKE_PROFIT_BPS = 100;
const STOP_LOSS_BPS = 150;
const REVERT_TAKE_BPS = 40; // sell once back at/above the open and +40 bps
const MIN_BARS = 120; // no buys until the slow EMA has history
const NO_BUY_AFTER_BARS = 1320; // no new buys in the last 120 bars
const FINAL_EXIT_BARS = 1410; // in the last 30 bars, take any non-loss
const MAX_SLIPPAGE_BPS = 300;

// --- per-asset state --------------------------------------------------------
interface AssetState {
  ema: number | null; // slow EMA of closes, in raw price units
  openPx: number | null; // first scored close: the fade reference
  tranches: number; // grid/fade buys currently held (counts buys, not fills)
  faded: boolean; // a fade buy is open for this dip episode
}

const state = new Map<string, AssetState>();
for (const s of ASSETS) {
  state.set(s, { ema: null, openPx: null, tranches: 0, faded: false });
}

/** Deviation of price from a reference, in basis points (log scale). */
function devBps(price: number, ref: number): number {
  return 10_000 * Math.log(price / ref);
}

/** Average entry price of the held position, in raw price units. */
function avgEntryPx(st: BarsState, symbol: string): number | null {
  const pos = st.positions.get(symbol);
  if (!pos || pos.qty === 0n) return null;
  // value = qty * px / 1e9 (qty_scale 8 + price_scale 7 - quote_scale 6),
  // so px = cost * 1e9 / qty.
  return Number(pos.cost) * 1e9 / Number(pos.qty);
}

await runBars({
  onBatch(st: BarsState, batch: Batch): OrderInput[] {
    if (st.warmingUp) return [];
    const warmup = st.warmupBars;
    const seq = st.seq;
    const orders: OrderInput[] = [];
    const inBuyWindow = seq >= warmup + MIN_BARS && seq < warmup + NO_BUY_AFTER_BARS;

    for (const symbol of ASSETS) {
      const a = state.get(symbol)!;
      const bar = batch.bars.find((b) => b.symbol === symbol);
      // Update the slow EMA only on bars the asset actually printed, so a
      // missing bar never double-counts the previous close.
      if (bar !== undefined) {
        const close = Number(bar.c);
        if (a.openPx === null && seq >= warmup) a.openPx = close;
        a.ema = a.ema === null ? close : a.ema + (2 / (EMA_BARS + 1)) * (close - a.ema);
      }
      const close = st.close(symbol);
      if (close === null || a.ema === null || a.openPx === null) continue;
      const px = Number(close);
      const held = st.positions.get(symbol);
      const hasPosition = held !== undefined && held.qty > 0n;

      if (hasPosition) {
        const entry = avgEntryPx(st, symbol)!;
        const ret = devBps(px, entry);
        const devOpen = devBps(px, a.openPx);
        const takeProfit = ret >= TAKE_PROFIT_BPS;
        const stopLoss = ret <= -STOP_LOSS_BPS;
        const reverted = devOpen >= 0 && ret >= REVERT_TAKE_BPS;
        const finalExit = seq >= warmup + FINAL_EXIT_BARS && ret >= 0;
        if (takeProfit || stopLoss || reverted || finalExit) {
          orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          a.tranches = 0;
          a.faded = false;
          continue;
        }
      }

      if (!inBuyWindow) continue;
      const devEma = devBps(px, a.ema);
      const devOpen = devBps(px, a.openPx);
      if (!a.faded && devOpen <= -FADE_DIP_BPS) {
        const want = (st.equity * BigInt(FADE_SIZE_BPS)) / 10_000n;
        const amount = want < st.weightRoom(symbol) ? want : st.weightRoom(symbol);
        const spend = amount < st.cash ? amount : st.cash;
        if (spend >= 1_000_000n) {
          orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS });
          a.faded = true;
          a.tranches += 1;
        }
      } else if (a.tranches < MAX_TRANCHES && devEma <= -GRID_DIP_BPS * (a.tranches + 1)) {
        const want = (st.equity * BigInt(GRID_TRANCHE_BPS)) / 10_000n;
        const amount = want < st.weightRoom(symbol) ? want : st.weightRoom(symbol);
        const spend = amount < st.cash ? amount : st.cash;
        if (spend >= 1_000_000n) {
          orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS });
          a.tranches += 1;
        }
      }
    }
    return orders;
  },
});
