import { table, integer, text, index, uniqueIndex } from 'sdk/db';

// A hangout is one JSON document. The platform has no transactions, so keeping everything
// in one row, guarded by `rev`, is what makes each change all-or-nothing.
export const hangouts = table('hangouts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull(),
  chatId: integer('chat_id').notNull(),
  // The /hangout message that started it, so a repeated update can't start a second one.
  messageId: integer('message_id').notNull(),
  rev: integer('rev').notNull().default(0),
  // When the timer should next look at it, in unix milliseconds. Empty means never.
  dueAt: integer('due_at'),
  data: text('data').notNull(),
}, (t) => ({
  code: uniqueIndex('uidx_hangouts_code').on(t.code),
  source: uniqueIndex('uidx_hangouts_source').on(t.chatId, t.messageId),
  due: index('idx_hangouts_due').on(t.dueAt),
}));
