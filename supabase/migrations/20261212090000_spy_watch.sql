-- Independent of investment migrations. No credentials or jobs on install.
create extension if not exists pg_net;
create schema spy_watch;
revoke all on schema spy_watch from public, anon, authenticated, service_role;

create table spy_watch.samples (
  slot bigint primary key,
  finished timestamptz not null default clock_timestamp(),
  data jsonb not null,
  health jsonb not null,
  alerts jsonb not null default '{"worker":"pending","market":"pending"}'
);
create table spy_watch.events (
  slot bigint primary key,
  happened timestamptz not null default clock_timestamp(),
  health jsonb not null
);

-- Short-lived, single-use authorization. Only the digest is stored in tickets.
create table spy_watch.tickets (
  slot bigint primary key,
  digest text not null
);
create function spy_watch.dispatch() returns bigint language plpgsql set search_path='' as $$
declare
  endpoint text;
  minute bigint := floor(extract(epoch from clock_timestamp())/60);
  token text := encode(extensions.gen_random_bytes(32),'hex');
  request_id bigint;
begin
  select decrypted_secret into strict endpoint from vault.decrypted_secrets where name='spy_watch_url';
  if endpoint !~ '^https://[a-z0-9]{20}[.]supabase[.]co$' then raise exception 'Invalid project'; end if;
  delete from spy_watch.tickets where slot < minute;
  delete from spy_watch.samples where slot < minute-10080;
  delete from spy_watch.events where slot < minute-525600;
  insert into spy_watch.tickets values(minute,encode(extensions.digest(token,'sha256'),'hex'))
    on conflict do nothing;
  if not found then return null; end if;
  select net.http_post(url:=endpoint||'/functions/v1/spy-watch',
    headers:=jsonb_build_object('x-watch-token',token,'x-watch-slot',minute::text),
    body:='{}'::jsonb,timeout_milliseconds:=50000) into request_id;
  return request_id;
end $$;
revoke all on function spy_watch.dispatch() from public,anon,authenticated,service_role;
