// Sends what a hangout has waiting. Whoever holds the lease sends; anyone else leaves it to them.
import { api, BotApiError } from 'sdk';
import { card, dayOf, reminder } from './messages.js';
import { change, missingFriends } from './store.js';
import { content, pageLink, say } from './telegram.js';

const LEASE = 60_000;
const MAX_ATTEMPTS = 8;

function claim(h) {
  const now = Date.now();
  if (h.leaseUntil > now || h.retryAt > now) return null;
  const job = h.outbox[0] ?? (h.cardStale && h.cardId ? 'edit' : null);
  if (!job) return null;
  h.leaseUntil = now + LEASE;
  // A new or refreshed card shows everything up to this moment.
  if (job === 'card' || job === 'edit') h.cardStale = false;
  return job;
}

export async function deliver(id) {
  for (let i = 0; i < 6; i++) {
    const found = await change(id, claim);
    const job = found.result;
    if (!job) return;
    let cardId = null;
    let error = null;
    try {
      cardId = await send(found, job);
    } catch (e) {
      error = e;
      console.error('send failed', job, e);
    }
    await change(id, (h) => {
      h.leaseUntil = 0;
      if (cardId) h.cardId = cardId;
      // 400 and 403 mean the text is unchanged, the message is gone, or the bot was removed. Trying again won't help.
      const hopeless = error instanceof BotApiError && (error.code === 400 || error.code === 403);
      if (error && !hopeless && ++h.attempts < MAX_ATTEMPTS) {
        h.retryAt = Date.now() + 1000 * Math.max(error.parameters?.retry_after ?? 0, 30 * h.attempts);
        if (job === 'edit') h.cardStale = true;
        return;
      }
      if (job !== 'edit') h.outbox.shift();
      h.attempts = 0;
      h.retryAt = 0;
    });
    if (error) return;
  }
}

async function send({ id, chatId, code, h }, job) {
  if (job === 'remind' && h.status !== 'open') return null;
  if (job === 'dayof' && h.status !== 'final') return null;
  const message = job === 'remind' ? reminder(h, await missingFriends(chatId, id, h)) : job === 'dayof' ? dayOf(h) : card(h);
  const button = message.button && { text: message.button, url: await pageLink(code) };
  if (job === 'edit') {
    await api.editMessageText({ chat_id: chatId, message_id: h.cardId, ...content(message.text, button) });
    return null;
  }
  const sent = await say(chatId, h.threadId, message.text, button);
  if (job !== 'card') return null;
  // The newest card replaces the old one. Telegram may refuse to delete an old message, which does no harm.
  if (h.cardId) await api.deleteMessage({ chat_id: chatId, message_id: h.cardId }).catch(() => {});
  return sent.message_id;
}
