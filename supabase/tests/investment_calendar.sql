do $test$
declare
  parent_id uuid := gen_random_uuid();
  first_id uuid := gen_random_uuid();
  second_id uuid;
  third_id uuid;
  enabled timestamptz;
  today date := (clock_timestamp() at time zone 'Asia/Singapore')::date;
  role_name text;
  relation_name text;
begin
  foreach role_name in array array['anon','authenticated','service_role'] loop
    if has_schema_privilege(role_name, 'investment', 'usage')
       or has_function_privilege(role_name, 'investment.change_plan(text)', 'execute')
       or has_function_privilege(role_name, 'investment.book_gifts()', 'execute') then
      raise exception 'Plan access granted to %', role_name;
    end if;
    foreach relation_name in array array['investment_plan','investment_accounts','investment_entries'] loop
      if has_table_privilege(role_name, 'public.' || relation_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') then
        raise exception 'Unexpected % access to %', role_name, relation_name;
      end if;
    end loop;
  end loop;

  -- Transaction-local fixture, including on a frozen restored developer copy.
  delete from investment.restore_guard;
  delete from public.investment_entries;
  delete from public.investment_accounts;
  update public.investment_plan set state = 'disabled', enabled_at = null;
  update public.settings set timezone = 'Asia/Singapore';
  insert into public.app_users(id,name,role,pin) values
    (parent_id,'测试家长','parent','1234'), (first_id,'测试甲','child','1111');
  if investment.book_gifts() <> 0 or exists(select from public.investment_accounts) then
    raise exception 'Premature enrollment';
  end if;
  if investment.due_time('2028-02-29 07:00+08','Asia/Singapore','2028-02-29') <> '2028-02-29 08:00+08'::timestamptz
     or investment.due_time('2028-02-29 09:00+08','Asia/Singapore','2028-02-29') <> '2028-02-29 09:00+08'::timestamptz
     or investment.due_time('2028-02-29 09:00+08','Asia/Singapore','2028-03-01') <> '2028-03-01 08:00+08'::timestamptz then
    raise exception 'Wrong due time';
  end if;

  enabled := (investment.change_plan('enable')).enabled_at;
  if (investment.change_plan('enable')).enabled_at <> enabled
     or not exists (select from public.investment_accounts where child_id = first_id and opened_at = enabled)
     or exists (select from public.investment_accounts where child_id = parent_id) then
    raise exception 'Enrollment or retry failed';
  end if;
  second_id := public.create_child('测试乙','2222','child-1',parent_id);
  if not exists(select from public.investment_accounts where child_id = second_id) then
    raise exception 'Missing new child';
  end if;
  perform investment.change_plan('pause');
  third_id := public.create_child('测试丙','3333','child-2',parent_id);
  if (investment.change_plan('enable')).state <> 'paused'
     or not exists(select from public.investment_accounts where child_id = third_id)
     or exists(select from public.investment_entries where child_id = third_id) then
    raise exception 'Pause or enrollment while paused failed';
  end if;
  begin
    perform public.archive_child(first_id,parent_id);
    raise exception 'Archive unexpectedly allowed';
  exception when raise_exception then
    if sqlerrm <> 'Child has an ongoing investment plan' then raise; end if;
  end;

  -- Rewind only fixture rows to exercise a missed month without a production clock override.
  delete from public.investment_entries where child_id = first_id;
  update public.investment_accounts set opened_at = (today - 35 + time '09:00') at time zone timezone
    where child_id = first_id;
  update public.settings set timezone = 'America/New_York';
  if investment.book_gifts() <> 0 then raise exception 'Paused gifts materialized'; end if;
  perform investment.change_plan('resume');
  if (select count(*) from public.investment_entries where child_id = first_id and family_day < today) <> 35
    or (select sum(amount_usd) from public.investment_entries where child_id = first_id and family_day < today) <> 175
    or exists(select from public.investment_entries where child_id = first_id and due_at > clock_timestamp())
    or not exists(select from public.investment_accounts where child_id = third_id and timezone = 'Asia/Singapore')
    or investment.book_gifts() <> 0 then raise exception 'Catch-up failed'; end if;
  insert into investment.restore_guard values(true);
  begin
    perform investment.change_plan('resume');
    raise exception 'Restored copy resumed';
  exception when raise_exception then
    if sqlerrm <> 'Restored investment ledger is frozen' then raise; end if;
  end;
  raise exception 'INVESTMENT_CALENDAR_TESTS_PASSED';
end
$test$;
