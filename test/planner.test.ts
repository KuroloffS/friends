import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { bestPlaces, zoned } from "../supabase/functions/hangout/rules.ts";
import { TelegramError } from "../supabase/functions/hangout/telegram.ts";
import { world } from "./setup.ts";

const ali = { id: 1, first_name: "Ali" }, bek = { id: 2, first_name: "Bek" }, dana = { id: 3, first_name: "Dana <b>" };
const FRI = "2027-01-08", SAT = "2027-01-09";
let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => { w = await world(); });
afterEach(() => w.close());

async function open(extra: object = {}) {
  const code = await w.command(ali);
  const r = await w.as(ali, code, "setup", { dates: [FRI, SAT], title: "Dinner", minPeople: 2, hours: 24, ...extra });
  assert.equal(r.status, 200, r.data.error);
  return code;
}
const answer = (u: typeof ali, code: string, free: string[], likes: number[] = []) => w.as(u, code, "answer", { free, likes });

test("a full hangout: the best time, then the place liked by those who can come", async () => {
  const code = await open();
  const a = (await w.as(ali, code, "addPlace", { name: "Cafe" })).data.places[0].id;
  const b = (await w.as(bek, code, "addPlace", { name: "Park", url: "https://maps.example/park" })).data.places[1].id;
  await answer(ali, code, [`${SAT}/evening`, `${FRI}/evening`], [b]);
  await answer(bek, code, [`${SAT}/evening`], [b]);
  // Dana likes the cafe but is only free on Friday.
  await answer(dana, code, [`${FRI}/morning`], [a]);
  w.wait(24);
  await w.tick();
  const v = (await w.as(ali, code, "view")).data;
  assert.equal(v.status, "final");
  assert.equal(v.final.meetAt, "2027-01-09T14:00:00.000Z"); // 19:00 in Tashkent
  assert.equal(v.final.placeId, b);
  const { text } = w.last().body;
  assert.match(text, /Saturday,? 9 January.*19:00/);
  assert.match(text, /href="https:\/\/maps\.example\/park">Park/);
  assert.match(text, /Coming: Ali, Bek/);
  assert.doesNotMatch(text, /Dana/);
});

test("the group message updates as people answer, and names are made safe", async () => {
  const code = await open();
  await answer(dana, code, [`${SAT}/evening`]);
  const { text } = w.last("editMessageText").body;
  assert.match(text, /Answered: Dana &lt;b&gt;/);
  assert.match(text, /Best so far: Saturday,? 9 January, evening \(1 person free\)/);
});

test("the starter breaks a time tie and then a place tie", async () => {
  const code = await open();
  await w.as(ali, code, "addPlace", { name: "Cafe" });
  const places = (await w.as(ali, code, "addPlace", { name: "Park" })).data.places;
  for (const u of [ali, bek]) await answer(u, code, [`${FRI}/evening`, `${SAT}/evening`], places.map((p: any) => p.id));
  await w.as(ali, code, "decide");
  let v = (await w.as(bek, code, "view")).data;
  assert.deepEqual(v.tie, { kind: "time", choices: [`${FRI}/evening`, `${SAT}/evening`] });
  assert.equal((await w.as(bek, code, "breakTie", { choice: `${SAT}/evening` })).status, 422);
  v = (await w.as(ali, code, "breakTie", { choice: `${SAT}/evening` })).data;
  assert.equal(v.tie.kind, "place");
  v = (await w.as(ali, code, "breakTie", { choice: String(places[1].id) })).data;
  assert.equal(v.status, "final");
  assert.equal(v.final.placeId, places[1].id);
  assert.equal(v.final.day, SAT);
});

test("an unanswered tie settles itself on the earliest option", async () => {
  const code = await open();
  await w.as(ali, code, "addPlace", { name: "Cafe" });
  await w.as(ali, code, "addPlace", { name: "Park" });
  for (const u of [ali, bek]) await answer(u, code, [`${FRI}/evening`, `${SAT}/evening`]);
  w.wait(24); await w.tick();
  assert.equal((await w.as(ali, code, "view")).data.status, "tiebreak");
  w.wait(3); await w.tick();
  const v = (await w.as(ali, code, "view")).data;
  assert.equal(v.status, "final");
  assert.equal(v.final.day, FRI);
  assert.equal(v.final.placeId, v.places[0].id);
});

test("too few people: the starter can give more time", async () => {
  const code = await open({ minPeople: 3 });
  for (const u of [ali, bek]) await answer(u, code, [`${SAT}/evening`]);
  w.wait(24); await w.tick();
  assert.equal((await w.as(ali, code, "view")).data.status, "short");
  assert.equal((await w.as(bek, code, "extend", { hours: 24 })).status, 422);
  assert.equal((await w.as(ali, code, "extend", { hours: 24 })).data.status, "open");
  await answer(dana, code, [`${SAT}/evening`]);
  w.wait(24); await w.tick();
  assert.equal((await w.as(ali, code, "view")).data.status, "final");
});

test("one reminder goes out before the deadline and names friends from earlier hangouts", async () => {
  const first = await open();
  await answer(bek, first, []);
  await w.as(ali, first, "cancel");
  const code = await open();
  await answer(ali, code, [`${SAT}/evening`]);
  w.wait(17); await w.tick();
  const before = w.sent.length;
  w.wait(1); await w.tick(); await w.tick();
  assert.equal(w.sent.length, before + 1);
  assert.match(w.last().body.text, /Still waiting for <a href="tg:\/\/user\?id=2">Bek<\/a>/);
});

test("after the plan is final: replies, changes and a reminder on the day", async () => {
  const code = await open();
  for (const u of [ali, bek]) await answer(u, code, [`${SAT}/evening`]);
  await w.as(ali, code, "decide");
  assert.equal((await w.as(dana, code, "rsvp", { coming: true })).data.people.length, 3);
  await w.as(bek, code, "rsvp", { coming: false });
  assert.match(w.last("editMessageText").body.text, /Coming: Ali, Dana/);
  const place = (await w.as(bek, code, "addPlace", { name: "Cafe" })).data.places[0].id;
  assert.equal((await w.as(bek, code, "adjust", { time: "20:30", placeId: place })).status, 422);
  const v = (await w.as(ali, code, "adjust", { time: "20:30", placeId: place })).data;
  assert.equal(v.final.meetAt, "2027-01-09T15:30:00.000Z");
  w.state.now = new Date("2027-01-09T12:30:00Z");
  const before = w.sent.length;
  await w.tick(); await w.tick();
  assert.equal(w.sent.length, before + 1);
  assert.match(w.last().body.text, /coming up/);
});

test("answers after the deadline and times before it are refused", async () => {
  const code = await open({ dates: ["2027-01-05", SAT] });
  await answer(ali, code, ["2027-01-05/morning", `${SAT}/evening`]);
  const v = (await w.as(ali, code, "view")).data;
  assert.ok(!v.slots.some((s: any) => s.key === "2027-01-05/morning"));
  w.wait(25);
  assert.equal((await answer(bek, code, [`${SAT}/evening`])).status, 422);
});

test("bad input is refused", async () => {
  const code = await w.command(ali);
  const setup = { dates: [SAT], title: "x", minPeople: 2, hours: 24 };
  assert.equal((await w.as(bek, code, "setup", setup)).status, 422);
  for (const bad of [{ dates: [] }, { dates: ["2026-01-01"] }, { dates: ["nope"] }, { minPeople: 1 }, { hours: 0 }, { hours: 168, dates: [FRI] }]) {
    assert.equal((await w.as(ali, code, "setup", { ...setup, ...bad })).status, 422, JSON.stringify(bad));
  }
  await w.as(ali, code, "setup", setup);
  for (const url of ["javascript:alert(1)", "http://x.test", "nonsense"]) {
    assert.equal((await w.as(ali, code, "addPlace", { name: "Cafe", url })).status, 422, url);
  }
  assert.equal((await w.as(ali, code, "addPlace", { name: " Cafe " })).status, 200);
  assert.equal((await w.as(bek, code, "addPlace", { name: "cafe" })).status, 422);
  assert.equal((await w.as(ali, code, "constructor")).status, 400);
  assert.equal((await w.as(ali, "wrong", "view")).status, 422);
});

test("forged or old sign-ins and wrong secrets are refused", async () => {
  const code = await open();
  const good = await w.initData(ali);
  const forged = good.replace("Ali", "Eve");
  assert.equal((await w.post("api", { initData: forged, code, action: "view" })).status, 401);
  const old = await w.initData(ali, new Date(w.state.now.getTime() - 25 * 3600_000));
  assert.equal((await w.post("api", { initData: old, code, action: "view" })).status, 401);
  assert.equal((await w.post("telegram", {}, { "x-telegram-bot-api-secret-token": "nope" })).status, 401);
  assert.equal((await w.post("tick", {})).status, 401);
});

test("connecting tells Telegram where to send messages, and only our timer's secret can do it", async () => {
  assert.equal((await w.post("connect", {})).status, 401);
  const r = await w.post("connect", {}, { "x-cron-secret": "cron" });
  assert.equal(r.data.username, "test_bot");
  assert.equal(w.last("setWebhook").body.url, "https://fn.test/hangout/telegram");
  assert.equal(w.last("setWebhook").body.secret_token, "hook");
  const [s] = await w.sql`select * from hangout.settings`;
  assert.equal(s.bot_username, "test_bot");
  assert.notEqual(s.cron_secret, s.webhook_secret);
});

test("a repeated update makes one hangout, and other bots' commands are ignored", async () => {
  await w.command(ali, "/hangout", 7);
  await w.command(ali, "/hangout", 7);
  await w.command(ali, "/hangout@other_bot", 8);
  await w.command(ali, "hangout?", 9);
  assert.equal((await w.sql`select * from hangout.hangouts`).length, 1);
  assert.equal(w.sent.length, 1);
});

test("a message that fails to send is tried again, once Telegram recovers", async () => {
  const code = await open();
  for (const u of [ali, bek]) await answer(u, code, [`${SAT}/evening`]);
  w.state.fail = (m) => (m === "sendMessage" ? new TelegramError(m, 429, "Too Many Requests", 40) : null);
  assert.equal((await w.as(ali, code, "decide")).data.status, "final");
  w.state.fail = null;
  const count = () => w.sent.filter((s) => s.body.text?.includes("is on!")).length;
  await w.tick();
  assert.equal(count(), 0);
  w.wait(1 / 60);
  await w.tick(); await w.tick();
  assert.equal(count(), 1);
});

test("a group that becomes a supergroup keeps its hangouts", async () => {
  const code = await open();
  await w.hook({ message: { message_id: 50, chat: { id: -100, type: "group" }, migrate_to_chat_id: -200 } });
  await w.as(ali, code, "cancel");
  assert.equal(w.last().body.chat_id, -200);
});

test("two answers at the same moment are both kept", async () => {
  const code = await open();
  await Promise.all([ali, bek, dana].map((u) => answer(u, code, [`${SAT}/evening`])));
  const v = (await w.as(ali, code, "view")).data;
  assert.equal(v.slots.find((s: any) => s.key === `${SAT}/evening`).free.length, 3);
});

test("rules: time zones with clock changes, and likes from people who can't come don't count", () => {
  assert.equal(zoned("2027-07-01", "10:00", "Europe/Berlin").toISOString(), "2027-07-01T08:00:00.000Z");
  assert.equal(zoned("2027-01-01", "10:00", "America/New_York").toISOString(), "2027-01-01T15:00:00.000Z");
  const p = (id: number, likes: number[]) => ({ id, name: "", url: null, addedBy: 1, addedByName: "", likes });
  assert.deepEqual(bestPlaces([p(1, [8, 9]), p(2, [1])], [1, 2]).map((x) => x.id), [2]);
});
