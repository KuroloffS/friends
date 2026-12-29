// Every word the bot says in the group.
import { bestSlots, local, slotDay, slotPart, slotsAfter } from './rules.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mention = (p) => `<a href="tg://user?id=${p.id}">${esc(p.name)}</a>`;
const dateText = (d) => `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
const moment = (at) => `${dateText(local(at))} at ${local(at).toISOString().slice(11, 16)}`;
const slotText = (s) => `${dateText(new Date(`${slotDay(s)}T00:00:00Z`))}, ${slotPart(s)}`;
const mapLink = (p) => p.url ?? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.name)}`;

function planLines(h) {
  const place = h.places.find((p) => p.id === h.placeId);
  const coming = h.people.filter((p) => p.coming).map((p) => esc(p.name));
  return [
    `🗓 ${moment(h.meetAt)}`,
    place ? `📍 <a href="${esc(mapLink(place))}">${esc(place.name)}</a>` : `📍 No place yet. Suggest one, and ${esc(h.creator.name)} will choose.`,
    coming.length ? `👥 Coming: ${coming.join(', ')}` : '👥 Nobody has said they are coming',
  ];
}

/** The hangout's main message and the label of its button. */
export function card(h) {
  const title = `<b>${esc(h.title)}</b>`;
  switch (h.status) {
    case 'draft':
      return { text: `${title}\n${mention(h.creator)}, choose the possible days and I'll ask everyone.`, button: 'Choose days' };
    case 'open': {
      const best = bestSlots(h, slotsAfter(h.days, h.deadline));
      const lines = [title, 'When are you free, and where would you like to go?', '', `⏳ Answer by ${moment(h.deadline)}`];
      if (h.people.length) lines.push(`✅ Answered: ${h.people.map((p) => esc(p.name)).join(', ')}`);
      if (best.count) lines.push(`⭐ Best so far: ${slotText(best.slots[0])} (${best.count === 1 ? '1 person' : `${best.count} people`} free)`);
      return { text: lines.join('\n'), button: 'Answer' };
    }
    case 'tiebreak': {
      const what = h.slot ? `The time is ${slotText(h.slot)}, but the places are tied.` : "It's a tie.";
      return {
        text: `${title}\n${what} ${mention(h.creator)}, please choose by ${moment(h.tiebreakUntil)}. After that I'll take the earliest option.`,
        button: 'Break the tie',
      };
    }
    case 'short':
      return {
        text: `${title}\nNo time worked for at least ${h.minPeople} people. ${mention(h.creator)}, you can give everyone more time or cancel.`,
        button: 'Open',
      };
    case 'final':
      return { text: [`🎉 ${title} is on!`, ...planLines(h)].join('\n'), button: 'Details' };
    default:
      return { text: `${title} was cancelled.`, button: null };
  }
}

export function reminder(h, missing) {
  const who = missing.length ? `Still waiting for ${missing.map(mention).join(', ')}.` : "If you haven't answered yet, now is the time.";
  return { text: `⏳ <b>${esc(h.title)}</b>: answers close on ${moment(h.deadline)}.\n${who}`, button: 'Answer' };
}

export const dayOf = (h) => ({ text: [`👋 <b>${esc(h.title)}</b> is coming up!`, ...planLines(h)].join('\n'), button: 'Details' });

export const WELCOME = 'Hi! I help you agree on when and where to meet. Send /hangout to start, or add a name, such as <code>/hangout Friday dinner</code>.';
export const PRIVATE = 'Add me to the group where you and your friends chat, then send /hangout there.';
export const ANONYMOUS = "I can't tell who you are while you post anonymously. Turn that off, then send /hangout again.";
