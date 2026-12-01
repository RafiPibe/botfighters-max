-- last player leaves -> room is deleted (version-checked like save_room)
create function botfighters.delete_room(p_code text, p_version int, p_secret text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from botfighters.config where secret = p_secret) then raise exception 'forbidden'; end if;
  delete from botfighters.rooms where code = p_code and version = p_version;
  return found;
end $$;
revoke all on function botfighters.delete_room(text, int, text) from public;
grant execute on function botfighters.delete_room(text, int, text) to anon, authenticated, service_role;

-- open tabs save at least every ~10s, so 3 idle minutes means everyone closed the tab
select cron.unschedule('botfighters-cleanup');
select cron.schedule('botfighters-cleanup', '* * * * *',
  $$delete from botfighters.rooms where updated_at < now() - interval '3 minutes'$$);
