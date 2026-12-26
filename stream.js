// Live 5-minute candle updates for many pairs over Binance's websocket.
const BASE = process.env.BINANCE_FUTURES_WS_URL || "wss://fstream.binance.com";
const PER_SOCKET = 200;
const SILENCE_MS = 60_000;

export function streamKlines(symbols, interval, onKline) {
  const stops = [];
  for (let i = 0; i < symbols.length; i += PER_SOCKET) {
    stops.push(connect(symbols.slice(i, i + PER_SOCKET), interval, onKline));
  }
  return () => stops.forEach((stop) => stop());
}

function connect(symbols, interval, onKline) {
  const streams = symbols.map((s) => `${encodeURIComponent(s.toLowerCase())}@kline_${interval}`).join("/");
  let socket, watchdog, retry, stopped = false;

  function open() {
    socket = new WebSocket(`${BASE}/market/stream?streams=${streams}`);
    const current = socket;
    const reconnect = () => {
      if (stopped || current !== socket) return;
      socket = null;
      clearTimeout(watchdog);
      current.close();
      retry = setTimeout(open, 3000);
    };
    const alive = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(reconnect, SILENCE_MS);
    };
    alive();
    current.onmessage = ({ data }) => {
      if (current !== socket) return;
      alive();
      const k = JSON.parse(data).data?.k;
      if (k) onKline(k.s, { open: k.t, price: Number(k.c), final: k.x });
    };
    // Binance also drops every connection after 24 hours.
    current.onclose = reconnect;
    current.onerror = () => {
      console.error("Binance live stream error, reconnecting");
      reconnect();
    };
  }

  open();
  return () => {
    stopped = true;
    clearTimeout(watchdog);
    clearTimeout(retry);
    socket?.close();
  };
}
