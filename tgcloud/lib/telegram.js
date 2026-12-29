import { api, cache } from 'sdk';

/** The page's short name in BotFather, the last part of https://t.me/my_bot/plan */
const APP_NAME = 'plan';

export async function username() {
  let name = await cache.get('username');
  if (!name) {
    name = (await api.getMe()).username;
    await cache.set('username', name, { ttl: 3600 });
  }
  return name;
}

export const pageLink = async (code) => `https://t.me/${await username()}/${APP_NAME}?startapp=${code}`;
export const fullName = (u) => [u.first_name, u.last_name].filter(Boolean).join(' ').slice(0, 60) || 'Friend';

export const content = (text, button) => ({
  text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
  reply_markup: { inline_keyboard: button ? [[button]] : [] },
});

export const say = (chatId, threadId, text, button) =>
  api.sendMessage({ chat_id: chatId, ...(threadId ? { message_thread_id: threadId } : {}), ...content(text, button) });
