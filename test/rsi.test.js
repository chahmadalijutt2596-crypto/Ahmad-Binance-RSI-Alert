import test from "node:test";
import assert from "node:assert/strict";
import { averages, value } from "../rsi.js";
import { CANDLE_MS, createPair, update } from "../pair.js";
import { alertText } from "../alert.js";
import { eligibleSymbols } from "../binance.js";

test("matches Wilder's worked example", () => {
  const closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00];
  assert.ok(Math.abs(value(averages(closes.slice(0, 15), 14)) - 70.46) < 0.1);
  assert.ok(Math.abs(value(averages(closes, 14)) - 66.25) < 0.1);
});

test("alerts on each cross below, re-arms at or above, never repeats while below", () => {
  const closed = Array.from({ length: 30 }, (_, i) => ({ open: i * CANDLE_MS, close: 1000 + (i % 2) }));
  const pair = createPair(closed, { period: 14 });
  const tick = (price, extra) => update(pair, { open: 30 * CANDLE_MS, price, ...extra }, 7);
  assert.equal(tick(1001), false);
  assert.equal(tick(500), true); // crosses below, mid-candle
  assert.equal(tick(499), false); // still below
  assert.equal(tick(1001), false); // re-armed
  assert.equal(tick(500), true); // again, same candle
  assert.equal(tick(500, { final: true }), false);
  assert.equal(update(pair, { open: 31 * CANDLE_MS, price: 499 }, 7), false); // still below on the next candle
  assert.equal(update(pair, { open: 33 * CANDLE_MS, price: 499 }, 7), "gap");
  // A restart keeps the pair disarmed.
  assert.equal(update(createPair(closed, { period: 14, below: true }), { open: 30 * CANDLE_MS, price: 500 }, 7), false);
});

test("only trading USDT perpetuals are scanned", () => {
  const s = (symbol, extra) => ({ symbol, quoteAsset: "USDT", status: "TRADING", contractType: "PERPETUAL", ...extra });
  assert.deepEqual(eligibleSymbols({ symbols: [
    s("A"), s("B", { status: "SETTLING" }), s("C", { quoteAsset: "USDC" }),
    s("D", { contractType: "CURRENT_QUARTER" }), s("E", { contractType: "TRADIFI_PERPETUAL" }),
  ] }), ["A", "E"]);
});

test("message has symbol, price, RSI and timeframe", () => {
  const text = alertText({ symbol: "BTCUSDT", price: 49000, rsi: 6.5, time: 0 }, { period: 14, interval: "5m", threshold: 7 });
  for (const part of ["BTCUSDT", "49000", "6.50", "5m"]) assert.ok(text.includes(part));
});
