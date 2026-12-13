do $test$
declare
  project text:='aaaaaaaaaaaaaaaaaaaa';
  c uuid:=gen_random_uuid();
  snapshot jsonb;
  result jsonb;
  original jsonb;
  ignored text[]:=array['accounts','positions','pending','earliest','lastQuote','tick'];
  f regprocedure;
begin
  delete from investment.restore_guard;
  delete from investment.clearance;
  delete from public.investment_entries;
  delete from public.investment_accounts;
  update public.investment_plan set state='disabled',enabled_at=null;
  insert into public.app_users(id,name,role,pin) values(c,'测试孩子','child','1111');
  foreach f in array array['investment.admin_status(text)','investment.dispatch_tick()']::regprocedure[] loop
    execute replace(replace(pg_get_functiondef(f),'spy_project_url','test_url_'||c::text),
      'spy_tick_secret','test_secret_'||c::text);
  end loop;
  perform vault.create_secret('https://'||project||'.supabase.co','test_url_'||c::text);
  perform vault.create_secret(repeat('x',32),'test_secret_'||c::text);
  snapshot:=investment.admin_status(project)-ignored;
  begin
    perform investment.admin_plan(project,'enable',snapshot);
    raise exception 'Unchecked enable';
  exception when raise_exception then if sqlerrm<>'Not cleared' then raise; end if; end;
  insert into investment.clearance(project,valid_until,uptime_feed,sessions,recovery_seconds)
    values(project,now()+interval '1 day','0x'||repeat('a',40),
      jsonb_build_array(jsonb_build_array(now(),now()+interval '1 day')),3600);
  snapshot:=investment.admin_status(project)-ignored;
  if snapshot->>'credentials'<>'true' then raise exception 'Missing credentials'; end if;
  begin
    update public.app_users set name='已变更' where id=c;
    perform investment.admin_plan(project,'enable',snapshot);
    raise exception 'Changed family accepted';
  exception when raise_exception then if sqlerrm<>'Preview changed' then raise; end if; end;
  begin
    perform investment.admin_plan(project,'enable',snapshot||'{"day":"2001-01-01"}'::jsonb);
    raise exception 'Expired day accepted';
  exception when raise_exception then if sqlerrm<>'Preview changed' then raise; end if; end;
  original:=investment.admin_plan(project,'enable',snapshot);
  result:=investment.admin_plan(project,'enable',snapshot);
  if result is distinct from original or result->>'state'<>'active'
    or not (investment.admin_status(project) @> '{"scheduled":true}')
    or not exists(select from net.http_request_queue where url='https://'||project||'.supabase.co/functions/v1/spy-tick')
    then raise exception 'Enable did not schedule'; end if;
  delete from investment.clearance;
  perform investment.admin_plan(project,'pause',investment.admin_status(project)-ignored);
  if investment.admin_plan(project,'enable',snapshot)->>'state'<>'paused'
    then raise exception 'Enable resumed paused plan'; end if;
  begin
    perform investment.admin_plan(project,'resume',investment.admin_status(project)-ignored);
    raise exception 'Unverified resume';
  exception when raise_exception then if sqlerrm<>'Not cleared' then raise; end if; end;
  insert into investment.restore_guard values(true);
  begin
    perform investment.admin_plan('local','resume',investment.admin_status('local')-ignored);
    raise exception 'Frozen copy resumed';
  exception when raise_exception then if sqlerrm<>'Frozen' then raise; end if; end;
  raise exception 'INVESTMENT_ADMIN_TESTS_PASSED';
end
$test$;
