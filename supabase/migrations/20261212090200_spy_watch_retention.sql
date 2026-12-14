-- Keep minute samples across both holidays and the January review.
create or replace function spy_watch.dispatch() returns bigint language plpgsql set search_path='' as $$
declare
  endpoint text;
  minute bigint := floor(extract(epoch from clock_timestamp())/60);
  token text := encode(extensions.gen_random_bytes(32),'hex');
  request_id bigint;
begin
  select decrypted_secret into strict endpoint from vault.decrypted_secrets where name='spy_watch_url';
  if endpoint !~ '^https://[a-z0-9]{20}[.]supabase[.]co$' then raise exception 'Invalid project'; end if;
  delete from spy_watch.tickets where slot < minute;
  delete from spy_watch.samples where slot < minute - 45 * 1440;
  delete from spy_watch.events where slot < minute-525600;
  insert into spy_watch.tickets values(minute,encode(extensions.digest(token,'sha256'),'hex'))
    on conflict do nothing;
  if not found then return null; end if;
  select net.http_post(url:=endpoint||'/functions/v1/spy-watch',
    headers:=jsonb_build_object('x-watch-token',token,'x-watch-slot',minute::text),
    body:='{}'::jsonb,timeout_milliseconds:=50000) into request_id;
  return request_id;
end $$;
