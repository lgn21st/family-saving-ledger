do $test$
declare
  p uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  dest uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  s uuid := gen_random_uuid();
  d uuid := gen_random_uuid();
  r uuid := gen_random_uuid();
  w uuid := gen_random_uuid();
  g bigint;
  receipt jsonb;
  terms jsonb;
  result jsonb;
  q public.investment_quotes := row(101,4663,'0x319724394d3a0e3669269846abe664cd621f9f6a',
    8,75000000000,100,'2026-12-14 08:10+08','2026-12-14 08:14:30+08');
begin
  execute $ddl$create or replace function investment.settlement_time() returns timestamptz
    language sql volatile set search_path='' as $$select current_setting('test.instant')::timestamptz$$$ddl$;
  execute replace(pg_get_functiondef('investment.book_gifts()'::regprocedure),'clock_timestamp()', 'investment.settlement_time()');
  perform set_config('test.instant','2026-12-11 09:00+08',true);
  delete from investment.restore_guard;
  delete from public.investment_entries;
  delete from public.investment_quotes;
  delete from public.investment_accounts;
  update public.investment_plan set state='disabled',enabled_at=null;
  insert into public.app_users(id,name,role,pin) values(p,'测试家长','parent','1111'),(b,'测试乙','child','3333'),(c,'测试孩子','child','2222');
  insert into public.accounts(id,name,currency,owner_child_id,created_by) values
    (dest,'乙储蓄','CNY',b,p),(s,'测试储蓄','SGD',c,p),(d,'转回账户','CNY',c,p);
  update public.investment_plan set state='active',enabled_at=investment.settlement_time() returning generation into g;
  insert into public.investment_accounts(child_id,opened_at,timezone) values(c,investment.settlement_time(),'Asia/Singapore'),(b,investment.settlement_time(),'Asia/Singapore');
  begin
    perform investment.transfer(p,c,dest,'contribution',40,30,r);
    raise exception 'Foreign savings accepted';
  exception when no_data_found then null; end;
  update public.accounts set created_at=investment.settlement_time() where id in (s,d);
  perform public.apply_transaction(s,'deposit',40,'测试',p,gen_random_uuid());
  update public.transactions set created_at='2026-12-01 12:00+08' where account_id=s;
  begin
    perform investment.transfer(p,c,s,'contribution',41,30,r);
    raise exception 'Overdraft accepted';
  exception when raise_exception then if sqlerrm <> 'Insufficient balance' then raise; end if; end;
  begin
    execute 'set local role anon';
    insert into public.transactions(account_id,type,amount,currency,created_by,investment_kind)
      values(s,'deposit',100,'SGD',p,'payout');
    raise exception 'Marker forged';
  exception when insufficient_privilege then null;
    when raise_exception then if sqlerrm <> 'Investment movement is read-only' then raise; end if; end;
  receipt := investment.transfer(p,c,s,'contribution',40,30,r);
  if public.get_account_balance(s)<>0 or not (public.read_investment(c,c) @> '{"personalPending":30,"personal":0}')
    or (receipt->>'due')::timestamptz <> '2026-12-12 08:00+08' then raise exception 'Incorrect debit'; end if;
  begin
    perform investment.transfer(p,c,s,'contribution',40,31,r);
    raise exception 'Mismatched replay';
  exception when raise_exception then if sqlerrm <> 'Request mismatch' then raise; end if; end;
  begin
    update public.accounts set is_active=false where id=s;
    raise exception 'Pending account closed';
  exception when raise_exception then if sqlerrm <> 'Investment account link is still required' then raise; end if; end;
  begin
    perform public.update_transaction_note((receipt->>'transaction')::uuid,'新备注',0,p);
    raise exception 'Edited';
  exception when raise_exception then if sqlerrm <> 'Investment movement is read-only' then raise; end if; end;
  begin
    perform public.void_transaction((receipt->>'transaction')::uuid,p);
    raise exception 'Voided';
  exception when raise_exception then if sqlerrm <> 'Investment movement is read-only' then raise; end if; end;
  perform investment.book_gifts();
  perform investment.settle(g,row(100,4663,q.proxy,8,500000000,99,investment.settlement_time(),investment.settlement_time())::public.investment_quotes,
    'RHSPY / USD',true,false,true);
  begin
    perform investment.transfer(p,c,d,'payout',5500,null,w,null,
      row(100,4663,q.proxy,8,500000000,99,investment.settlement_time(),investment.settlement_time())::public.investment_quotes,
      g,true,false,true);
    raise exception 'Pending funds ignored';
  exception when raise_exception then if sqlerrm <> 'Position not ready' then raise; end if; end;
  perform set_config('test.instant','2026-12-14 08:15+08',true);
  begin
    perform investment.transfer(p,c,d,'payout',5500,null,w,null,q,g,true,true,true);
    raise exception 'Paused oracle accepted';
  exception when raise_exception then if sqlerrm <> 'Fresh verified observation required' then raise; end if; end;
  terms := investment.transfer(p,c,d,'payout',5500,null,w,null,q,g,true,false,true);
  if not (terms @> '{"usd":795,"period":1}') or public.get_account_balance(d)<>0
     or not (public.read_investment(c,c) @> '{"family":20,"personal":30,"profit":745}') then raise exception 'Bad preview %',terms; end if;
  if not exists(select from public.investment_entries where child_id=c and source='contribution' and shares=0.04)
    then raise exception 'Wrong contribution shares'; end if;
  begin
    perform investment.transfer(p,c,d,'payout',5500,null,w,terms,q,g,true,false,true);
    raise exception 'Reused observation accepted';
  exception when raise_exception then if sqlerrm <> 'Preview changed' then raise; end if; end;
  result := investment.transfer(p,b,dest,'payout',5300,null,dest,null,q,g,true,false,true);
  if (result->>'usd')::numeric <> 765 then raise exception 'Wrong weekend liquidation'; end if;
  q.observed_at := investment.settlement_time();
  perform investment.transfer(p,b,dest,'payout',5300,null,dest,result,q,g,true,false,true);
  if public.get_account_balance(dest)<>5300 then raise exception 'Second payout missing'; end if;
  begin
    q.round_id:=102;
    perform investment.transfer(p,c,d,'payout',5500,null,w,terms,q,g,true,false,true);
    raise exception 'Changed round accepted';
  exception when raise_exception then if sqlerrm <> 'Preview changed' then raise; end if; end;
  q.round_id:=101;
  result := investment.transfer(p,c,d,'payout',5500,null,w,terms,q,g,true,false,true);
  if public.get_account_balance(d)<>5500 or investment.book_gifts()<>0
    or not (public.read_investment(c,c) @> '{"period":2,"invested":0,"movements":[{"kind":"payout","profit":745}]}')
    then raise exception 'Bad rollover'; end if;
  perform set_config('test.instant','2026-12-15 08:15+08',true);
  if investment.book_gifts()<>2 then raise exception 'Next gift missing'; end if;
  if investment.transfer(p,c,d,'payout',5500,null,w,terms) is distinct from result
    or investment.transfer(p,c,s,'contribution',40,30,r) is distinct from receipt
    or not (public.read_investment(c,c) @> '{"period":2,"pending":5}') or public.get_account_balance(d)<>5500
    then raise exception 'Replay changed ledger'; end if;
  if not (public.read_investment_history(c,c)->'trend' @>
    '[{"period":1,"day":"2026-12-11","principal":35,"total":35},
      {"period":1,"day":"2026-12-14","principal":50,"total":795},
      {"period":2,"day":"2026-12-15","principal":5,"total":5}]')
    then raise exception 'Incorrect period history'; end if;
  -- Exercise the real month-end procedure against a fixed December.
  execute replace(pg_get_functiondef('public.run_monthly_interest_impl()'::regprocedure),
    'now()',quote_literal('2027-01-01 10:00+08')||'::timestamptz');
  update public.settings set annual_rate=10,timezone='Asia/Singapore';
  perform public.run_monthly_interest();
  if not exists(select from public.transactions where account_id=s and type='interest' and amount=round(40*10*0.1/365,2))
    or not exists(select from public.transactions where account_id=d and type='interest' and amount=round(5500*18*0.1/365,2))
    then raise exception 'Incorrect interest on linked savings'; end if;
  raise exception 'INVESTMENT_TRANSFER_TESTS_PASSED';
end
$test$;
