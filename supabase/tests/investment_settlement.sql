do $test$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  generation_at_fetch bigint;
  role_name text;
  q public.investment_quotes := row(18446744073709551996,4663,
    '0x319724394d3a0e3669269846abe664cd621f9f6a',8,75000000000,100,
    '2026-12-14 08:10+08','2026-12-14 08:14+08');
begin
  foreach role_name in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(role_name,'public.investment_quotes','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      or has_function_privilege(role_name,'investment.settle(bigint,public.investment_quotes,text,boolean,boolean,boolean)','EXECUTE')
    then raise exception 'Unexpected settlement access for %',role_name; end if;
  end loop;
  execute $ddl$create or replace function investment.settlement_time() returns timestamptz
    language sql volatile set search_path = '' as $$select '2026-12-14 08:15+08'::timestamptz$$$ddl$;
  delete from investment.restore_guard;
  delete from public.investment_entries;
  delete from public.investment_quotes;
  delete from public.investment_accounts;
  update public.investment_plan set state='disabled',enabled_at=null;
  insert into public.app_users(id,name,role,pin) values
    (a,'测试甲','child','1111'),(b,'测试乙','child','2222');
  update public.investment_plan set state='active',enabled_at='2026-12-12 09:00+08'
    returning generation into generation_at_fetch;
  insert into public.investment_accounts(child_id,opened_at,timezone)
    select id,'2026-12-12 09:00+08','Asia/Singapore' from public.app_users where id in (a,b);
  insert into public.investment_entries(child_id,period,family_day,due_at)
    select child_id,period,day_key,investment.due_time(opened_at,timezone,day_key)
    from public.investment_accounts cross join (values(date '2026-12-12'),(date '2026-12-13'),(date '2026-12-14')) d(day_key);

  if exists(select from investment.positions where pending_usd <> 15 or value_usd is not null or profit_usd is not null)
    or investment.week_open('2026-12-12 06:00+08')
    or investment.week_open('2026-12-14 06:59+08')
    or not investment.week_open('2026-12-14 07:00+08')
    or not investment.week_open('2026-07-13 06:00+08')
    then raise exception 'Initial valuation or DST boundary'; end if;
  perform investment.settle(generation_at_fetch,q,'SPY / USD',true,false,true);
  perform investment.settle(generation_at_fetch,q,'RHSPY / USD',null,false,true);
  perform investment.settle(generation_at_fetch,q,'RHSPY / USD',true,true,true);
  perform investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,false);
  q.published_at := '2026-12-13 08:00+08';
  perform investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true);
  q.published_at := '2026-12-14 06:59+08';
  perform investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true);
  q.published_at := '2026-12-14 08:10+08';
  insert into investment.restore_guard values(true);
  perform investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true);
  delete from investment.restore_guard;
  perform investment.change_plan('pause');
  perform investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true);
  update public.investment_plan set state='active';
  perform investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true);
  select generation into generation_at_fetch from public.investment_plan;
  if exists(select from public.investment_quotes) then raise exception 'Unsafe quote accepted'; end if;

  begin
    q.answer := 0;
    perform investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true);
    raise exception 'Zero price accepted';
  exception when check_violation then null;
  end;
  q.answer := 75000000000;
  begin
    update public.investment_entries set due_at='2026-12-14 09:00+08' where child_id=b;
    execute $ddl$create or replace function investment.settlement_time() returns timestamptz
      language sql volatile set search_path = '' as $$select '2026-12-14 09:05+08'::timestamptz$$$ddl$;
    q.published_at := '2026-12-14 08:59+08';
    q.observed_at := '2026-12-14 09:04+08';
    if investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true) <> 3 then
      raise exception 'Price before enrollment applied';
    end if;
    if exists(select from public.investment_entries where child_id=b and shares is not null)
      then raise exception 'Late account filled early'; end if;
    raise sqlstate 'Z0001';
  exception when sqlstate 'Z0001' then null;
  end;
  q.observed_at := '2026-12-14 08:14+08';

  -- Roll back this branch to replay the same weekend with a later first price.
  begin
    q.published_at := '2026-12-14 07:59+08';
    if investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true) <> 4
      then raise exception 'Expected only four weekend gifts'; end if;
    if exists(select from investment.positions where pending_usd <> 5 or invested_usd <> 10 or profit_usd <> 0)
      then raise exception 'Wrong partial position'; end if;
    raise sqlstate 'Z0001';
  exception when sqlstate 'Z0001' then null;
  end;
  q.published_at := '2026-12-14 08:10+08';
  if investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true) <> 6
    then raise exception 'Expected six fills'; end if;
  if investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true) <> 0
    or exists(select from investment.positions where shares <> 0.020000000000000001
       or invested_usd <> 15 or pending_usd <> 0 or value_usd <> 15 or profit_usd <> 0)
    then raise exception 'Duplicate or incorrect shares'; end if;
  q.answer := 90000000000;
  begin
    perform investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true);
    raise exception 'Conflict accepted';
  exception when raise_exception then
    if sqlerrm <> 'Conflicting investment quote round' then raise; end if;
  end;
  q.round_id := q.round_id + 1;
  q.published_at := '2026-12-14 08:11+08';
  perform investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true);
  if exists(select from investment.positions where value_usd <> 18 or profit_usd <> 3) then raise exception 'Gain'; end if;
  q.round_id := q.round_id + 1;
  q.answer := 60000000000;
  q.published_at := '2026-12-14 08:12+08';
  perform investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true);
  q.round_id := q.round_id - 3;
  perform investment.settle(generation_at_fetch,q,'RHSPY / USD',true,false,true);
  if (select count(*) from public.investment_quotes) <> 3
    or (select count(distinct quote_round) from public.investment_entries) <> 1
    or (select count(*) from investment.positions where value_usd=12 and profit_usd=-3) <> 2
    then raise exception 'Loss or out-of-order quote'; end if;
  raise exception 'INVESTMENT_SETTLEMENT_TESTS_PASSED';
end
$test$;
