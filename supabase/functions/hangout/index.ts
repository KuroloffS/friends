import postgres from "npm:postgres@3.4.7";
import { createPlanner } from "./planner.ts";
import { telegram } from "./telegram.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 3, idle_timeout: 20 });

async function start() {
  const botToken = Deno.env.get("HANGOUT_BOT_TOKEN");
  if (!botToken) throw new Error("The secret HANGOUT_BOT_TOKEN is not set");
  const [settings] = await sql`select * from hangout.settings`;
  return createPlanner({
    sql, tg: telegram(botToken), now: () => new Date(), botToken,
    botUsername: settings.bot_username ?? "",
    webhookSecret: settings.webhook_secret,
    cronSecret: settings.cron_secret,
    appName: "plan",
    functionUrl: `${supabaseUrl}/functions/v1/hangout`,
    webOrigin: Deno.env.get("HANGOUT_WEB_ORIGIN") ?? "https://kuroloffs.github.io",
    timezone: Deno.env.get("HANGOUT_TIMEZONE") ?? "Asia/Tashkent",
  });
}

let planner: ReturnType<typeof start> | null = null;

Deno.serve(async (req) => {
  try {
    const res = await (await (planner ??= start())).handle(req);
    // Connecting can change the bot's username, so read the settings again next time.
    if (new URL(req.url).pathname.endsWith("/connect")) planner = null;
    return res;
  } catch (e) {
    planner = null;
    console.error("start failed", String(e));
    return Response.json({ error: "The bot isn't set up yet." }, { status: 503 });
  }
});
