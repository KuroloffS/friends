// What people and the timer can do to a hangout. Every function changes the document it is
// given and nothing else, so a change can safely be run again if someone else saved first.
import {
  addDays, bestPlaces, bestSlots, freeAt, HOUR, instant, localDay, slotDay, slotsAfter, slotStart, START, TIMEZONE,
} from './rules.js';

const TIEBREAK_WAIT = 3 * HOUR;
const DAY_REMINDER = 3 * HOUR;
const MAX_DAYS_AHEAD = 30;

/** A problem the person can fix. Its message is shown on the page. */
export class Problem extends Error {}
function must(ok, message) {
  if (!ok) throw new Problem(message);
}

export const cleanText = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function newHangout({ threadId, creator, title, now }) {
  return {
    status: 'draft', title: cleanText(title, 60) || 'Hangout', creator, threadId, createdAt: now,
    days: [], minPeople: 2, openedAt: null, deadline: null, reminded: false, tiebreakUntil: null,
    slot: null, placeId: null, meetAt: null, dayReminded: false,
    people: [], // { id, name, free: [slot], likes: [placeId], coming }
    places: [], // { id, name, url, by: { id, name } }
    nextPlaceId: 1,
    // Messages waiting to be sent, saved together with the change that caused them.
    outbox: ['card'], cardId: null, cardStale: false, attempts: 0, retryAt: 0, leaseUntil: 0,
  };
}

const post = (h, kind) => { h.outbox.push(kind); };

function person(h, me) {
  let p = h.people.find((x) => x.id === me.id);
  if (!p) h.people.push(p = { id: me.id, name: me.name, free: [], likes: [], coming: null });
  p.name = me.name;
  return p;
}

// ---------- Settling the plan ----------

/** Move a closed hangout as far towards a final plan as the rules allow. */
function settle(h, now, takeEarliest) {
  if (!h.slot) {
    const best = bestSlots(h, slotsAfter(h.days, now));
    if (best.count < h.minPeople) {
      h.status = 'short';
      h.tiebreakUntil = null;
      return post(h, 'card');
    }
    if (best.slots.length > 1 && !takeEarliest) return askForTiebreak(h, now, best.slots[0]);
    h.slot = best.slots[0];
  }
  if (!h.placeId && h.places.length) {
    const top = bestPlaces(h, h.slot);
    if (top.length > 1 && !takeEarliest) return askForTiebreak(h, now, h.slot);
    h.placeId = top[0].id;
  }
  const coming = freeAt(h, h.slot);
  for (const p of h.people) p.coming = coming.includes(p);
  h.status = 'final';
  h.tiebreakUntil = null;
  setMeeting(h, now, slotStart(h.slot));
  post(h, 'card');
}

function askForTiebreak(h, now, earliest) {
  if (h.status === 'tiebreak') {
    h.cardStale = true;
    return;
  }
  h.status = 'tiebreak';
  // Leave the group some notice, even when the tied time is close.
  h.tiebreakUntil = now + Math.min(TIEBREAK_WAIT, Math.max(0, (slotStart(earliest) - now) / 2));
  post(h, 'card');
}

function setMeeting(h, now, at) {
  h.meetAt = at;
  // A plan made shortly before the meeting doesn't need a reminder as well.
  h.dayReminded = at - now < DAY_REMINDER + HOUR;
}

// ---------- The timer ----------

const reminderAt = (h) => h.deadline - Math.min((h.deadline - h.openedAt) / 4, 6 * HOUR);

/** When the timer should next look at this hangout, or null for never. */
export function nextDue(h) {
  if (h.outbox.length || (h.cardStale && h.cardId)) return Math.max(h.retryAt, h.leaseUntil);
  if (h.status === 'open') return h.reminded ? h.deadline : reminderAt(h);
  if (h.status === 'tiebreak') return h.tiebreakUntil;
  if (h.status === 'final' && !h.dayReminded) return h.meetAt - DAY_REMINDER;
  return null;
}

export function tick(h, now) {
  if (h.status === 'open' && h.deadline <= now) settle(h, now, false);
  else if (h.status === 'open' && !h.reminded && reminderAt(h) <= now) {
    h.reminded = true;
    post(h, 'remind');
  } else if (h.status === 'tiebreak' && h.tiebreakUntil <= now) settle(h, now, true);
  else if (h.status === 'final' && !h.dayReminded && h.meetAt - DAY_REMINDER <= now) {
    h.dayReminded = true;
    if (h.meetAt > now) post(h, 'dayof');
  }
}

// ---------- What people do on the page ----------

function readDeadline(hours, days, now) {
  must(typeof hours === 'number' && hours >= 1 && hours <= 7 * 24, 'Choose a deadline between 1 hour and 7 days.');
  const deadline = now + hours * HOUR;
  must(slotsAfter(days, deadline).length, 'The deadline is after all the days you chose. Choose a shorter deadline or later days.');
  return deadline;
}

const onlyCreator = (h, me, what) => must(me.id === h.creator.id, `Only ${h.creator.name} can ${what}.`);
const isOpen = (h, now) => h.status === 'open' && h.deadline > now;

export const actions = {
  setup(h, me, input, now) {
    onlyCreator(h, me, 'set this up');
    must(h.status === 'draft', 'This hangout has already started.');
    must(Array.isArray(input.days), 'Choose at least one day.');
    const today = localDay(now);
    const days = [...new Set(input.days.map(String))].sort();
    must(days.length >= 1 && days.length <= 14, 'Choose between 1 and 14 days.');
    must(days.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && d >= today && d <= addDays(today, MAX_DAYS_AHEAD)),
      `Choose days within the next ${MAX_DAYS_AHEAD} days.`);
    must(Number.isInteger(input.minPeople) && input.minPeople >= 2 && input.minPeople <= 50, 'Choose between 2 and 50 people.');
    h.deadline = readDeadline(input.hours, days, now);
    h.openedAt = now;
    h.days = days;
    h.minPeople = input.minPeople;
    h.title = cleanText(input.title, 60) || h.title;
    h.status = 'open';
    post(h, 'card');
  },

  answer(h, me, input, now) {
    must(isOpen(h, now), 'Answers are closed.');
    must(Array.isArray(input.free) && Array.isArray(input.likes), 'Something went wrong. Reopen the page.');
    const p = person(h, me);
    p.free = slotsAfter(h.days, h.deadline).filter((s) => input.free.includes(s));
    p.likes = h.places.map((x) => x.id).filter((id) => input.likes.includes(id));
    h.cardStale = true;
  },

  addPlace(h, me, input, now) {
    must(isOpen(h, now) || (h.status === 'final' && !h.placeId), 'Places are already decided.');
    const name = cleanText(input.name, 80);
    must(name, 'Give the place a name.');
    must(h.places.length < 15, 'There are already 15 places to choose from.');
    must(!h.places.some((p) => p.name.toLowerCase() === name.toLowerCase()), 'That place is already on the list.');
    const url = String(input.url ?? '').trim();
    must(!url || (/^https:\/\/[^\s"'<>\\]+$/i.test(url) && url.length <= 500), 'The map link should start with https://');
    const place = { id: h.nextPlaceId++, name, url: url || null, by: me };
    h.places.push(place);
    h.people.find((p) => p.id === me.id)?.likes.push(place.id);
  },

  decide(h, me, input, now) {
    onlyCreator(h, me, 'close the answers');
    must(h.status === 'open', 'Answers are already closed.');
    settle(h, now, false);
  },

  breakTie(h, me, input, now) {
    onlyCreator(h, me, 'break the tie');
    must(h.status === 'tiebreak', 'The tie is already settled.');
    const choices = tie(h, now).choices;
    must(choices.includes(input.choice), 'Choose one of the tied options.');
    if (h.slot) h.placeId = input.choice;
    else h.slot = input.choice;
    settle(h, now, false);
  },

  extend(h, me, input, now) {
    onlyCreator(h, me, 'give more time');
    must(h.status === 'short', "This hangout doesn't need more time.");
    h.deadline = readDeadline(input.hours, h.days, now);
    h.openedAt = now;
    h.reminded = false;
    h.status = 'open';
    post(h, 'card');
  },

  adjust(h, me, input, now) {
    onlyCreator(h, me, 'change the plan');
    must(h.status === 'final', 'There is no final plan to change yet.');
    must(/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time), 'Choose a time.');
    const at = instant(slotDay(h.slot), input.time);
    must(at > now, 'That time has already passed.');
    const placeId = input.placeId ?? null;
    must(placeId === null || h.places.some((p) => p.id === placeId), 'Choose a place from the list.');
    if (at === h.meetAt && placeId === h.placeId) return;
    h.placeId = placeId;
    setMeeting(h, now, at);
    post(h, 'card');
  },

  rsvp(h, me, input, now) {
    must(h.status === 'final' && h.meetAt > now, 'This hangout has already started.');
    person(h, me).coming = input.coming === true;
    h.cardStale = true;
  },

  cancel(h, me, input, now) {
    onlyCreator(h, me, 'cancel');
    must(h.status !== 'cancelled', 'This hangout is already cancelled.');
    must(h.status !== 'final' || h.meetAt > now, 'This hangout has already started.');
    h.status = 'cancelled';
    post(h, 'card');
  },
};

function tie(h, now) {
  if (h.slot) return { kind: 'place', choices: bestPlaces(h, h.slot).map((p) => p.id) };
  return { kind: 'time', choices: bestSlots(h, slotsAfter(h.days, now)).slots };
}

/** What the page needs to draw itself. */
export function view(h, me, now) {
  const today = localDay(now);
  return {
    title: h.title, status: h.status, timezone: TIMEZONE, me: me.id, isCreator: me.id === h.creator.id, creatorName: h.creator.name,
    minPeople: h.minPeople, deadline: h.deadline, tiebreakUntil: h.tiebreakUntil, starts: START,
    days: h.status === 'draft' ? Array.from({ length: 14 }, (_, i) => addDays(today, i)) : h.days,
    slots: slotsAfter(h.days, h.status === 'open' ? h.deadline : now).map((key) => ({ key, free: freeAt(h, key).map((p) => p.id) })),
    people: h.people.map(({ id, name, coming }) => ({ id, name, coming })),
    places: h.places.map((p) => ({
      id: p.id, name: p.name, url: p.url, by: p.by, likes: h.people.filter((x) => x.likes.includes(p.id)).map((x) => x.id),
    })),
    tie: h.status === 'tiebreak' ? tie(h, now) : null,
    slot: h.slot, meetAt: h.meetAt, placeId: h.placeId,
  };
}
