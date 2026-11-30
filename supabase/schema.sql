-- =====================================================================
--  Art Swipe — database schema
--  Paste this whole file into Supabase → SQL Editor → "Run".
--  Then run seed.sql to load artists + artworks.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. CONTENT TABLES (public, read-only for the app)
-- ---------------------------------------------------------------------

create table if not exists artists (
  id            serial primary key,
  name          text not null,
  birth_year    int,
  death_year    int,
  nationality   text,
  movement      text,
  bio           text
);

create table if not exists artworks (
  id            serial primary key,
  artist_id     int  not null references artists(id),
  title         text not null,
  year          text,                 -- text, because "c. 1503–1519" is a valid year
  medium        text,
  dimensions    text,
  location      text,                 -- museum / collection
  description   text,
  image_url     text not null,
  source_url    text,                 -- where the image comes from (attribution)
  license       text default 'Public domain'
);

-- ---------------------------------------------------------------------
-- 2. RESEARCH TABLES (the app can only INSERT, never read back)
-- ---------------------------------------------------------------------

-- One row per person who joins. No names, no emails.
create table if not exists participants (
  id                uuid primary key,          -- generated in the browser
  created_at        timestamptz not null default now(),
  consent           boolean not null check (consent = true),

  -- what the user tells us (explicit data)
  gender            text not null check (gender in ('female','male','non_binary','prefer_not_say')),
  birth_year        int  not null check (birth_year between 1920 and 2015),
  country           text,
  art_interest      int  not null check (art_interest between 1 and 5),
  museum_visits     text not null check (museum_visits in ('never','yearly','few_per_year','monthly','weekly')),
  art_education     text not null check (art_education in ('none','some_courses','degree','professional')),

  -- what the browser tells us (implicit data)
  device_type       text check (device_type in ('mobile','tablet','desktop')),
  screen_w          int,
  screen_h          int,
  language          text,
  timezone          text,
  user_agent        text
);

-- One row per card that was swiped (the main decision).
create table if not exists swipes (
  id                bigserial primary key,
  created_at        timestamptz not null default now(),
  participant_id    uuid not null references participants(id),
  session_id        uuid not null,               -- new for every page load
  artwork_id        int  not null references artworks(id),

  direction         text not null check (direction in ('like','dislike')),
  position          int  not null,               -- 1 = first card shown (deck is shuffled)
  input_method      text not null check (input_method in ('drag','button','keyboard')),

  -- hidden behaviour
  decision_ms       int  not null,               -- image visible → swipe (tab-hidden time excluded)
  opened_details    boolean not null default false,
  details_ms        int  not null default 0,     -- total time spent inside the detail view
  panels_viewed     int  not null default 0,     -- distinct inner panels seen (0–3)
  drag_reversals    int  not null default 0      -- how many times the drag changed direction (hesitation)
);

-- One row per inner-panel visit inside the detail view
-- (panel = 'artwork' | 'about' | 'artist').
create table if not exists detail_events (
  id                bigserial primary key,
  created_at        timestamptz not null default now(),
  participant_id    uuid not null references participants(id),
  session_id        uuid not null,
  artwork_id        int  not null references artworks(id),

  panel             text not null check (panel in ('artwork','about','artist')),
  panel_order       int  not null,               -- 1st, 2nd, 3rd... panel visited in this opening
  dwell_ms          int  not null,               -- how long they stayed on that panel
  exit_via          text not null check (exit_via in ('swipe','tap','close'))
);

create index if not exists swipes_artwork_idx  on swipes(artwork_id);
create index if not exists swipes_part_idx     on swipes(participant_id);
create index if not exists details_artwork_idx on detail_events(artwork_id);

-- ---------------------------------------------------------------------
-- 3. ROW LEVEL SECURITY
--    The "anon" key lives in the browser, so ANYONE can use it.
--    RLS decides what that key is allowed to do.
-- ---------------------------------------------------------------------

alter table artists        enable row level security;
alter table artworks       enable row level security;
alter table participants   enable row level security;
alter table swipes         enable row level security;
alter table detail_events  enable row level security;

-- GRANT decides whether a role may touch a table at all;
-- RLS policies (below) decide WHICH ROWS it may touch.
grant select on artists, artworks to anon;
grant insert on participants, swipes, detail_events to anon;
grant usage  on sequence swipes_id_seq, detail_events_id_seq to anon;

-- Anyone may READ the art catalogue.
drop policy if exists "public read artists"  on artists;
drop policy if exists "public read artworks" on artworks;
create policy "public read artists"  on artists  for select to anon using (true);
create policy "public read artworks" on artworks for select to anon using (true);

-- Anyone may WRITE research rows — but nobody can READ them back
-- with the anon key (there is no SELECT policy). Only you, in the
-- dashboard / with the service_role key, can see the data.
drop policy if exists "anon insert participants"  on participants;
drop policy if exists "anon insert swipes"        on swipes;
drop policy if exists "anon insert detail_events" on detail_events;
create policy "anon insert participants"  on participants  for insert to anon with check (true);
create policy "anon insert swipes"        on swipes        for insert to anon with check (true);
create policy "anon insert detail_events" on detail_events for insert to anon with check (true);
