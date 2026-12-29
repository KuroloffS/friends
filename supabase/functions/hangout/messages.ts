// Every word the bot says in the group.
import { bestSlots, slotsAfter, type Slot } from "./rules.ts";
import type { Hangout } from "./store.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const mention = (id: number, name: string) => `<a href="tg://user?id=${id}">${esc(name)}</a>`;

export function dayName(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
    .format(new Date(`${day}T00:00:00Z`));
}
export const slotName = (s: Slot) => `${dayName(s.day)}, ${s.part}`;
function moment(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone,
  }).format(at);
}
const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);

export function mapLink(p: { name: string; url: string | null }): string {
  return p.url ?? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.name)}`;
}

function planLines(h: Hangout): string[] {
  const place = h.places.find((p) => p.id === h.finalPlaceId);
  const coming = h.people.filter((p) => p.coming).map((p) => esc(p.name));
  return [
    `🗓 ${moment(h.meetAt!, h.timezone)}`,
    place ? `📍 <a href="${esc(mapLink(place))}">${esc(place.name)}</a>` : `📍 No place yet. Suggest one, and ${esc(h.creatorName)} will choose.`,
    coming.length ? `👥 Coming: ${coming.join(", ")}` : "👥 Nobody has said they are coming",
  ];
}

export function card(h: Hangout): { text: string; button: string | null } {
  const title = `<b>${esc(h.title)}</b>`;
  switch (h.status) {
    case "draft":
      return { text: `${title}\n${mention(h.creatorId, h.creatorName)}, choose the possible days and I'll ask everyone.`, button: "Choose days" };
    case "open": {
      const best = bestSlots(slotsAfter(h.dates, h.deadline!, h.timezone), h.free);
      const lines = [title, "When are you free, and where would you like to go?", "", `⏳ Answer by ${moment(h.deadline!, h.timezone)}`];
      if (h.people.length) lines.push(`✅ Answered: ${h.people.map((p) => esc(p.name)).join(", ")}`);
      if (best.count) lines.push(`⭐ Best so far: ${slotName(best.slots[0])} (${people(best.count)} free)`);
      return { text: lines.join("\n"), button: "Answer" };
    }
    case "tiebreak":
      return {
        text: `${title}\n${h.finalDate ? `The time is ${slotName({ day: h.finalDate, part: h.finalPart! })}, but the places are tied.` : "It's a tie."} ${mention(h.creatorId, h.creatorName)}, please choose by ${moment(h.tiebreakUntil!, h.timezone)}. After that I'll take the earliest option.`,
        button: "Break the tie",
      };
    case "short":
      return {
        text: `${title}\nNo time worked for at least ${h.minPeople} people. ${mention(h.creatorId, h.creatorName)}, you can give everyone more time or cancel.`,
        button: "Open",
      };
    case "final":
      return { text: [`🎉 ${title} is on!`, ...planLines(h)].join("\n"), button: "Details" };
    case "cancelled":
      return { text: `${title} was cancelled.`, button: null };
  }
}

export function reminder(h: Hangout, missing: { id: number; name: string }[]): string {
  const who = missing.length ? `Still waiting for ${missing.map((m) => mention(m.id, m.name)).join(", ")}.` : "If you haven't answered yet, now is the time.";
  return `⏳ <b>${esc(h.title)}</b>: answers close ${moment(h.deadline!, h.timezone)}.\n${who}`;
}

export function dayOf(h: Hangout): string {
  return [`👋 <b>${esc(h.title)}</b> is coming up!`, ...planLines(h)].join("\n");
}

export const WELCOME = "Hi! I help you agree on when and where to meet. Send /hangout to start, or /hangout with a name, such as <code>/hangout Friday dinner</code>.";
export const PRIVATE = "Add me to the group where you and your friends chat, then send /hangout there.";
export const ANONYMOUS = "I can't tell who you are while you post anonymously. Turn that off, then send /hangout again.";
