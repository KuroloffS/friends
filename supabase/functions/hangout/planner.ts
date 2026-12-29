import { addDays, bestPlaces, bestSlots, HOUR, localDay, slotsAfter, START, zoned, type Slot } from "./rules.ts";
import { ANONYMOUS, card, dayOf, PRIVATE, reminder, WELCOME } from "./messages.ts";
import { load, type Hangout, type Sql } from "./store.ts";
import { fullName, sameText, TelegramError, verifyInitData, type Telegram } from "./telegram.ts";

export type Config = {
  sql: Sql; tg: Telegram; now: () => Date;
  botToken: string; botUsername: string; webhookSecret: string; cronSecret: string;
  /** The page's short name in BotFather, the last part of https://t.me/my_bot/plan */
  appName: string;
  /** The public address of this function */
  functionUrl: string;
  /** The web address the page is served from, such as https://name.github.io */
  webOrigin: string;
  timezone: string;
};

const TIEBREAK_HOURS = 3;
const DAY_REMINDER_HOURS = 3;
const MAX_DAYS_AHEAD = 30;
const MAX_ATTEMPTS = 8;

/** A problem the person can fix. Its message is shown on the page. */
class Problem extends Error {}
function must(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Problem(message);
}

type User = { id: number; name: string };

export function createPlanner(cfg: Config) {
  const { sql, tg, now } = cfg;

  const queue = (tx: Sql, h: { id: number }, kind: "card" | "remind" | "dayof") =>
    tx`insert into hangout.outbox (hangout_id, kind, next_try) values (${h.id}, ${kind}, ${now()})`;
  const touch = (tx: Sql, h: { id: number }) => tx`update hangout.hangouts set card_dirty = true where id = ${h.id}`;

  // ---------- Settling the plan ----------

  /** Move a closed hangout as far towards a final plan as the rules allow. */
  async function settle(tx: Sql, h: Hangout, takeEarliest: boolean) {
    let slot: Slot | null = h.finalDate ? { day: h.finalDate, part: h.finalPart! } : null;
    if (!slot) {
      const best = bestSlots(slotsAfter(h.dates, now(), h.timezone), h.free);
      if (best.count < h.minPeople) {
        await tx`update hangout.hangouts set status = 'short', tiebreak_until = null where id = ${h.id}`;
        return queue(tx, h, "card");
      }
      if (best.slots.length > 1 && !takeEarliest) return askForTiebreak(tx, h, best.slots[0]);
      slot = best.slots[0];
      await tx`update hangout.hangouts set final_date = ${slot.day}, final_part = ${slot.part} where id = ${h.id}`;
    }
    const coming = h.free.filter((f) => f.day === slot.day && f.part === slot.part).map((f) => f.userId);
    let placeId = h.finalPlaceId;
    if (!placeId && h.places.length) {
      const top = bestPlaces(h.places, coming);
      if (top.length > 1 && !takeEarliest) return askForTiebreak(tx, h, slot);
      placeId = top[0].id;
    }
    const meetAt = zoned(slot.day, START[slot.part], h.timezone);
    const soon = meetAt.getTime() - now().getTime() < (DAY_REMINDER_HOURS + 1) * HOUR;
    await tx`update hangout.people set coming = (user_id = any(${coming}::bigint[])) where hangout_id = ${h.id}`;
    await tx`
      update hangout.hangouts set status = 'final', final_place_id = ${placeId}, meet_at = ${meetAt},
        tiebreak_until = null, day_reminded = ${soon} where id = ${h.id}`;
    await queue(tx, h, "card");
  }

  async function askForTiebreak(tx: Sql, h: Hangout, earliest: Slot) {
    if (h.status === "tiebreak") return touch(tx, h);
    // Leave the group some notice, even when the tied time is close.
    const start = zoned(earliest.day, START[earliest.part], h.timezone).getTime();
    const wait = Math.min(TIEBREAK_HOURS * HOUR, Math.max(0, (start - now().getTime()) / 2));
    await tx`
      update hangout.hangouts set status = 'tiebreak', tiebreak_until = ${new Date(now().getTime() + wait)} where id = ${h.id}`;
    await queue(tx, h, "card");
  }

  // ---------- What people do on the page ----------

  const cleanText = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

  function readDeadline(v: unknown, dates: string[], timezone: string): Date {
    const hours = Number(v);
    must(Number.isFinite(hours) && hours >= 1 && hours <= 7 * 24, "Choose a deadline between 1 hour and 7 days.");
    const deadline = new Date(now().getTime() + hours * HOUR);
    must(slotsAfter(dates, deadline, timezone).length, "The deadline is after all the days you chose. Choose a shorter deadline or later days.");
    return deadline;
  }

  const actions: Record<string, (tx: Sql, h: Hangout, me: User, input: any) => Promise<unknown>> = {
    async view() {},

    async setup(tx, h, me, input) {
      must(me.id === h.creatorId, `Only ${h.creatorName} can set this up.`);
      must(h.status === "draft", "This hangout has already started.");
      must(Array.isArray(input.dates), "Choose at least one day.");
      const today = localDay(now(), h.timezone);
      const dates = [...new Set(input.dates.map(String) as string[])].sort();
      must(dates.length >= 1 && dates.length <= 14, "Choose between 1 and 14 days.");
      must(dates.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d)) && d >= today && d <= addDays(today, MAX_DAYS_AHEAD)),
        `Choose days within the next ${MAX_DAYS_AHEAD} days.`);
      const min = Number(input.minPeople);
      must(Number.isInteger(min) && min >= 2 && min <= 50, "At least 2 people make a hangout.");
      const deadline = readDeadline(input.hours, dates, h.timezone);
      await tx`
        update hangout.hangouts set status = 'open', title = ${cleanText(input.title, 60) || h.title}, dates = ${dates}::text[]::date[],
          min_people = ${min}, opened_at = ${now()}, deadline = ${deadline} where id = ${h.id}`;
      await queue(tx, h, "card");
    },

    async answer(tx, h, me, input) {
      must(h.status === "open" && h.deadline! > now(), "Answers are closed.");
      must(Array.isArray(input.free) && Array.isArray(input.likes), "Something went wrong. Reopen the page.");
      const wanted = new Set(input.free.map(String));
      const free = slotsAfter(h.dates, h.deadline!, h.timezone).filter((s) => wanted.has(`${s.day}/${s.part}`));
      const likes = h.places.filter((p) => input.likes.includes(p.id));
      await savePerson(tx, h, me);
      await tx`delete from hangout.free_slots where hangout_id = ${h.id} and user_id = ${me.id}`;
      for (const s of free) {
        await tx`insert into hangout.free_slots (hangout_id, user_id, day, part) values (${h.id}, ${me.id}, ${s.day}, ${s.part})`;
      }
      await tx`delete from hangout.likes where user_id = ${me.id} and place_id in (select id from hangout.places where hangout_id = ${h.id})`;
      for (const p of likes) await tx`insert into hangout.likes (place_id, user_id) values (${p.id}, ${me.id})`;
      await touch(tx, h);
    },

    async addPlace(tx, h, me, input) {
      const open = h.status === "open" && h.deadline! > now();
      must(open || (h.status === "final" && !h.finalPlaceId), "Places are already decided.");
      const name = cleanText(input.name, 80);
      must(name, "Give the place a name.");
      must(h.places.length < 15, "There are already 15 places to choose from.");
      must(!h.places.some((p) => p.name.toLowerCase() === name.toLowerCase()), "That place is already on the list.");
      let url: string | null = null;
      if (cleanText(input.url, 1)) {
        const parsed = URL.parse(String(input.url).trim());
        must(parsed && parsed.protocol === "https:" && parsed.href.length <= 500, "The map link should start with https://");
        url = parsed.href;
      }
      const [p] = await tx`
        insert into hangout.places (hangout_id, name, url, added_by, added_by_name)
        values (${h.id}, ${name}, ${url}, ${me.id}, ${me.name}) returning id`;
      if (h.people.some((x) => x.id === me.id)) await tx`insert into hangout.likes (place_id, user_id) values (${p.id}, ${me.id})`;
    },

    async decide(tx, h, me) {
      must(me.id === h.creatorId, `Only ${h.creatorName} can close the answers.`);
      must(h.status === "open", "Answers are already closed.");
      await settle(tx, h, false);
    },

    async breakTie(tx, h, me, input) {
      must(me.id === h.creatorId, `Only ${h.creatorName} can break the tie.`);
      must(h.status === "tiebreak", "The tie is already settled.");
      if (!h.finalDate) {
        const tied = bestSlots(slotsAfter(h.dates, now(), h.timezone), h.free).slots;
        const pick = tied.find((s) => `${s.day}/${s.part}` === input.choice);
        must(pick, "Choose one of the tied times.");
        await tx`update hangout.hangouts set final_date = ${pick.day}, final_part = ${pick.part} where id = ${h.id}`;
      } else {
        const coming = h.free.filter((f) => f.day === h.finalDate && f.part === h.finalPart).map((f) => f.userId);
        const pick = bestPlaces(h.places, coming).find((p) => p.id === Number(input.choice));
        must(pick, "Choose one of the tied places.");
        await tx`update hangout.hangouts set final_place_id = ${pick.id} where id = ${h.id}`;
      }
      await settle(tx, (await load(tx, { id: h.id }))!, false);
    },

    async extend(tx, h, me, input) {
      must(me.id === h.creatorId, `Only ${h.creatorName} can give more time.`);
      must(h.status === "short", "This hangout doesn't need more time.");
      const deadline = readDeadline(input.hours, h.dates, h.timezone);
      await tx`
        update hangout.hangouts set status = 'open', opened_at = ${now()}, deadline = ${deadline}, reminded = false where id = ${h.id}`;
      await queue(tx, h, "card");
    },

    async adjust(tx, h, me, input) {
      must(me.id === h.creatorId, `Only ${h.creatorName} can change the plan.`);
      must(h.status === "final", "There is no final plan to change yet.");
      must(/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time), "Choose a time.");
      const meetAt = zoned(h.finalDate!, input.time, h.timezone);
      must(meetAt > now(), "That time has already passed.");
      const place = input.placeId ? h.places.find((p) => p.id === Number(input.placeId)) : null;
      must(place || !input.placeId, "Choose a place from the list.");
      const placeId = place?.id ?? null;
      if (meetAt.getTime() === h.meetAt!.getTime() && placeId === h.finalPlaceId) return;
      const soon = meetAt.getTime() - now().getTime() < (DAY_REMINDER_HOURS + 1) * HOUR;
      await tx`
        update hangout.hangouts set meet_at = ${meetAt}, final_place_id = ${placeId}, day_reminded = ${soon} where id = ${h.id}`;
      await queue(tx, h, "card");
    },

    async rsvp(tx, h, me, input) {
      must(h.status === "final" && h.meetAt! > now(), "This hangout has already started.");
      await savePerson(tx, h, me);
      await tx`update hangout.people set coming = ${input.coming === true} where hangout_id = ${h.id} and user_id = ${me.id}`;
      await touch(tx, h);
    },

    async cancel(tx, h, me) {
      must(me.id === h.creatorId, `Only ${h.creatorName} can cancel.`);
      must(h.status !== "cancelled", "This hangout is already cancelled.");
      must(h.status !== "final" || h.meetAt! > now(), "This hangout has already started.");
      await tx`update hangout.hangouts set status = 'cancelled' where id = ${h.id}`;
      await queue(tx, h, "card");
    },
  };

  const savePerson = (tx: Sql, h: Hangout, me: User) => tx`
    insert into hangout.people (hangout_id, user_id, name, answered_at) values (${h.id}, ${me.id}, ${me.name}, ${now()})
    on conflict (hangout_id, user_id) do update set name = excluded.name`;

  /** What the page needs to draw itself. */
  function view(h: Hangout, me: User) {
    const after = h.status === "open" ? h.deadline! : now();
    const slots = slotsAfter(h.dates, after, h.timezone);
    const slot = h.finalDate ? { day: h.finalDate, part: h.finalPart! } : null;
    const freeAtSlot = slot ? h.free.filter((f) => f.day === slot.day && f.part === slot.part).map((f) => f.userId) : [];
    const today = localDay(now(), h.timezone);
    return {
      title: h.title, status: h.status, timezone: h.timezone, me: me.id, isCreator: me.id === h.creatorId, creatorName: h.creatorName,
      today, minPeople: h.minPeople, deadline: h.deadline, tiebreakUntil: h.tiebreakUntil, starts: START,
      days: h.status === "draft" ? Array.from({ length: 14 }, (_, i) => addDays(today, i)) : h.dates,
      slots: slots.map((s) => ({
        key: `${s.day}/${s.part}`, ...s, free: h.free.filter((f) => f.day === s.day && f.part === s.part).map((f) => f.userId),
      })),
      people: h.people, places: h.places,
      tie: h.status !== "tiebreak" ? null
        : slot ? { kind: "place", choices: bestPlaces(h.places, freeAtSlot).map((p) => String(p.id)) }
        : { kind: "time", choices: bestSlots(slots, h.free).slots.map((s) => `${s.day}/${s.part}`) },
      final: slot && { ...slot, meetAt: h.meetAt, placeId: h.finalPlaceId },
    };
  }

  async function api(body: any) {
    const me = await verifyInitData(String(body?.initData ?? ""), cfg.botToken, now());
    if (!me) return { status: 401, data: { error: "Please reopen this page from Telegram." } };
    const action = Object.hasOwn(actions, body.action) ? actions[body.action] : null;
    if (!action) return { status: 400, data: { error: "Unknown action." } };
    try {
      const h = await sql.begin(async (tx: Sql) => {
        const found = await load(tx, { code: String(body.code ?? "") }, body.action !== "view");
        must(found, "This hangout doesn't exist any more.");
        await action(tx, found, me, body);
        return load(tx, { id: found.id });
      });
      if (body.action !== "view") await flush();
      return { status: 200, data: view(h, me) };
    } catch (e) {
      if (e instanceof Problem) return { status: 422, data: { error: e.message } };
      throw e;
    }
  }

  // ---------- Messages in Telegram ----------

  const newCode = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");

  async function webhook(update: any) {
    const added = update.my_chat_member;
    if (added && ["group", "supergroup"].includes(added.chat.type)) {
      const isIn = (s: string) => s === "member" || s === "administrator";
      if (isIn(added.new_chat_member.status) && !isIn(added.old_chat_member.status)) await say(added.chat.id, WELCOME);
      return;
    }
    const m = update.message;
    if (!m) return;
    if (m.migrate_to_chat_id) {
      await sql`update hangout.hangouts set chat_id = ${m.migrate_to_chat_id} where chat_id = ${m.chat.id}`;
      return;
    }
    const cmd = /^\/(\w+)(?:@(\w+))?(?:\s+([\s\S]*))?$/.exec(m.text ?? "");
    if (!cmd || (cmd[2] && cmd[2].toLowerCase() !== cfg.botUsername.toLowerCase())) return;
    if (m.chat.type === "private") {
      await say(m.chat.id, PRIVATE, { text: "Add me to a group", url: `https://t.me/${cfg.botUsername}?startgroup=true` });
      return;
    }
    if (cmd[1] === "start" || cmd[1] === "help") return void (await say(m.chat.id, WELCOME, undefined, m.message_thread_id));
    if (cmd[1] !== "hangout") return;
    if (m.sender_chat || !m.from) return void (await say(m.chat.id, ANONYMOUS, undefined, m.message_thread_id));
    await sql.begin(async (tx: Sql) => {
      // Telegram repeats an update it isn't sure we received, so one message makes one hangout.
      const [row] = await tx`
        insert into hangout.hangouts (code, chat_id, thread_id, source_message_id, creator_id, creator_name, title, timezone, created_at)
        values (${newCode()}, ${m.chat.id}, ${m.is_topic_message ? m.message_thread_id : null}, ${m.message_id}, ${m.from.id},
          ${fullName(m.from)}, ${cleanText(cmd[3], 60) || "Hangout"}, ${cfg.timezone}, ${now()})
        on conflict (chat_id, source_message_id) do nothing returning id`;
      if (row) await queue(tx, row, "card");
    });
    await flush();
  }

  function say(chatId: number, text: string, button?: { text: string; url: string }, threadId?: number | null) {
    return tg("sendMessage", {
      chat_id: chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true },
      ...(threadId ? { message_thread_id: threadId } : {}),
      ...(button ? { reply_markup: { inline_keyboard: [[button]] } } : {}),
    });
  }

  const cardButton = (h: Hangout, label: string | null) =>
    label ? { text: label, url: `https://t.me/${cfg.botUsername}/${cfg.appName}?startapp=${h.code}` } : undefined;

  /** Send everything waiting, then bring changed cards up to date. */
  async function flush() {
    for (let i = 0; i < 50; i++) {
      // Taking a message moves its next try forward, so two runs never send the same one.
      const [job] = await sql`
        update hangout.outbox set attempts = attempts + 1, next_try = ${new Date(now().getTime() + 60_000)}
        where id = (select id from hangout.outbox where next_try <= ${now()} order by id limit 1 for update skip locked)
        returning *`;
      if (!job) break;
      try {
        await send((await load(sql, { id: Number(job.hangout_id) }))!, job.kind);
        await sql`delete from hangout.outbox where id = ${job.id}`;
      } catch (e) {
        console.error("send failed", job.kind, String(e));
        const gone = e instanceof TelegramError && (e.code === 403 || e.code === 400);
        if (gone || job.attempts >= MAX_ATTEMPTS) await sql`delete from hangout.outbox where id = ${job.id}`;
        else {
          const wait = Math.max(e instanceof TelegramError ? e.retryAfter : 0, 30 * job.attempts);
          await sql`update hangout.outbox set next_try = ${new Date(now().getTime() + wait * 1000)} where id = ${job.id}`;
        }
      }
    }
    const dirty = await sql`
      update hangout.hangouts set card_dirty = false where card_dirty and card_message_id is not null returning id`;
    for (const { id } of dirty) {
      const h = (await load(sql, { id: Number(id) }))!;
      const c = card(h);
      const button = cardButton(h, c.button);
      try {
        await tg("editMessageText", {
          chat_id: h.chatId, message_id: h.cardMessageId, text: c.text, parse_mode: "HTML", link_preview_options: { is_disabled: true },
          reply_markup: { inline_keyboard: button ? [[button]] : [] },
        });
      } catch (e) {
        // 400 means the text is unchanged or the message is gone. Anything else is worth another try.
        if (!(e instanceof TelegramError && (e.code === 400 || e.code === 403))) await touch(sql, h);
      }
    }
  }

  async function send(h: Hangout, kind: string) {
    if (kind === "remind") {
      if (h.status !== "open") return;
      const missing = await sql`
        select distinct on (p.user_id) p.user_id, p.name from hangout.people p join hangout.hangouts o on o.id = p.hangout_id
        where o.chat_id = ${h.chatId} and p.user_id <> all(${h.people.map((p) => p.id)}::bigint[])
        order by p.user_id, p.answered_at desc limit 20`;
      const text = reminder(h, missing.map((p: any) => ({ id: Number(p.user_id), name: p.name })));
      await say(h.chatId, text, cardButton(h, "Answer"), h.threadId);
      return;
    }
    if (kind === "dayof") {
      if (h.status === "final") await say(h.chatId, dayOf(h), cardButton(h, "Details"), h.threadId);
      return;
    }
    const c = card(h);
    const sent = await say(h.chatId, c.text, cardButton(h, c.button), h.threadId);
    await sql`update hangout.hangouts set card_message_id = ${sent.message_id} where id = ${h.id}`;
    // The newest card replaces the old one. Telegram may refuse to delete an old message, which does no harm.
    if (h.cardMessageId) await tg("deleteMessage", { chat_id: h.chatId, message_id: h.cardMessageId }).catch(() => {});
  }

  /** Runs every minute: close answers, settle ties, send reminders. */
  async function tick() {
    const due = await sql`
      select id from hangout.hangouts where
        (status = 'open' and (deadline <= ${now()} or (not reminded and ${now()}::timestamptz >= deadline - least((deadline - opened_at) / 4, interval '6 hours'))))
        or (status = 'tiebreak' and tiebreak_until <= ${now()})
        or (status = 'final' and not day_reminded and ${now()}::timestamptz >= meet_at - make_interval(hours => ${DAY_REMINDER_HOURS}))`;
    for (const { id } of due) {
      try {
        await sql.begin(async (tx: Sql) => {
          const h = (await load(tx, { id: Number(id) }, true))!;
          if (h.status === "open" && h.deadline! <= now()) return settle(tx, h, false);
          if (h.status === "open" && !h.reminded) {
            await tx`update hangout.hangouts set reminded = true where id = ${h.id}`;
            return queue(tx, h, "remind");
          }
          if (h.status === "tiebreak" && h.tiebreakUntil! <= now()) return settle(tx, h, true);
          if (h.status === "final" && !h.dayReminded) {
            await tx`update hangout.hangouts set day_reminded = true where id = ${h.id}`;
            if (h.meetAt! > now()) await queue(tx, h, "dayof");
          }
        });
      } catch (e) {
        console.error("tick failed for one hangout", String(e));
      }
    }
    await flush();
  }

  /** Run once after the bot's token is saved, and again if the token changes. */
  async function connect() {
    const me = await tg("getMe", {});
    await sql`update hangout.settings set bot_username = ${me.username}`;
    await tg("setWebhook", {
      url: `${cfg.functionUrl}/telegram`, secret_token: cfg.webhookSecret, allowed_updates: ["message", "my_chat_member"],
    });
    await tg("setMyCommands", { commands: [{ command: "hangout", description: "Plan a hangout" }] });
    return me.username;
  }

  // ---------- Web entry point ----------

  async function handle(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname.split("/").pop();
    const cors = {
      "access-control-allow-origin": cfg.webOrigin, "access-control-allow-headers": "content-type", vary: "Origin",
    };
    const json = (data: unknown, status = 200) => Response.json(data, { status, headers: cors });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return json({ error: "Not found" }, 404);
    try {
      if (path === "api") {
        const r = await api(await req.json());
        return json(r.data, r.status);
      }
      if (path === "telegram") {
        if (!sameText(req.headers.get("x-telegram-bot-api-secret-token") ?? "", cfg.webhookSecret)) return json({}, 401);
        await webhook(await req.json());
        return json({});
      }
      if (path === "tick" || path === "connect") {
        if (!sameText(req.headers.get("x-cron-secret") ?? "", cfg.cronSecret)) return json({}, 401);
        if (path === "connect") return json({ username: await connect() });
        await tick();
        return json({});
      }
      return json({ error: "Not found" }, 404);
    } catch (e) {
      console.error(path, e);
      return json({ error: "Something went wrong. Please try again." }, 500);
    }
  }

  return { handle, tick };
}
