// Replays a real trading day through the alert logic, sampling the price every 250ms
// as Binance's live kline stream does.
// Usage: node scripts/replay.js <5m-klines.csv of the day before and the day> <aggTrades.csv>
import { createReadStream, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { CANDLE_MS, createPair, update } from "../pair.js";
import { averages, step, value } from "../rsi.js";

const [klinesFile, tradesFile] = process.argv.slice(2);
const klines = readFileSync(klinesFile, "utf8").split("\n").map((l) => l.split(","))
  .filter((p) => /^\d/.test(p[0])).map((p) => ({ open: Number(p[0]), close: Number(p[4]) }))
  .sort((a, b) => a.open - b.open);
const closeOf = new Map(klines.map((k) => [k.open, k.close]));
const utc = (t) => new Date(t).toISOString().slice(11, 23);

let pair, candle, last, pending, ticks = 0, alerts = 0, rearms = 0, mismatches = 0;
const lines = [];
const apply = (price, final) => {
  const wasBelow = pair.below;
  const result = update(pair, { open: candle, price, final }, 7);
  if (result === "gap") throw new Error("gap in data");
  return { result, wasBelow };
};
// One live update: the latest trade of a 250ms window.
function tick({ time, price }) {
  const open = time - (time % CANDLE_MS);
  ticks++;
  const { result, wasBelow } = apply(price, false);
  if (result) {
    alerts++;
    // Independent check: recalculate from all closed candles plus this price.
    const full = value(step(averages(klines.filter((k) => k.open < open).map((k) => k.close), 14), price, 14));
    lines.push(`${utc(time)}  ALERT   price ${price}  RSI ${pair.rsi.toFixed(2)}  (recalculated ${full.toFixed(2)})`);
  } else if (wasBelow && !pair.below) {
    rearms++;
    lines.push(`${utc(time)}  re-arm  price ${price}  RSI ${pair.rsi.toFixed(2)}`);
  }
}
for await (const line of createInterface({ input: createReadStream(tradesFile) })) {
  const [, rawPrice, , , , rawTime] = line.split(",");
  const time = Number(rawTime), price = Number(rawPrice);
  if (!time) continue; // header
  const open = time - (time % CANDLE_MS);
  if (!pair) {
    pair = createPair(klines.filter((k) => k.open < open), { period: 14 });
    candle = open;
  }
  if (pending && Math.floor(time / 250) !== Math.floor(pending.time / 250)) tick(pending);
  // Close every finished candle (including ones with no trades) at its official close.
  while (candle < open) {
    if (last !== undefined && closeOf.get(candle) !== last) mismatches++;
    apply(closeOf.get(candle), true);
    candle += CANDLE_MS;
    last = undefined;
  }
  last = price;
  pending = { time, price };
}
tick(pending);
console.log(lines.slice(0, 12).join("\n"));
console.log(`${ticks} live updates, ${alerts} alerts, ${rearms} re-arms, ${mismatches} candle closes differ from Binance's klines`);
