// USD-M Futures market data. Binance refuses some server locations, including the US (HTTP 451).
const BASE = process.env.BINANCE_FUTURES_API_URL || "https://fapi.binance.com";

let pausedUntil = 0; // set when Binance asks us to back off; applies to every request

export async function get(path) {
  if (Date.now() < pausedUntil) throw new Error("Paused: Binance rate limit");
  const res = await fetch(BASE + path, { signal: AbortSignal.timeout(10_000) });
  if (res.status === 429 || res.status === 418) {
    // Carrying on after a 429 gets the server's IP banned (418).
    pausedUntil = Date.now() + (Number(res.headers.get("retry-after")) || 60) * 1000;
    throw new Error("Paused: Binance rate limit");
  }
  if (res.status === 451) throw new Error("Binance blocks Futures data from this server's location (HTTP 451)");
  if (!res.ok) throw new Error(`Binance HTTP ${res.status}`);
  return res.json();
}

// TRADIFI_PERPETUAL is Binance's type for stock and commodity perpetuals.
export function eligibleSymbols(exchangeInfo) {
  return exchangeInfo.symbols
    .filter((s) => s.quoteAsset === "USDT" && s.status === "TRADING" &&
      (s.contractType === "PERPETUAL" || s.contractType === "TRADIFI_PERPETUAL"))
    .map((s) => s.symbol);
}
