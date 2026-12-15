do $test$
declare
  parent_id uuid := gen_random_uuid();
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  result jsonb;
begin
  delete from public.investment_entries;
  delete from public.investment_accounts;
  delete from public.investment_quotes;
  update public.investment_plan set state='disabled', enabled_at=null;
  insert into public.app_users(id,name,role,pin) values
    (parent_id,'测试家长','parent','1234'),(a,'甲','child','1111'),(b,'乙','child','2222');
  if public.read_investment(parent_id,a) is not null then raise exception 'Disabled plan visible'; end if;
  update public.investment_plan set state='active',enabled_at='2025-01-01 08:00+08';
  insert into public.investment_accounts(child_id,opened_at,timezone)
    values (a,'2025-01-01 08:00+08','Asia/Singapore');
  insert into public.investment_entries(child_id,period,family_day,due_at)
    select a,1,date '2025-01-01'+n,timestamptz '2025-01-01 08:00+08'+n*interval '1 day'
    from generate_series(0,10) n;
  execute 'set local role anon';
  begin
    perform public.read_investment(b,a);
    raise exception 'Sibling access allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.read_investment_history(b,a);
    raise exception 'Sibling history allowed';
  exception when insufficient_privilege then null;
  end;
  result := public.read_investment(a,a);
  if result is null or result is distinct from public.read_investment(parent_id,a)
    or result->>'value' is not null or result->>'profit' is not null
    or (result->>'pending')::numeric <> 55 or jsonb_array_length(result->'rows') <> 10
    or result->>'more' <> 'true' then raise exception 'Pending page'; end if;
  result := public.read_investment(a,a,(result#>>'{rows,9,day}')::date);
  if result#>>'{rows,0,day}' <> '2025-01-01' or result->>'more' <> 'false'
    or jsonb_array_length(result->'rows') <> 1 then raise exception 'Cursor'; end if;
  execute 'reset role';
  insert into public.investment_quotes values (1,4663,'0x319724394d3a0e3669269846abe664cd621f9f6a',
    8,75000000000,100,'2025-01-02 08:10+08','2025-01-02 08:15+08');
  update public.investment_entries set shares=investment.units(amount_usd,75000000000),quote_round=1
    where family_day <= date '2025-01-02';
  update public.investment_plan set state='paused';
  result := public.read_investment(parent_id,a);
  if not (result @> '{"paused":true,"previousPrice":true,"value":10,"family":10,"personal":0,"pending":45,"profit":0,"shares":"0.013333333333333334"}')
    then raise exception 'Invalid paused valuation'; end if;
  result := public.read_investment_history(a,a);
  if jsonb_array_length(result->'rows')<>11 or result->>'more'<>'false'
    or not (result->'trend' @> '[{"day":"2025-01-01","principal":5,"total":5},{"day":"2025-01-02","total":10},{"day":"2025-01-11","principal":55,"total":55}]')
    then raise exception 'Incomplete gift history'; end if;
  raise exception 'INVESTMENT_READ_TESTS_PASSED';
end
$test$;
