import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { BotApiError, EndpointError } from 'sdk';
import { ali, as, bek, command, count, dana, last, onMessage, setTime, start, telegram, tick, wait } from './setup.js';

const FRI = '2027-01-08', SAT = '2027-01-09';
beforeEach(() => start());

const refused = (promise) => assert.rejects(promise, EndpointError);
const answer = (u, code, free, likes = []) => as(u, code, 'answer', { free, likes });
async function open(extra = {}) {
  const code = await command(ali);
  await as(ali, code, 'setup', { days: [FRI, SAT], title: 'Dinner', minPeople: 2, hours: 24, ...extra });
  return code;
}

test('a full hangout: the best time, then the place liked by those who can come', async () => {
  const code = await open();
  assert.equal(last().reply_markup.inline_keyboard[0][0].url, `https://t.me/test_bot/plan?startapp=${code}`);
  await as(ali, code, 'addPlace', { name: 'Cafe' });
  await as(bek, code, 'addPlace', { name: 'Park', url: 'https://maps.example/park' });
  await answer(ali, code, [`${SAT}/evening`, `${FRI}/evening`], [2]);
  await answer(bek, code, [`${SAT}/evening`], [2]);
  // Dana likes the cafe but is only free on Friday.
  await answer(dana, code, [`${FRI}/morning`], [1]);
  wait(24);
  await tick();
  const v = await as(ali, code, 'view');
  assert.equal(v.status, 'final');
  assert.equal(v.meetAt, Date.parse('2027-01-09T14:00:00Z')); // 19:00 in Tashkent
  assert.equal(v.placeId, 2);
  const { text } = last();
  assert.match(text, /Saturday 9 January at 19:00/);
  assert.match(text, /href="https:\/\/maps\.example\/park">Park/);
  assert.match(text, /Coming: Ali, Bek$/);
});

test('the group message updates as people answer, and names are made safe', async () => {
  const code = await open();
  await answer(dana, code, [`${SAT}/evening`]);
  const { text } = last('editMessageText');
  assert.match(text, /Answered: Dana &lt;b&gt;/);
  assert.match(text, /Best so far: Saturday 9 January, evening \(1 person free\)/);
});

test('the starter breaks a time tie and then a place tie', async () => {
  const code = await open();
  await as(ali, code, 'addPlace', { name: 'Cafe' });
  await as(ali, code, 'addPlace', { name: 'Park' });
  for (const u of [ali, bek]) await answer(u, code, [`${FRI}/evening`, `${SAT}/evening`], [1, 2]);
  await as(ali, code, 'decide');
  let v = await as(bek, code, 'view');
  assert.deepEqual(v.tie, { kind: 'time', choices: [`${FRI}/evening`, `${SAT}/evening`] });
  await refused(as(bek, code, 'breakTie', { choice: `${SAT}/evening` }));
  await refused(as(ali, code, 'breakTie', { choice: `${SAT}/morning` }));
  v = await as(ali, code, 'breakTie', { choice: `${SAT}/evening` });
  assert.deepEqual(v.tie, { kind: 'place', choices: [1, 2] });
  assert.match(last('editMessageText').text, /The time is Saturday 9 January, evening, but the places are tied/);
  v = await as(ali, code, 'breakTie', { choice: 2 });
  assert.deepEqual([v.status, v.slot, v.placeId], ['final', `${SAT}/evening`, 2]);
});

test('an unanswered tie settles itself on the earliest option', async () => {
  const code = await open();
  await as(ali, code, 'addPlace', { name: 'Cafe' });
  await as(ali, code, 'addPlace', { name: 'Park' });
  for (const u of [ali, bek]) await answer(u, code, [`${FRI}/evening`, `${SAT}/evening`]);
  wait(24); await tick();
  assert.equal((await as(ali, code, 'view')).status, 'tiebreak');
  wait(3); await tick();
  const v = await as(ali, code, 'view');
  assert.deepEqual([v.status, v.slot, v.placeId], ['final', `${FRI}/evening`, 1]);
});

test('too few people: the starter can give more time', async () => {
  const code = await open({ minPeople: 3 });
  for (const u of [ali, bek]) await answer(u, code, [`${SAT}/evening`]);
  wait(24); await tick();
  assert.equal((await as(ali, code, 'view')).status, 'short');
  await refused(as(bek, code, 'extend', { hours: 24 }));
  assert.equal((await as(ali, code, 'extend', { hours: 24 })).status, 'open');
  await answer(dana, code, [`${SAT}/evening`]);
  wait(24); await tick();
  assert.equal((await as(ali, code, 'view')).status, 'final');
});

test('one reminder goes out before the deadline and names friends from earlier hangouts', async () => {
  const first = await open();
  await answer(bek, first, []);
  await as(ali, first, 'cancel');
  const code = await open();
  await answer(ali, code, [`${SAT}/evening`]);
  wait(17); await tick();
  assert.equal(count(/answers close/), 0);
  wait(1); await tick(); await tick();
  assert.equal(count(/answers close/), 1);
  assert.match(last().text, /Still waiting for <a href="tg:\/\/user\?id=2">Bek<\/a>\./);
});

test('after the plan is final: replies, changes and a reminder on the day', async () => {
  const code = await open();
  for (const u of [ali, bek]) await answer(u, code, [`${SAT}/evening`]);
  await as(ali, code, 'decide');
  await as(dana, code, 'rsvp', { coming: true });
  await as(bek, code, 'rsvp', { coming: false });
  assert.match(last('editMessageText').text, /Coming: Ali, Dana/);
  await as(bek, code, 'addPlace', { name: 'Cafe' });
  await refused(as(bek, code, 'adjust', { time: '20:30', placeId: 1 }));
  const v = await as(ali, code, 'adjust', { time: '20:30', placeId: 1 });
  assert.equal(v.meetAt, Date.parse('2027-01-09T15:30:00Z'));
  setTime('2027-01-09T12:30:00Z');
  await tick(); await tick();
  assert.equal(count(/coming up/), 1);
});

test('answers after the deadline and times before it are refused', async () => {
  const code = await open({ days: ['2027-01-05', SAT] });
  const v = await answer(ali, code, ['2027-01-05/morning', `${SAT}/evening`]);
  assert.ok(!v.slots.some((s) => s.key === '2027-01-05/morning'));
  wait(25);
  await refused(answer(bek, code, [`${SAT}/evening`]));
});

test('bad input is refused', async () => {
  const code = await command(ali);
  const good = { days: [SAT], title: 'x', minPeople: 2, hours: 24 };
  await refused(as(bek, code, 'setup', good));
  for (const bad of [{ days: [] }, { days: ['2026-01-01'] }, { days: ['nope'] }, { minPeople: 1 }, { hours: 0 }, { hours: '24' }, { hours: 168, days: [FRI] }]) {
    await refused(as(ali, code, 'setup', { ...good, ...bad }));
  }
  await as(ali, code, 'setup', good);
  for (const url of ['javascript:alert(1)', 'http://x.test', 'https://x.test/"onclick=']) await refused(as(ali, code, 'addPlace', { name: 'Cafe', url }));
  await as(ali, code, 'addPlace', { name: ' Cafe ' });
  await refused(as(bek, code, 'addPlace', { name: 'cafe' }));
  await refused(as(ali, code, 'constructor'));
  await refused(as(ali, 'wrong', 'view'));
});

test('one message makes one hangout, and other commands are ignored', async () => {
  await command(ali, '/hangout', 7000);
  await command(ali, '/hangout', 7000);
  await command(ali, '/hangout@other_bot');
  await command(ali, 'hangout?');
  assert.equal(telegram.sent.length, 1);
});

test('a message that fails to send is tried again, once', async () => {
  const code = await open();
  for (const u of [ali, bek]) await answer(u, code, [`${SAT}/evening`]);
  telegram.fail = (m) => (m === 'sendMessage' ? new BotApiError(429, { retry_after: 40 }) : null);
  assert.equal((await as(ali, code, 'decide')).status, 'final');
  telegram.fail = null;
  await tick();
  assert.equal(count(/is on!/), 0);
  wait(1 / 60);
  await tick(); await tick();
  assert.equal(count(/is on!/), 1);
});

test('a group the bot was removed from is not tried for ever', async () => {
  const code = await open();
  telegram.fail = () => new BotApiError(403);
  await as(ali, code, 'cancel');
  telegram.fail = null;
  wait(1); await tick();
  assert.equal(count(/cancelled/), 0);
});

test('a group that becomes a supergroup keeps its hangouts', async () => {
  const code = await open();
  await onMessage({ message_id: 50, chat: { id: -100, type: 'group' }, migrate_to_chat_id: -200 });
  await as(ali, code, 'cancel');
  assert.equal(last().chat_id, -200);
});

test('many changes at the same moment are all kept, and the card ends up right', async () => {
  const code = await open();
  const crowd = Array.from({ length: 12 }, (_, i) => ({ id: 10 + i, first_name: `F${i}` }));
  await Promise.all(crowd.map((u) => answer(u, code, [`${SAT}/evening`])));
  const v = await as(ali, code, 'view');
  assert.equal(v.slots.find((s) => s.key === `${SAT}/evening`).free.length, 12);
  await tick();
  assert.match(last('editMessageText').text, /12 people free/);
});

test('answers and the timer at the same moment send one final plan', async () => {
  const code = await open();
  for (const u of [ali, bek]) await answer(u, code, [`${SAT}/evening`]);
  wait(24);
  await Promise.all([tick(), tick(), tick()]);
  assert.equal(count(/is on!/), 1);
});
