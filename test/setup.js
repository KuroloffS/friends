import { mock } from 'node:test';
import { reset, telegram } from 'sdk';
import endpoint from '../tgcloud/endpoints/hangout.js';
import onMessage from '../tgcloud/handlers/message.js';
import { hangouts } from '../tgcloud/schema.js';
import tick from '../tgcloud/tasks/tick.js';
import { db } from 'sdk';

export const START_AT = '2027-01-04T07:00:00Z'; // Monday, 12:00 in Tashkent
export const ali = { id: 1, first_name: 'Ali' }, bek = { id: 2, first_name: 'Bek' }, dana = { id: 3, first_name: 'Dana <b>' };

/** An empty database, a pretend Telegram and a clock we control. */
export function start(at = START_AT) {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: Date.parse(at) });
  reset(hangouts.ddl);
}
export const wait = (hours) => mock.timers.setTime(Date.now() + hours * 3600_000);
export const setTime = (at) => mock.timers.setTime(Date.parse(at));
export { telegram, tick, onMessage, db };

let messageId = 0;
export async function command(user, text = '/hangout@test_bot Dinner', id = ++messageId) {
  await onMessage({ message_id: id, chat: { id: -100, type: 'supergroup' }, from: user, text });
  return (await db.get('SELECT code FROM hangouts ORDER BY id DESC LIMIT 1'))?.code;
}
export const as = (user, code, action, input = {}) => endpoint({ ...input, action }, { initData: { user, start_param: code } });
export const last = (method = 'sendMessage') => telegram.sent.filter((s) => s.method === method).at(-1).body;
export const count = (pattern) => telegram.sent.filter((s) => s.method === 'sendMessage' && pattern.test(s.body.text)).length;
