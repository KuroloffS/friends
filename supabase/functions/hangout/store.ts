import type { FreeSlot, Part, Place } from "./rules.ts";

// The postgres.js client. Typed loosely so that Deno and Node can each bring their own copy.
export type Sql = any;

export type Hangout = {
  id: number; code: string; chatId: number; threadId: number | null; cardMessageId: number | null;
  creatorId: number; creatorName: string; title: string; timezone: string;
  status: "draft" | "open" | "tiebreak" | "short" | "final" | "cancelled";
  dates: string[]; minPeople: number; openedAt: Date | null; deadline: Date | null; tiebreakUntil: Date | null;
  finalDate: string | null; finalPart: Part | null; finalPlaceId: number | null; meetAt: Date | null;
  reminded: boolean; dayReminded: boolean;
  people: { id: number; name: string; coming: boolean | null }[];
  free: FreeSlot[];
  places: Place[];
};

const num = (v: unknown) => (v === null ? null : Number(v));

/** Load a hangout. With lock, other changes to it wait until this transaction ends. */
export async function load(sql: Sql, by: { code: string } | { id: number }, lock = false): Promise<Hangout | null> {
  const [r] = await sql`
    select *, dates::text[] as days, final_date::text as final_day from hangout.hangouts
    where ${"code" in by ? sql`code = ${by.code}` : sql`id = ${by.id}`}
    ${lock ? sql`for update` : sql``}`;
  if (!r) return null;
  const people = await sql`select * from hangout.people where hangout_id = ${r.id} order by answered_at, user_id`;
  const free = await sql`select user_id, day::text as day, part from hangout.free_slots where hangout_id = ${r.id}`;
  const places = await sql`
    select p.*, coalesce(array_agg(l.user_id::text) filter (where l.user_id is not null), '{}') as likes
    from hangout.places p left join hangout.likes l on l.place_id = p.id
    where p.hangout_id = ${r.id} group by p.id order by p.id`;
  return {
    id: Number(r.id), code: r.code, chatId: Number(r.chat_id), threadId: num(r.thread_id), cardMessageId: num(r.card_message_id),
    creatorId: Number(r.creator_id), creatorName: r.creator_name, title: r.title, timezone: r.timezone, status: r.status,
    dates: r.days, minPeople: r.min_people, openedAt: r.opened_at, deadline: r.deadline, tiebreakUntil: r.tiebreak_until,
    finalDate: r.final_day, finalPart: r.final_part, finalPlaceId: num(r.final_place_id), meetAt: r.meet_at,
    reminded: r.reminded, dayReminded: r.day_reminded,
    people: people.map((p: any) => ({ id: Number(p.user_id), name: p.name, coming: p.coming })),
    free: free.map((f: any) => ({ userId: Number(f.user_id), day: f.day, part: f.part })),
    places: places.map((p: any) => ({
      id: Number(p.id), name: p.name, url: p.url, addedBy: Number(p.added_by), addedByName: p.added_by_name, likes: p.likes.map(Number),
    })),
  };
}
