import postgres from "npm:postgres@3.4.7";
import { createPlanner } from "./planner.ts";
import { telegram } from "./telegram.ts";

const env = (name: string) => {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`Missing setting: ${name}`);
  return v;
};

const botToken = env("BOT_TOKEN");
const planner = createPlanner({
  sql: postgres(env("SUPABASE_DB_URL"), { prepare: false, max: 3 }),
  tg: telegram(botToken),
  now: () => new Date(),
  botToken,
  botUsername: env("BOT_USERNAME"),
  webhookSecret: env("WEBHOOK_SECRET"),
  cronSecret: env("CRON_SECRET"),
  appLink: env("APP_LINK"),
  webOrigin: env("WEB_ORIGIN"),
  timezone: Deno.env.get("TIMEZONE") ?? "Asia/Tashkent",
});

Deno.serve(planner.handle);
