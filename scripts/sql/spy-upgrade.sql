-- Loaded between the read-only and transfer migrations in a disposable database.
insert into public.app_users(id,name,role,pin,created_at) values
  ('00000000-0000-0000-0000-000000000004','旧版孩子','child','4444','2026-01-01'),
  ('00000000-0000-0000-0000-000000000005','旧版家长','parent','5555','2026-01-01');
insert into public.accounts(id,name,currency,owner_child_id,created_by) values
  ('00000000-0000-0000-0000-000000000006','旧版储蓄','SGD',
   '00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000005');
select apply_transaction('00000000-0000-0000-0000-000000000006','deposit',40,'模拟',
  '00000000-0000-0000-0000-000000000005',gen_random_uuid());
update investment_plan set state='active',enabled_at='2026-12-10T00:00Z';
insert into investment_accounts(child_id,opened_at,timezone)
  select id,'2026-12-10T00:00Z','Asia/Singapore' from app_users where role='child';
insert into investment_entries(child_id,period,family_day,due_at)
  select child_id,period,'2026-12-10',opened_at from investment_accounts;
insert into investment_quotes values(1,4663,'0x319724394d3a0e3669269846abe664cd621f9f6a',
  8,75000000000,10,'2026-12-10T00:00Z','2026-12-10T00:00Z');
update investment_entries set quote_round=1,shares=investment.units(amount_usd,75000000000);
insert into investment_entries(child_id,period,family_day,due_at)
  select child_id,period,'2026-12-11',opened_at+interval '1 day' from investment_accounts;
create temp table old_snapshot as select
  (select jsonb_agg(to_jsonb(e) order by id) from investment_entries e) entries,
  (select to_jsonb(t) from transactions t) savings;
