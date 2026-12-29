import { readFileSync } from "node:fs";
import postgres from "postgres";
import { createPlanner } from "../supabase/functions/hangout/planner.ts";
import { signInitData, TelegramError } from "../supabase/functions/hangout/telegram.ts";

export const TOKEN = "1:test";
export const START_AT = "2027-01-04T07:00:00Z"; // Monday, 12:00 in Tashkent
export type Sent = { method: string; body: any };

/** A planner on a fresh, empty database, with a pretend Telegram and a clock we control. */
export async function world() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5432/hangout_test";
  if (!/_test$/.test(new URL(url).pathname)) throw new Error("The test database name must end in _test, because its data is erased.");
  const sql = postgres(url, { prepare: false, max: 5, onnotice: () => {} });
  await sql`create schema if not exists extensions`;
  await sql`create extension if not exists pgcrypto schema extensions`;
  await sql`drop schema if exists hangout cascade`;
  await sql.unsafe(readFileSync(new URL("../supabase/migrations/20261229000000_hangout.sql", import.meta.url), "utf8"));

  const sent: Sent[] = [];
  const state = { now: new Date(START_AT), fail: null as null | ((m: string) => TelegramError | null) };
  let messageId = 100;
  const planner = createPlanner({
    sql, now: () => state.now, botToken: TOKEN, botUsername: "test_bot", webhookSecret: "hook", cronSecret: "cron",
    appName: "plan", functionUrl: "https://fn.test/hangout", webOrigin: "https://example.test", timezone: "Asia/Tashkent",
    tg: async (method, body) => {
      const error = state.fail?.(method);
      if (error) throw error;
      sent.push({ method, body });
      return { message_id: ++messageId, username: "test_bot" };
    },
  });
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await planner.handle(new Request(`https://fn.test/hangout/${path}`, { method: "POST", headers, body: JSON.stringify(body) }));
    return { status: res.status, data: await res.json() as any };
  };
  const initData = async (user: { id: number; first_name: string }, at = state.now) => {
    const fields = { auth_date: String(Math.floor(at.getTime() / 1000)), user: JSON.stringify(user) };
    return new URLSearchParams({ ...fields, hash: await signInitData(fields, TOKEN) }).toString();
  };
  let commandId = 0;
  return {
    sql, sent, state, planner, post, initData,
    hook: (update: unknown) => post("telegram", update, { "x-telegram-bot-api-secret-token": "hook" }),
    tick: () => post("tick", {}, { "x-cron-secret": "cron" }),
    wait: (hours: number) => { state.now = new Date(state.now.getTime() + hours * 3600_000); },
    last: (method = "sendMessage") => sent.filter((s) => s.method === method).at(-1)!,
    async command(user: { id: number; first_name: string }, text = "/hangout@test_bot Dinner", id = ++commandId) {
      await this.hook({ message: { message_id: id, chat: { id: -100, type: "supergroup" }, from: user, text } });
      const [h] = await sql`select code from hangout.hangouts order by id desc limit 1`;
      return h?.code as string;
    },
    async as(user: { id: number; first_name: string }, code: string, action: string, input: object = {}) {
      return post("api", { initData: await initData(user), code, action, ...input });
    },
    close: () => sql.end(),
  };
}
