do $$
declare sent_id bigint;
begin
  if has_schema_privilege('anon','spy_watch','usage')
     or has_schema_privilege('authenticated','spy_watch','usage')
     or has_function_privilege('service_role','spy_watch.dispatch()','execute')
  then raise exception 'watch exposed'; end if;
  perform vault.create_secret('https://aaaaaaaaaaaaaaaaaaaa.supabase.co','spy_watch_url');
  sent_id := spy_watch.dispatch();
  if sent_id is null or spy_watch.dispatch() is not null or not exists(
    select from net.http_request_queue q join spy_watch.tickets t
      on t.digest=encode(extensions.digest(q.headers->>'x-watch-token','sha256'),'hex')
    where q.id=sent_id
  ) then raise exception 'ticket mismatch'; end if;
  raise exception 'SPY_WATCH_TESTS_PASSED';
end $$;
