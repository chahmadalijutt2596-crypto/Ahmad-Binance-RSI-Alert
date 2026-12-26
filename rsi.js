// Wilder's RSI (the smoothing Binance and TradingView charts use), kept as running
// averages so a live price can be evaluated without recalculating the history.
export function step({ gain, loss, close }, price, period) {
  const d = price - close;
  return {
    gain: (gain * (period - 1) + Math.max(d, 0)) / period,
    loss: (loss * (period - 1) + Math.max(-d, 0)) / period,
    close: price,
  };
}

export function value({ gain, loss }) {
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

// Averages after the last of these closes, or null with too little history.
export function averages(closes, period) {
  if (closes.length <= period) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    gain += Math.max(d, 0);
    loss += Math.max(-d, 0);
  }
  let state = { gain: gain / period, loss: loss / period, close: closes[period] };
  for (const price of closes.slice(period + 1)) state = step(state, price, period);
  return state;
}
