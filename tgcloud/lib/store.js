import { db } from 'sdk';
import { nextDue } from './planner.js';

const read = (row) => row && { id: row.id, rev: row.rev, chatId: row.chat_id, code: row.code, h: JSON.parse(row.data) };

/** Save a new hangout. Returns its id, or null if this message already started one. */
export async function create(chatId, messageId, h) {
  const saved = await db.run(
    `INSERT INTO hangouts (code, chat_id, message_id, rev, due_at, data)
     VALUES (lower(hex(randomblob(12))), :chat, :message, 0, :due, :data)
     ON CONFLICT (chat_id, message_id) DO NOTHING RETURNING id`,
    { ':chat': chatId, ':message': messageId, ':due': nextDue(h), ':data': JSON.stringify(h) });
  return saved.rows[0]?.id ?? null;
}

export const byId = async (id) => read(await db.get('SELECT * FROM hangouts WHERE id = :id', { ':id': id }));
export const byCode = async (code) => read(await db.get('SELECT * FROM hangouts WHERE code = :code', { ':code': code }));

/** Change a hangout. If someone else saved first, start again from what they saved. */
export async function change(id, edit) {
  for (let i = 0; i < 20; i++) {
    const found = await byId(id);
    const before = JSON.stringify(found.h);
    const result = edit(found.h);
    const data = JSON.stringify(found.h);
    if (data === before) return { ...found, result };
    const saved = await db.run(
      'UPDATE hangouts SET data = :data, due_at = :due, rev = rev + 1 WHERE id = :id AND rev = :rev',
      { ':data': data, ':due': nextDue(found.h), ':id': id, ':rev': found.rev });
    if (saved.rowsAffected === 1) return { ...found, result };
  }
  throw new Error(`hangout ${id} is too busy to save`);
}

export async function due(now) {
  const rows = await db.all('SELECT id FROM hangouts WHERE due_at <= :now ORDER BY due_at LIMIT 20', { ':now': now });
  return rows.map((r) => r.id);
}

/** Friends who joined this chat's recent hangouts but haven't answered this one. */
export async function missingFriends(chatId, id, h) {
  const rows = await db.all('SELECT data FROM hangouts WHERE chat_id = :chat AND id <> :id ORDER BY id DESC LIMIT 10', { ':chat': chatId, ':id': id });
  const found = new Map();
  for (const p of rows.flatMap((r) => JSON.parse(r.data).people)) if (!found.has(p.id)) found.set(p.id, { id: p.id, name: p.name });
  for (const p of h.people) found.delete(p.id);
  return [...found.values()].slice(0, 20);
}

export const moveChat = (from, to) => db.run('UPDATE hangouts SET chat_id = :to WHERE chat_id = :from', { ':to': to, ':from': from });
