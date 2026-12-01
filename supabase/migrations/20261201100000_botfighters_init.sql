-- Applied to the shared floww project. Bot Fighters Max lives in its own schema so it never touches
-- floww (public), tactica or heat_streak. Must also be listed under Data API -> Settings -> Exposed schemas.
-- The server secret is inserted separately (never committed): insert into botfighters.config (secret) values ('...');
create schema if not exists botfighters;
grant usage on schema botfighters to anon, authenticated, service_role;

create table botfighters.rooms (
  code text primary key,
  state jsonb not null,
  version int not null default 1,
  updated_at timestamptz not null default now()
);
-- holds player tokens and balances: no direct client access, only via the functions below
alter table botfighters.rooms enable row level security;
revoke all on table botfighters.rooms from anon, authenticated;

create table botfighters.config (secret text not null);
alter table botfighters.config enable row level security;
revoke all on table botfighters.config from anon, authenticated;

create function botfighters.load_room(p_code text, p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from botfighters.config where secret = p_secret) then raise exception 'forbidden'; end if;
  return (select jsonb_build_object('state', state, 'version', version) from botfighters.rooms where code = p_code);
end $$;

-- optimistic concurrency: p_version 0 = create new room, otherwise must match the stored version
create function botfighters.save_room(p_code text, p_state jsonb, p_version int, p_secret text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from botfighters.config where secret = p_secret) then raise exception 'forbidden'; end if;
  if p_version = 0 then
    insert into botfighters.rooms (code, state) values (p_code, p_state) on conflict do nothing;
  else
    update botfighters.rooms set state = p_state, version = version + 1, updated_at = now()
      where code = p_code and version = p_version;
  end if;
  return found;
end $$;

revoke all on function botfighters.load_room(text, text) from public;
revoke all on function botfighters.save_room(text, jsonb, int, text) from public;
grant execute on function botfighters.load_room(text, text) to anon, authenticated, service_role;
grant execute on function botfighters.save_room(text, jsonb, int, text) to anon, authenticated, service_role;
