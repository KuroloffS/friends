import { deliver } from '../lib/deliver.js';
import { ANONYMOUS, PRIVATE, WELCOME } from '../lib/messages.js';
import { newHangout } from '../lib/planner.js';
import { create, moveChat } from '../lib/store.js';
import { fullName, say, username } from '../lib/telegram.js';

export default async function (m) {
  if (m.migrate_to_chat_id) return void (await moveChat(m.chat.id, m.migrate_to_chat_id));
  const [, name, bot, rest] = /^\/(\w+)(?:@(\w+))?(?:\s+([\s\S]*))?$/.exec(m.text ?? '') ?? [];
  if (!name) return;
  const me = await username();
  if (bot && bot.toLowerCase() !== me.toLowerCase()) return;

  const threadId = m.is_topic_message ? m.message_thread_id : null;
  if (m.chat.type === 'private') {
    return void (await say(m.chat.id, null, PRIVATE, { text: 'Add me to a group', url: `https://t.me/${me}?startgroup=true` }));
  }
  if (name === 'start' || name === 'help') return void (await say(m.chat.id, threadId, WELCOME));
  if (name !== 'hangout') return;
  if (m.sender_chat || !m.from) return void (await say(m.chat.id, threadId, ANONYMOUS));

  const creator = { id: m.from.id, name: fullName(m.from) };
  const id = await create(m.chat.id, m.message_id, newHangout({ threadId, creator, title: rest, now: Date.now() }));
  if (id) await deliver(id);
}
