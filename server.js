import { createServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { alertText } from "./alert.js";
import { eligibleSymbols, get } from "./binance.js";
import { createPair, update } from "./pair.js";
import { streamKlines } from "./stream.js";
import { sendTelegram, telegramReady } from "./telegram.js";

const config = {
  interval: "5m",
  period: 14,
  threshold: 7, // alert each time live RSI goes below this
};
const SYMBOL_REFRESH_MS = 5 * 60_000;
const CONCURRENCY = 10; // parallel history downloads
// Set by Railway when a volume is attached; keeps alert state across restarts and redeploys.
const STATE_FILE = join(process.env.RAILWAY_VOLUME_MOUNT_PATH || "./data", "state.json");

const pairs = new Map(); // symbol -> alert state, once its history is loaded
let symbols = [];
let stopStream = () => {};
let lastError = null;

const saved = await readFile(STATE_FILE, "utf8").then(JSON.parse).catch((err) => {
  if (err.code !== "ENOENT") console.error(`Could not read saved state: ${err.message}`);
  return {};
});
let alerts = saved.alerts ?? []; // newest first
const below = new Set(saved.below ?? []); // pairs that alerted and haven't re-armed

// Changes are written at most once at a time, however many pairs change together.
let dirty = false, saving = false;
async function save() {
  dirty = true;
  if (saving) return;
  saving = true;
  while (dirty) {
    dirty = false;
    try {
      await mkdir(dirname(STATE_FILE), { recursive: true });
      await writeFile(`${STATE_FILE}.tmp`, JSON.stringify({ alerts, below: [...below] }));
      await rename(`${STATE_FILE}.tmp`, STATE_FILE);
    } catch (err) {
      console.error(`Could not save state: ${err.message}`);
    }
  }
  saving = false;
}

async function raise(symbol, pair) {
  const alert = { time: Date.now(), symbol, price: pair.price, rsi: pair.rsi };
  alert.telegram = await sendTelegram(alertText(alert, config));
  console.log(`Alert: ${symbol} RSI ${alert.rsi.toFixed(2)} (telegram: ${alert.telegram})`);
  // A failed send re-arms the pair, so the next price still below 7 tries again.
  if (alert.telegram === "failed") {
    pair.below = false;
    below.delete(symbol);
  } else {
    alerts = [alert, ...alerts].slice(0, 100);
  }
  save();
}

function onKline(symbol, kline) {
  const pair = pairs.get(symbol);
  if (!pair) return; // history still loading
  const result = update(pair, kline, config.threshold);
  if (result === "gap") {
    pairs.delete(symbol);
    return load(symbol);
  }
  pair.updatedAt = Date.now();
  if (pair.below !== below.has(symbol)) {
    pair.below ? below.add(symbol) : below.delete(symbol);
    save();
  }
  if (result) raise(symbol, pair);
}

// History is downloaded once per pair (and again after a gap); live prices do the rest.
const waiting = new Set();
let loaders = 0;
function load(symbol) {
  waiting.add(symbol);
  while (loaders < CONCURRENCY && loaders < waiting.size) runLoader();
}

async function runLoader() {
  loaders++;
  for (const symbol of waiting) {
    waiting.delete(symbol);
    try {
      const candles = (await get(`/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${config.interval}&limit=199`))
        .map((c) => ({ open: c[0], price: Number(c[4]), close: Number(c[4]), closeTime: c[6] }));
      const forming = candles.at(-1)?.closeTime >= Date.now() ? candles.pop() : null;
      const pair = createPair(candles, { period: config.period, below: below.has(symbol) });
      if (!pair || !symbols.includes(symbol)) continue; // too new (retried later) or delisted
      pairs.set(symbol, pair);
      if (forming) onKline(symbol, forming);
    } catch (err) {
      lastError = err.message; // retried by the next refresh
    }
  }
  loaders--;
}

async function refreshSymbols() {
  try {
    const next = eligibleSymbols(await get("/fapi/v1/exchangeInfo"));
    if (!next.length) throw new Error("Binance listed no eligible pairs");
    const added = next.filter((s) => !symbols.includes(s));
    const removed = symbols.filter((s) => !next.includes(s));
    for (const symbol of removed) {
      pairs.delete(symbol);
      waiting.delete(symbol);
      if (below.delete(symbol)) save();
    }
    if (added.length || removed.length) {
      if (symbols.length) console.log(`Pairs added: ${added.join(", ") || "none"}; removed: ${removed.join(", ") || "none"}`);
      stopStream();
      stopStream = streamKlines(next, config.interval, onKline);
    }
    symbols = next;
    lastError = null;
    for (const symbol of symbols) if (!pairs.has(symbol)) load(symbol);
    setTimeout(refreshSymbols, SYMBOL_REFRESH_MS);
  } catch (err) {
    lastError = err.message;
    console.error(`Pair list refresh failed: ${err.message}`);
    setTimeout(refreshSymbols, 60_000);
  }
}

const liveCount = () => [...pairs.values()].filter((p) => Date.now() - p.updatedAt < SYMBOL_REFRESH_MS).length;

// Tells you on Telegram when live scanning starts, stops working, or recovers.
let reported;
function reportStatus() {
  const live = liveCount();
  const ok = symbols.length > 0 && live > symbols.length / 2;
  if (ok === reported) return;
  reported = ok;
  const reason = lastError || "no live prices from Binance";
  if (!ok) console.error(`Not scanning: ${reason}`);
  sendTelegram(ok
    ? `RSI alerts are on: watching ${live} USDT-M perpetual pairs live, ${config.interval}, RSI(${config.period}) below ${config.threshold}`
    : `RSI alerts are NOT working: ${reason}`,
  ).then((result) => console.log(`Telegram status message: ${result} (${live} of ${symbols.length} pairs live)`));
}
setTimeout(() => {
  reportStatus();
  setInterval(reportStatus, 30_000);
}, 90_000);

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  if (pathname === "/api/state") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    const live = liveCount();
    res.end(JSON.stringify({
      config, telegramReady, error: lastError,
      pairs: symbols.length,
      live,
      lowest: [...pairs].map(([symbol, p]) => ({ symbol, price: p.price, rsi: p.rsi })).sort((a, b) => a.rsi - b.rsi).slice(0, 25),
      alerts,
    }));
  } else if (pathname === "/health") {
    res.end("ok");
  } else if (pathname === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(await readFile(new URL("./public/index.html", import.meta.url)));
  } else {
    res.writeHead(404).end("Not found");
  }
}).listen(Number(process.env.PORT || 8080), "0.0.0.0", () => console.log("Listening"));

refreshSymbols();
