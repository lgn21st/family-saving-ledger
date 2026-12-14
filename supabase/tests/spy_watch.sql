do $$
declare sent_id bigint; anchor bigint := floor(extract(epoch from clock_timestamp())/60);
begin
  if has_schema_privilege('anon','spy_watch','usage')
     or has_schema_privilege('authenticated','spy_watch','usage')
     or has_function_privilege('service_role','spy_watch.dispatch()','execute')
  then raise exception 'watch exposed'; end if;
  perform vault.create_secret('https://aaaaaaaaaaaaaaaaaaaa.supabase.co','spy_watch_url');
  insert into spy_watch.samples(slot,data,health)
    select anchor - age_minutes, '{}', '{}' from unnest(array[45*1440+1,45*1440-1,14*1440]) age_minutes;
  sent_id := spy_watch.dispatch();
  if sent_id is null or spy_watch.dispatch() is not null or not exists(
    select from net.http_request_queue q join spy_watch.tickets t
      on t.digest=encode(extensions.digest(q.headers->>'x-watch-token','sha256'),'hex')
    where q.id=sent_id
  ) then raise exception 'ticket mismatch'; end if;
  if exists(select from spy_watch.samples where slot=anchor-45*1440-1)
    or (select count(*) from spy_watch.samples where slot in (anchor-45*1440+1,anchor-14*1440)) <> 2
  then raise exception 'unexpected watch retention'; end if;
  raise exception 'SPY_WATCH_TESTS_PASSED';
end $$;
