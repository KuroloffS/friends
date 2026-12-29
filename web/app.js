import { API_URL } from "./config.js";

const tg = window.Telegram?.WebApp;
const code = tg?.initDataUnsafe?.start_param ?? new URLSearchParams(location.search).get("tgWebAppStartParam") ?? "";
const app = document.getElementById("app");
const PARTS = ["morning", "afternoon", "evening"];

let data = null;
let mine = { free: new Set(), likes: new Set() }; // what I have picked, saved or not
let changed = false;
let busy = false;
const setup = { dates: new Set() };

// ---------- Small helpers ----------

/** Build an element. Text is always set as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "on") node.addEventListener(tag === "form" ? "submit" : "click", v);
    else if (k === "share") node.style.setProperty("--share", v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const asDate = (day) => new Date(`${day}T00:00:00Z`);
const fmt = (at, options) => new Intl.DateTimeFormat("en-GB", options).format(at);
const weekday = (day, style = "short") => fmt(asDate(day), { weekday: style, timeZone: "UTC" });
const shortDate = (day) => fmt(asDate(day), { day: "numeric", month: "short", timeZone: "UTC" });
const slotName = (s) => `${weekday(s.day, "long")} ${shortDate(s.day)}, ${s.part}`;
const clock = (at) => fmt(new Date(at), { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: data.timezone });
const moment = (at) => `${fmt(new Date(at), { weekday: "long", day: "numeric", month: "long", timeZone: data.timezone })} at ${clock(at)}`;
const nameOf = (id) => (id === data.me ? "You" : data.people.find((p) => p.id === id)?.name ?? "Friend");
const names = (ids) => ids.map(nameOf).join(", ");
const mapUrl = (p) => p.url ?? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.name)}`;

let toastTimer;
function toast(text) {
  const t = document.getElementById("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4000);
}

function openLink(url) {
  return (e) => {
    e.preventDefault();
    if (tg?.openLink) tg.openLink(url);
    else window.open(url, "_blank", "noopener");
  };
}

function confirmFirst(question, then) {
  if (tg?.showConfirm) tg.showConfirm(question, (yes) => yes && then());
  else if (window.confirm(question)) then();
}

function setChanged(value) {
  changed = value;
  if (value) tg?.enableClosingConfirmation?.();
  else tg?.disableClosingConfirmation?.();
}

async function call(action, input = {}) {
  const res = await fetch(`${API_URL}/api`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...input, action, code, initData: tg?.initData ?? "" }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

function takeMine() {
  mine = {
    free: new Set(data.slots.filter((s) => s.free.includes(data.me)).map((s) => s.key)),
    likes: new Set(data.places.filter((p) => p.likes.includes(data.me)).map((p) => p.id)),
  };
}

/** Send a change and redraw. Returns whether it worked. */
async function act(action, input, done) {
  if (busy) return false;
  busy = true;
  document.querySelectorAll("button").forEach((b) => (b.disabled = true));
  try {
    data = await call(action, input);
    if (action !== "addPlace") {
      takeMine();
      setChanged(false);
    }
    if (done) toast(done);
    return true;
  } catch (e) {
    toast(e instanceof TypeError ? "No connection. Your choices are still here, so try again." : e.message);
    return false;
  } finally {
    busy = false;
    draw();
  }
}

async function refresh() {
  if (busy || changed || document.hidden || !data || data.status === "draft") return;
  if (app.contains(document.activeElement) && document.activeElement.matches("input, select")) return;
  try {
    const fresh = await call("view");
    if (busy || changed) return;
    if (JSON.stringify(fresh) === JSON.stringify(data)) return;
    data = fresh;
    takeMine();
    draw();
  } catch { /* the next refresh tries again */ }
}

// ---------- Screens ----------

const bar = (label, on, disabled) => el("div", { class: "bar" }, el("button", { class: "primary", type: "button", on, disabled }, label));

function deadlineSelect(id) {
  const options = [[3, "3 hours"], [6, "6 hours"], [12, "12 hours"], [24, "1 day"], [48, "2 days"], [72, "3 days"]];
  return el("select", { id }, options.map(([h, t]) => el("option", { value: h, selected: h === 24 }, t)));
}

function drawSetup() {
  if (!data.isCreator) return [el("h1", {}, data.title), el("p", {}, `${data.creatorName} is still choosing the days. Come back in a moment.`)];
  const days = data.days.map((day) =>
    el("button", {
      class: "cell", type: "button", "aria-pressed": String(setup.dates.has(day)),
      on: (e) => {
        setup.dates.has(day) ? setup.dates.delete(day) : setup.dates.add(day);
        e.currentTarget.setAttribute("aria-pressed", String(setup.dates.has(day)));
        document.querySelector(".bar button").disabled = !setup.dates.size;
      },
    }, weekday(day), el("br"), shortDate(day)));
  const title = el("input", { id: "title", maxlength: 60, value: setup.title ?? data.title });
  const min = el("input", { id: "min", type: "number", inputmode: "numeric", min: 2, max: 50, value: setup.min ?? 2 });
  const hours = deadlineSelect("hours");
  if (setup.hours) hours.value = setup.hours;
  return [
    el("h1", {}, "Start a hangout"),
    el("p", { class: "quiet" }, "Your friends will mark when they are free on these days."),
    el("section", {}, el("h2", {}, "Which days could work?"), el("div", { class: "days" }, days)),
    el("section", {},
      el("label", { for: "title" }, "What are you planning?"), title,
      el("div", { class: "two" },
        el("div", {}, el("label", { for: "hours" }, "Time to answer"), hours),
        el("div", {}, el("label", { for: "min" }, "Fewest people"), min))),
    bar("Ask the group", () => {
      Object.assign(setup, { title: title.value, min: min.value, hours: hours.value });
      act("setup", { dates: [...setup.dates], title: title.value, minPeople: Number(min.value), hours: Number(hours.value) }, "I've asked the group.");
    }, !setup.dates.size),
  ];
}

function timeGrid() {
  const byKey = new Map(data.slots.map((s) => [s.key, s]));
  const rows = data.days.filter((d) => PARTS.some((p) => byKey.has(`${d}/${p}`)));
  return el("div", { class: "grid" },
    el("span"), PARTS.map((p) => el("span", { class: "head" }, p[0].toUpperCase() + p.slice(1), el("br"), `from ${data.starts[p]}`)),
    rows.map((day) => [
      el("span", { class: "day" }, weekday(day), el("small", {}, shortDate(day))),
      PARTS.map((part) => {
        const s = byKey.get(`${day}/${part}`);
        if (!s) return el("span", { class: "gone", "aria-label": `${slotName({ day, part })} is too soon` }, "–");
        const count = () => s.free.filter((id) => id !== data.me).length + (mine.free.has(s.key) ? 1 : 0);
        const label = () => (count() ? `${count()} free` : "");
        const everyone = Math.max(1, data.people.length);
        return el("button", {
          class: "cell", type: "button", share: count() / everyone, "aria-pressed": String(mine.free.has(s.key)),
          "aria-label": `${slotName(s)}, ${count()} free`,
          on: (e) => {
            mine.free.has(s.key) ? mine.free.delete(s.key) : mine.free.add(s.key);
            e.currentTarget.setAttribute("aria-pressed", String(mine.free.has(s.key)));
            e.currentTarget.setAttribute("aria-label", `${slotName(s)}, ${count()} free`);
            e.currentTarget.textContent = label();
            setChanged(true);
          },
        }, label());
      }),
    ]));
}

function placeForm() {
  const name = el("input", { id: "place", maxlength: 80, required: true, autocomplete: "off" });
  const url = el("input", { id: "url", type: "url", inputmode: "url", placeholder: "https://", autocomplete: "off" });
  return el("form", {
    on: async (e) => {
      e.preventDefault();
      const before = new Set(data.places.map((p) => p.id));
      const typed = [name.value, url.value];
      const worked = await act("addPlace", { name: name.value, url: url.value }, "Added for everyone to see.");
      if (worked) {
        // You probably like a place that you suggest yourself.
        for (const p of data.places) if (!before.has(p.id)) mine.likes.add(p.id);
        if (data.status === "open") setChanged(true);
        draw();
      } else [document.getElementById("place").value, document.getElementById("url").value] = typed;
    },
  },
    el("label", { for: "place" }, "Suggest a place"), name,
    el("label", { for: "url" }, "Map link (optional)"), url,
    el("button", { class: "second", type: "submit" }, "Add place"));
}

const mapButton = (p) => el("a", { class: "link", href: mapUrl(p), on: openLink(mapUrl(p)), "aria-label": `Map for ${p.name}` }, "Map");

function drawOpen() {
  const answered = data.people.some((p) => p.id === data.me);
  const top = Math.max(0, ...data.slots.map((s) => s.free.length));
  const best = top ? data.slots.filter((s) => s.free.length === top).slice(0, 3) : [];
  return [
    el("h1", {}, data.title),
    el("p", { class: "quiet" }, `Answer by ${moment(data.deadline)}.`),
    el("section", {},
      el("h2", {}, "When are you free?"),
      el("p", { class: "quiet" }, "Tap every time that works for you. If nothing works, save without choosing any."),
      timeGrid()),
    el("section", {},
      el("h2", {}, "Where would you like to go?"),
      el("p", { class: "quiet" }, data.places.length ? "Tick every place you'd be happy with." : "No suggestions yet. Add the first one."),
      data.places.map((p) => {
        const others = p.likes.filter((id) => id !== data.me);
        return el("div", { class: "row" },
          el("button", {
            class: "pick", type: "button", "aria-pressed": String(mine.likes.has(p.id)),
            on: (e) => {
              mine.likes.has(p.id) ? mine.likes.delete(p.id) : mine.likes.add(p.id);
              e.currentTarget.setAttribute("aria-pressed", String(mine.likes.has(p.id)));
              setChanged(true);
            },
          }, el("span", { class: "mark", "aria-hidden": "true" }, "✓"),
            el("span", {}, p.name, el("br"), el("span", { class: "quiet" }, others.length ? `Liked by ${names(others)}` : `Suggested by ${p.addedBy === data.me ? "you" : p.addedByName}`))),
          mapButton(p));
      }),
      placeForm()),
    el("section", {},
      el("h2", {}, "So far"),
      el("p", {}, data.people.length ? `Answered: ${names(data.people.map((p) => p.id))}` : "Nobody has answered yet."),
      best.map((s) => el("p", {}, el("strong", {}, slotName(s)), el("br"), el("span", { class: "quiet" }, `Free: ${names(s.free)}`))),
      data.isCreator && el("div", { class: "actions" },
        el("button", {
          class: "link", type: "button",
          on: () => confirmFirst("Close the answers and decide now?", () => act("decide", {}, "Answers are closed.")),
        }, "Decide now"),
        cancelButton())),
    bar(answered ? "Save changes" : "Save my answer", () =>
      act("answer", { free: [...mine.free], likes: [...mine.likes] }, "Saved. You can change it until the deadline.")),
  ];
}

const cancelButton = () => el("button", {
  class: "link danger", type: "button",
  on: () => confirmFirst("Cancel this hangout for everyone?", () => act("cancel")),
}, "Cancel hangout");

function drawTie() {
  const isTime = data.tie.kind === "time";
  const label = (c) => (isTime ? slotName(data.slots.find((s) => s.key === c)) : data.places.find((p) => String(p.id) === c).name);
  const detail = (c) => names(isTime ? data.slots.find((s) => s.key === c).free : data.places.find((p) => String(p.id) === c).likes);
  let choice = null;
  const heading = isTime ? "These times suit the same number of people" : "These places are equally popular";
  const list = el("div", { role: data.isCreator ? "radiogroup" : "list", "aria-label": heading }, data.tie.choices.map((c) => {
    const text = el("span", {}, label(c), el("br"), el("span", { class: "quiet" }, detail(c)));
    if (!data.isCreator) return el("div", { class: "row", role: "listitem" }, text);
    return el("div", { class: "row" }, el("button", {
      class: "pick", type: "button", role: "radio", "aria-checked": "false",
      on: (e) => {
        choice = c;
        list.querySelectorAll("[role=radio]").forEach((b) => b.setAttribute("aria-checked", String(b === e.currentTarget)));
        document.querySelector(".bar button").disabled = false;
      },
    }, el("span", { class: "mark", "aria-hidden": "true" }, "✓"), text));
  }));
  return [
    el("h1", {}, data.title),
    el("p", { class: "quiet" }, `${data.isCreator ? "Choose one" : `${data.creatorName} is choosing`}. After ${moment(data.tiebreakUntil)} the ${isTime ? "earliest time" : "first suggestion"} wins.`),
    !isTime && el("p", {}, `The time is ${slotName(data.final)}.`),
    el("section", {}, el("h2", {}, heading), list),
    data.isCreator && el("div", { class: "actions" }, cancelButton()),
    data.isCreator && bar("Choose this one", () => act("breakTie", { choice }, "Chosen."), true),
  ];
}

function drawShort() {
  const hours = deadlineSelect("hours");
  return [
    el("h1", {}, data.title),
    el("p", {}, `No time worked for at least ${data.minPeople} people.`),
    data.isCreator
      ? el("section", {},
        el("label", { for: "hours" }, "Give everyone more time to answer"), hours,
        el("button", { class: "second", type: "button", on: () => act("extend", { hours: Number(hours.value) }, "I've asked the group again.") }, "Ask again"),
        el("div", { class: "actions" }, cancelButton()))
      : el("p", { class: "quiet" }, `${data.creatorName} can give everyone more time or cancel.`),
  ];
}

function calendarUrl(place) {
  const stamp = (at) => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const end = new Date(data.final.meetAt).getTime() + 3 * 3600_000;
  const q = new URLSearchParams({ action: "TEMPLATE", text: data.title, dates: `${stamp(data.final.meetAt)}/${stamp(end)}` });
  if (place) q.set("location", place.name);
  return `https://calendar.google.com/calendar/render?${q}`;
}

function drawFinal() {
  const place = data.places.find((p) => p.id === data.final.placeId);
  const me = data.people.find((p) => p.id === data.me);
  const coming = data.people.filter((p) => p.coming).map((p) => p.id);
  const past = new Date(data.final.meetAt) <= new Date();
  const time = el("input", { id: "time", type: "time", value: clock(data.final.meetAt) });
  const where = el("select", { id: "where" }, el("option", { value: "" }, "No place yet"),
    data.places.map((p) => el("option", { value: p.id, selected: p.id === data.final.placeId }, p.name)));
  return [
    el("h1", {}, data.title),
    el("section", {},
      el("p", { class: "when" }, moment(data.final.meetAt)),
      el("div", { class: "row" }, el("span", { class: "grow" }, place ? place.name : "No place yet"), place && mapButton(place)),
      el("p", {}, coming.length ? `Coming: ${names(coming)}` : "Nobody has said they are coming."),
      !past && el("a", { class: "link", href: calendarUrl(place), on: openLink(calendarUrl(place)) }, "Add to Google Calendar")),
    !place && !past && el("section", {}, placeForm()),
    data.isCreator && !past && el("section", {},
      el("h2", {}, "Change the plan"),
      el("div", { class: "two" },
        el("div", {}, el("label", { for: "time" }, "Meeting time"), time),
        el("div", {}, el("label", { for: "where" }, "Place"), where)),
      el("button", { class: "second", type: "button", on: () => act("adjust", { time: time.value, placeId: where.value || null }, "The plan is up to date.") }, "Save and tell the group"),
      el("div", { class: "actions" }, cancelButton())),
    !past && bar(me?.coming ? "I can't come any more" : "I'm coming", () => act("rsvp", { coming: !me?.coming }, me?.coming ? "Marked as not coming." : "See you there!")),
  ];
}

function draw() {
  const screens = { draft: drawSetup, open: drawOpen, tiebreak: drawTie, short: drawShort, final: drawFinal };
  const y = window.scrollY;
  const screen = screens[data.status]?.() ?? [el("h1", {}, data.title), el("p", {}, "This hangout was cancelled.")];
  app.replaceChildren(...screen.filter(Boolean));
  window.scrollTo(0, y);
}

// ---------- Start ----------

async function start() {
  const scheme = () => (document.documentElement.dataset.scheme = tg?.colorScheme ?? "light");
  scheme();
  tg?.onEvent?.("themeChanged", scheme);
  tg?.ready?.();
  tg?.expand?.();
  if (!tg?.initData || !code) {
    app.replaceChildren(el("h1", {}, "Open this from Telegram"), el("p", {}, "Send /hangout in your group, then tap the button under the bot's message."));
    return;
  }
  try {
    data = await call("view");
    takeMine();
    draw();
  } catch (e) {
    app.replaceChildren(
      el("h1", {}, "This didn't load"), el("p", {}, e instanceof TypeError ? "Check your connection." : e.message),
      el("button", { class: "second", type: "button", on: start }, "Try again"));
  }
}
start();
setInterval(refresh, 20_000);
document.addEventListener("visibilitychange", refresh);
