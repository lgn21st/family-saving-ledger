-- Loaded only after migrating a newly created, empty scratch database.
create schema simulation;
create function simulation.instant() returns timestamptz language sql stable as $$
  select current_setting('simulation.instant')::timestamptz
$$;
do $$
declare f regprocedure;
begin
  if current_database() !~ '^spy_test_[a-f0-9]{32}$' or exists(select from public.app_users) then
    raise exception 'Expected an empty scratch database';
  end if;
  foreach f in array array['investment.market_config(text)','investment.admin_plan(text,text,jsonb)','investment.admin_status(text)','investment.book_gifts()','investment.change_plan(text)',
      'investment.settlement_time()','public.read_investment(uuid,uuid,date)']::regprocedure[]
  loop
    execute replace(replace(pg_get_functiondef(f),'clock_timestamp()', 'simulation.instant()'),
      'statement_timestamp()', 'simulation.instant()');
  end loop;
end $$;

insert into public.app_users(id,name,role,pin,created_at) values
 ('00000000-0000-0000-0000-000000000001','模拟家长','parent','1234','2026-12-01'),
 ('00000000-0000-0000-0000-000000000002','小乐','child','1111','2026-12-01'),
 ('00000000-0000-0000-0000-000000000003','小雨','child','2222','2026-12-01');

create function simulation.replay(prices integer[]) returns jsonb language plpgsql as $$
declare
  at_time timestamptz := '2027-01-01 08:15+08';
  g bigint;
  i integer;
  q public.investment_quotes;
  child uuid;
  summary jsonb;
  page jsonb;
  history jsonb;
  cursor_day date;
  output jsonb := '[]';
begin
  if exists(select from investment_accounts) or exists(select from investment_entries)
     or (select state from investment_plan) <> 'disabled' then raise exception 'Dirty seed'; end if;
  perform set_config('simulation.instant',at_time::text,true);
  g := (investment.change_plan('enable')).generation;
  perform investment.change_plan('enable');
  for i in 1..cardinality(prices) loop
    perform set_config('simulation.instant',at_time::text,true);
    if prices[i] <> 0 then
      perform investment.book_gifts();
      q := row(18446744073709551996+i,4663,'0x319724394d3a0e3669269846abe664cd621f9f6a',
        8,prices[i]::bigint*1000000,i,at_time,at_time);
      perform investment.settle(g,q,'RHSPY / USD',true,false,true);
    end if;
    at_time := at_time + interval '24 hours';
  end loop;
  perform investment.book_gifts();
  if prices[cardinality(prices)] is distinct from 0 and investment.settle(g,q,'RHSPY / USD',true,false,true) <> 0
    then raise exception 'Duplicate fill'; end if;
  for child in select child_id from investment_accounts order by child_id loop
    summary := public.read_investment(child,child);
    if summary is distinct from public.read_investment('00000000-0000-0000-0000-000000000001',child)
      then raise exception 'Inconsistent views'; end if;
    page := summary;
    history := '[]';
    while true loop
      history := history || (page->'rows');
      exit when not (page->>'more')::boolean;
      cursor_day := (page#>>'{rows,-1,day}')::date;
      page := public.read_investment(child,child,cursor_day);
      if (page#>>'{rows,0,day}')::date >= cursor_day then raise exception 'Cursor stalled'; end if;
    end loop;
    summary := jsonb_set(summary,'{rows}',history);
    output := output || jsonb_build_array(summary);
  end loop;
  return output;
end $$;
