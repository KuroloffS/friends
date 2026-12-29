// The planning rules, with no database or Telegram in them.
export type Part = "morning" | "afternoon" | "evening";
export const PARTS: Part[] = ["morning", "afternoon", "evening"];
export const START: Record<Part, string> = { morning: "10:00", afternoon: "14:00", evening: "19:00" };

export type Slot = { day: string; part: Part };
export type FreeSlot = Slot & { userId: number };
export type Place = { id: number; name: string; url: string | null; addedBy: number; addedByName: string; likes: number[] };

export const HOUR = 3600_000;

/** Turn a local date and time in a time zone into the exact instant. */
export function zoned(day: string, time: string, timeZone: string): Date {
  const wall = Date.parse(`${day}T${time}:00Z`);
  const offset = (at: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      }).formatToParts(at).map((x) => [x.type, x.value]),
    );
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`) - at;
  };
  const guess = wall - offset(wall);
  return new Date(wall - offset(guess));
}

export function localDay(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 24 * HOUR).toISOString().slice(0, 10);
}

/** Slots people can still choose: those that begin after the given moment. */
export function slotsAfter(dates: string[], after: Date, timeZone: string): Slot[] {
  return [...dates].sort().flatMap((day) =>
    PARTS.filter((part) => zoned(day, START[part], timeZone) > after).map((part) => ({ day, part })));
}

/** The times most people are free, in date order. More than one means a tie. */
export function bestSlots(slots: Slot[], free: FreeSlot[]): { count: number; slots: Slot[] } {
  const scored = slots.map((s) => ({ s, n: free.filter((f) => f.day === s.day && f.part === s.part).length }));
  const count = Math.max(0, ...scored.map((x) => x.n));
  return { count, slots: scored.filter((x) => x.n === count).map((x) => x.s) };
}

/** The places liked most by the people who can come. More than one means a tie. */
export function bestPlaces(places: Place[], coming: number[]): Place[] {
  const score = (p: Place) => p.likes.filter((u) => coming.includes(u)).length;
  const top = Math.max(0, ...places.map(score));
  return places.filter((p) => score(p) === top);
}
