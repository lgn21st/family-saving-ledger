-- Only in the disposable simulation database. Compare three years at a flat $750.
begin;
do $$
declare
  p uuid := '00000000-0000-0000-0000-000000000001';
  a uuid := '00000000-0000-0000-0000-000000000002';
  b uuid := '00000000-0000-0000-0000-000000000003';
  sa uuid := gen_random_uuid();
  sb uuid := gen_random_uuid();
  r uuid := gen_random_uuid();
  g bigint;
  day_key date;
  q public.investment_quotes;
  preview jsonb;
  day_count integer;
begin
  insert into accounts(id,name,currency,owner_child_id,created_by) values
    (sa,'每月追加','SGD',a,p),(sb,'毕业旅行','CNY',b,p);
  perform apply_transaction(sa,'deposit',1000,'模拟储蓄',p,gen_random_uuid());
  perform set_config('simulation.instant','2027-01-01 08:15+08',true);
  g := (investment.change_plan('enable')).generation;
  for day_count in 1..1096 loop
    day_key := date '2026-12-31' + day_count;
    perform set_config('simulation.instant',day_key::text||' 08:15+08',true);
    if extract(day from day_key)=1 then
      perform investment.transfer(p,a,sa,'contribution',25,20,gen_random_uuid());
    end if;
    perform investment.book_gifts();
    if not investment.week_open(simulation.instant()) then continue; end if;
    q := row(day_count,4663,'0x319724394d3a0e3669269846abe664cd621f9f6a',8,75000000000,
      day_count,simulation.instant()-interval '1 minute',simulation.instant()-interval '30 seconds');
    if day_key=date '2029-06-15' then
      preview := investment.transfer(p,b,sb,'payout',31000,null,r,null,q,g,true,false,true);
      if (preview->>'usd')::numeric <> day_count*5 then raise exception 'Incorrect redemption'; end if;
      q.observed_at := simulation.instant();
      perform investment.transfer(p,b,sb,'payout',31000,null,r,preview,q,g,true,false,true);
    else
      perform investment.settle(g,q,'RHSPY / USD',true,false,true);
    end if;
  end loop;
  if get_account_balance(sa)<>100 or get_account_balance(sb)<>31000
    or not (read_investment(p,a) @> '{"period":1,"personal":720,"family":5480,"pending":0}')
    or not (read_investment(p,b) @> '{"period":2,"personal":0,"pending":0}')
    or (read_investment(p,b)->>'family')::numeric <> (date '2029-12-31'-date '2029-06-15')*5
    then raise exception 'Strategy balances diverged'; end if;
end $$;
rollback;
