const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat } = process.env;
export const telegramReady = Boolean(token && chat);

// Telegram limits how fast one chat can be messaged, so messages go out one at a time.
let queue = Promise.resolve();
export function sendTelegram(text) {
  if (!telegramReady) return Promise.resolve("not set up");
  const result = queue.then(() => deliver(text));
  queue = result.then(() => new Promise((done) => setTimeout(done, 1100)));
  return result;
}

async function deliver(text) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chat, text }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return "sent";
      if (res.status !== 429) {
        console.error(`Telegram refused the message: HTTP ${res.status}`);
        break;
      }
      const wait = (await res.json()).parameters?.retry_after ?? 5;
      await new Promise((done) => setTimeout(done, wait * 1000));
    } catch (err) {
      // Never log the URL: it contains the bot token.
      console.error(`Telegram send failed: ${err.name}`);
    }
  }
  return "failed";
}
