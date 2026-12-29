// A stand-in for the platform's SDK, on an in-memory SQLite database and a pretend Telegram.
import { DatabaseSync } from 'node:sqlite';

let sqlite;
let messageId = 100;
export const telegram = { sent: [], fail: null };

export function reset(ddl) {
  sqlite = new DatabaseSync(':memory:');
  for (const statement of ddl) sqlite.exec(statement);
  telegram.sent = [];
  telegram.fail = null;
  store.clear();
}

// Give way before each query, as the real database does, so that races can happen in tests.
const pause = () => new Promise((r) => setImmediate(r));
const query = (sql, params, writing) => {
  if (!writing && !/^\s*SELECT/i.test(sql)) throw new Error('Read query looks like a write one'); // the platform refuses it too
  return sqlite.prepare(sql).all(params);
};
export const db = {
  async run(sql, params = {}) {
    await pause();
    const rows = query(sql, params, true);
    return { rows, rowsAffected: Number(sqlite.prepare('SELECT changes() AS n').get().n) };
  },
  async get(sql, params = {}) { await pause(); return query(sql, params)[0] ?? null; },
  async all(sql, params = {}) { await pause(); return query(sql, params); },
};

export class BotApiError extends Error {
  constructor(code, parameters = {}) { super(`Bot API ${code}`); Object.assign(this, { code, parameters }); }
}
export class EndpointError extends Error {}

export const api = new Proxy({}, {
  get: (_, method) => async (body = {}) => {
    await pause();
    const error = telegram.fail?.(method);
    if (error) throw error;
    if (method === 'getMe') return { username: 'test_bot' };
    telegram.sent.push({ method, body });
    return { message_id: ++messageId };
  },
});

const store = new Map();
export const cache = { get: async (k) => store.get(k) ?? null, set: async (k, v) => void store.set(k, v) };
