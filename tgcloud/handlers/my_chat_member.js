import { WELCOME } from '../lib/messages.js';
import { say } from '../lib/telegram.js';

const isIn = (member) => member.status === 'member' || member.status === 'administrator';

// Say hello when someone adds the bot to a group.
export default async function (update) {
  if (!['group', 'supergroup'].includes(update.chat.type)) return;
  if (isIn(update.new_chat_member) && !isIn(update.old_chat_member)) await say(update.chat.id, null, WELCOME);
}
