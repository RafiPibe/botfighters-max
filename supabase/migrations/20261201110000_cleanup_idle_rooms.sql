-- Applied to the shared floww project. Covers every game in it, not just this one.
-- Hourly cleanup of rooms idle for 24h, one job per game. Child rows (players, games, moves, logs) go via ON DELETE CASCADE.
-- Remove one with: select cron.unschedule('<jobname>');
create extension if not exists pg_cron;

select cron.schedule('botfighters-cleanup', '0 * * * *',
  $$delete from botfighters.rooms where updated_at < now() - interval '24 hours'$$);

select cron.schedule('heat-streak-cleanup', '5 * * * *',
  $$delete from heat_streak.rooms where updated_at < now() - interval '24 hours'$$);

select cron.schedule('tactica-cleanup', '10 * * * *',
  $$delete from tactica.rooms where updated_at < now() - interval '24 hours'$$);

-- floww rooms have no updated_at: idle = created, last player ping and last game update all older than 24h
select cron.schedule('floww-cleanup', '15 * * * *',
  $$delete from public.rooms r
    where r.created_at < now() - interval '24 hours'
      and not exists (select 1 from public.room_players p where p.room_id = r.id and p.last_seen > now() - interval '24 hours')
      and not exists (select 1 from public.games g where g.room_id = r.id and g.updated_at > now() - interval '24 hours')$$);
