-- Everything lives in its own schema, which the public data API does not expose.
create schema if not exists hangout;
revoke all on schema hangout from public;

-- One row. The two secrets prove that calls come from Telegram and from our timer.
create table hangout.settings (
  only_row boolean primary key default true check (only_row),
  bot_username text,
  webhook_secret text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  cron_secret text not null default encode(extensions.gen_random_bytes(32), 'hex')
);
insert into hangout.settings default values;

create table hangout.hangouts (
  id bigint generated always as identity primary key,
  code text not null unique,
  chat_id bigint not null,
  thread_id bigint,
  source_message_id bigint not null,
  card_message_id bigint,
  card_dirty boolean not null default false,
  creator_id bigint not null,
  creator_name text not null,
  title text not null,
  timezone text not null,
  status text not null default 'draft'
    check (status in ('draft', 'open', 'tiebreak', 'short', 'final', 'cancelled')),
  dates date[] not null default '{}',
  min_people int not null default 2 check (min_people between 2 and 50),
  opened_at timestamptz,
  deadline timestamptz,
  tiebreak_until timestamptz,
  final_date date,
  final_part text check (final_part in ('morning', 'afternoon', 'evening')),
  final_place_id bigint,
  meet_at timestamptz,
  reminded boolean not null default false,
  day_reminded boolean not null default false,
  created_at timestamptz not null default now(),
  unique (chat_id, source_message_id)
);
create index on hangout.hangouts (status);

create table hangout.people (
  hangout_id bigint not null references hangout.hangouts on delete cascade,
  user_id bigint not null,
  name text not null,
  coming boolean,
  answered_at timestamptz not null default now(),
  primary key (hangout_id, user_id)
);

create table hangout.free_slots (
  hangout_id bigint not null,
  user_id bigint not null,
  day date not null,
  part text not null check (part in ('morning', 'afternoon', 'evening')),
  primary key (hangout_id, user_id, day, part),
  foreign key (hangout_id, user_id) references hangout.people on delete cascade
);

create table hangout.places (
  id bigint generated always as identity primary key,
  hangout_id bigint not null references hangout.hangouts on delete cascade,
  name text not null,
  url text,
  added_by bigint not null,
  added_by_name text not null
);
create index on hangout.places (hangout_id);
alter table hangout.hangouts add foreign key (final_place_id) references hangout.places on delete set null;

create table hangout.likes (
  place_id bigint not null references hangout.places on delete cascade,
  user_id bigint not null,
  primary key (place_id, user_id)
);

-- Messages are queued with the change that caused them, so a failed send is retried.
create table hangout.outbox (
  id bigint generated always as identity primary key,
  hangout_id bigint not null references hangout.hangouts on delete cascade,
  kind text not null check (kind in ('card', 'remind', 'dayof')),
  attempts int not null default 0,
  next_try timestamptz not null default now()
);

alter table hangout.settings enable row level security;
alter table hangout.hangouts enable row level security;
alter table hangout.people enable row level security;
alter table hangout.free_slots enable row level security;
alter table hangout.places enable row level security;
alter table hangout.likes enable row level security;
alter table hangout.outbox enable row level security;
