// The planning rules, with no database or Telegram in them. All times are unix milliseconds.
export const HOUR = 3600_000;
export const DAY = 24 * HOUR;
export const PARTS = ['morning', 'afternoon', 'evening'];
export const START = { morning: '10:00', afternoon: '14:00', evening: '19:00' };

// Uzbekistan is UTC+5 all year. A place that changes its clocks would need more than this.
export const TIMEZONE = 'Asia/Tashkent';
const OFFSET = 5 * HOUR;

export const instant = (day, time) => Date.parse(`${day}T${time}:00Z`) - OFFSET;
/** A Date whose UTC fields read as the local time. */
export const local = (at) => new Date(at + OFFSET);
export const localDay = (at) => local(at).toISOString().slice(0, 10);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export const slotDay = (slot) => slot.split('/')[0];
export const slotPart = (slot) => slot.split('/')[1];
export const slotStart = (slot) => instant(slotDay(slot), START[slotPart(slot)]);

/** The slots, such as "2027-01-09/evening", that begin after a moment. */
export function slotsAfter(days, after) {
  return [...days].sort().flatMap((day) => PARTS.map((part) => `${day}/${part}`)).filter((s) => slotStart(s) > after);
}

export const freeAt = (h, slot) => h.people.filter((p) => p.free.includes(slot));

/** The slots most people are free at, in date order. More than one means a tie. */
export function bestSlots(h, slots) {
  const count = Math.max(0, ...slots.map((s) => freeAt(h, s).length));
  return { count, slots: slots.filter((s) => freeAt(h, s).length === count) };
}

/** The places liked most by the people free at a slot. More than one means a tie. */
export function bestPlaces(h, slot) {
  const score = (place) => freeAt(h, slot).filter((p) => p.likes.includes(place.id)).length;
  const top = Math.max(0, ...h.places.map(score));
  return h.places.filter((p) => score(p) === top);
}
