export function alertText({ symbol, price, rsi, time }, { period, interval, threshold }) {
  const at = new Date(time).toISOString().slice(11, 19);
  return `🟢 ${symbol} Futures: RSI crossed below ${threshold}\nPrice: ${price}\nRSI(${period}): ${rsi.toFixed(2)}\nTimeframe: ${interval} (live, ${at} UTC)`;
}
