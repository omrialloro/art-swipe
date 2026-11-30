-- =====================================================================
--  Art Swipe — dashboard function
--  Run this once in Supabase → SQL Editor (after schema.sql).
--
--  The research tables can't be read with the public key (see schema.sql).
--  This function runs with the owner's rights ("security definer") but
--  only ever RETURNS AGGREGATES — counts, percentages, medians — never
--  an individual participant or swipe. The public key may call it.
--
--  Participants whose country is 'TEST' are left out everywhere.
-- =====================================================================

create or replace function dashboard_stats()
returns json
language sql
stable
security definer
set search_path = public
as $$
with
  p as (select * from participants where coalesce(country, '') <> 'TEST'),
  s as (select s.* from swipes s join p on p.id = s.participant_id),
  d as (select d.* from detail_events d join p on p.id = d.participant_id)
select json_build_object(
  'generated_at', now(),

  'totals', (
    select json_build_object(
      'participants',       (select count(*) from p),
      'swipes',             count(*),
      'detail_events',      (select count(*) from d),
      'like_pct',           round(100.0 * avg((direction = 'like')::int), 1),
      'median_decision_ms', round(percentile_cont(0.5) within group (order by decision_ms)),
      'opened_details_pct', round(100.0 * avg(opened_details::int), 1)
    ) from s),

  -- one row per artwork
  'artworks', (
    select coalesce(json_agg(x order by x.like_pct desc nulls last, x.title), '[]')
    from (
      select a.id, a.title, ar.name as artist,
             count(s.id) as swipes,
             round(100.0 * avg((s.direction = 'like')::int), 1) as like_pct,
             round(percentile_cont(0.5) within group (order by s.decision_ms)) as median_ms,
             round(100.0 * avg(s.opened_details::int), 1) as opened_pct,
             -- average time split into "looking at the card" + "reading the details".
             -- Averages (not medians) so the two parts add up to the total;
             -- each swipe is capped at 2 minutes so one long pause can't dominate.
             round(avg(least(greatest(s.decision_ms - s.details_ms, 0), 120000))) as avg_card_ms,
             round(avg(least(s.details_ms, 120000))) as avg_details_ms
      from artworks a
      join artists ar on ar.id = a.artist_id
      left join s on s.artwork_id = a.id
      group by a.id, a.title, ar.name
    ) x),

  -- does decision time change as people move through the deck?
  'by_position', (
    select coalesce(json_agg(x order by x.position), '[]')
    from (
      select position, count(*) as swipes,
             round(percentile_cont(0.5) within group (order by decision_ms)) as median_ms,
             round(100.0 * avg((direction = 'like')::int), 1) as like_pct
      from s group by position
    ) x),

  -- inner swiping: time spent on each detail panel
  'panels', (
    select coalesce(json_agg(x order by array_position(array['artwork','about','artist'], x.panel)), '[]')
    from (
      select panel, count(*) as visits,
             round(percentile_cont(0.5) within group (order by dwell_ms)) as median_ms
      from d group by panel
    ) x),

  -- like rate when people did / didn't open the details
  'details_effect', (
    select coalesce(json_agg(x order by x.opened_details), '[]')
    from (
      select opened_details, count(*) as swipes,
             round(100.0 * avg((direction = 'like')::int), 1) as like_pct
      from s group by opened_details
    ) x),

  -- drag swipes only: did the finger change direction before deciding?
  'hesitation', (
    select coalesce(json_agg(x order by x.hesitated), '[]')
    from (
      select (drag_reversals > 0) as hesitated, count(*) as swipes,
             round(100.0 * avg((direction = 'like')::int), 1) as like_pct,
             round(percentile_cont(0.5) within group (order by decision_ms)) as median_ms
      from s where input_method = 'drag' group by 1
    ) x),

  'input_methods', (
    select coalesce(json_agg(x order by x.swipes desc), '[]')
    from (select input_method, count(*) as swipes from s group by input_method) x),

  -- who took part
  'gender', (
    select coalesce(json_agg(x order by x.participants desc), '[]')
    from (
      select p.gender, count(distinct p.id) as participants, count(s.id) as swipes,
             round(100.0 * avg((s.direction = 'like')::int), 1) as like_pct,
             round(percentile_cont(0.5) within group (order by s.decision_ms)) as median_ms
      from p left join s on s.participant_id = p.id
      group by p.gender
    ) x),

  'age_groups', (
    select coalesce(json_agg(x order by x.age_group), '[]')
    from (
      select ((extract(year from now())::int - p.birth_year) / 10 * 10) as age_group,
             count(distinct p.id) as participants, count(s.id) as swipes,
             round(100.0 * avg((s.direction = 'like')::int), 1) as like_pct,
             round(percentile_cont(0.5) within group (order by s.decision_ms)) as median_ms
      from p left join s on s.participant_id = p.id
      group by 1
    ) x),

  'art_interest', (
    select coalesce(json_agg(x order by x.level), '[]')
    from (
      select p.art_interest as level, count(distinct p.id) as participants,
             round(100.0 * avg((s.direction = 'like')::int), 1) as like_pct
      from p left join s on s.participant_id = p.id
      group by p.art_interest
    ) x),

  'devices', (
    select coalesce(json_agg(x order by x.participants desc), '[]')
    from (select coalesce(device_type, 'unknown') as device_type, count(*) as participants from p group by 1) x)
);
$$;

revoke execute on function dashboard_stats() from public;
grant  execute on function dashboard_stats() to anon, authenticated;

-- make the new function visible to the web API right away
notify pgrst, 'reload schema';
