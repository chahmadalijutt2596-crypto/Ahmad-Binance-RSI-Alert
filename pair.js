// Alert state for one trading pair. An alert fires when live RSI goes from
// at-or-above the threshold to below it; getting back to the threshold re-arms it.
import { averages, step, value } from "./rsi.js";

export const CANDLE_MS = 5 * 60_000;

// `closed` holds finished candles as { open, close }. `below` restores a pair that
// had already alerted before a restart.
export function createPair(closed, { period, below = false }) {
  const state = averages(closed.map((c) => c.close), period);
  return state && { state, period, below, lastOpen: closed.at(-1).open, rsi: value(state), price: state.close };
}

// Apply a live price for the candle starting at `open`. Returns "gap" if a finished
// candle was missed (the pair must be reloaded), true if this price is a new cross.
export function update(pair, { open, price, final }, threshold) {
  if (open <= pair.lastOpen) return false; // late message for a finished candle
  if (open > pair.lastOpen + CANDLE_MS) return "gap";
  const next = step(pair.state, price, pair.period);
  pair.rsi = value(next);
  pair.price = price;
  const crossed = pair.rsi < threshold && !pair.below;
  pair.below = pair.rsi < threshold;
  if (final) {
    pair.state = next;
    pair.lastOpen = open;
  }
  return crossed;
}
