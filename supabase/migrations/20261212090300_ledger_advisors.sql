-- Only REST and invoker RPCs are used by the family clients.
drop extension if exists pg_graphql restrict;

-- The two balance functions still reference transactions without a qualifier.
alter function public.get_account_balance(uuid) set search_path = pg_catalog, public, pg_temp;
alter function public.get_balance_before_date(uuid,timestamptz) set search_path = pg_catalog, public, pg_temp;
alter function public.close_account(uuid,uuid) set search_path = '';
alter function public.archive_child(uuid,uuid) set search_path = '';
alter function public.is_active_parent(uuid) set search_path = '';
alter function public.apply_transaction(uuid,text,numeric,text,uuid,uuid) set search_path = '';

-- Preserve family reads. Remove unused writes including TRUNCATE (not covered by RLS).
do $$
declare t text;
begin
  foreach t in array array['settings','interest_log','app_users','accounts','transactions'] loop
    execute format('drop policy %I on public.%I','allow_all_'||t,t);
    execute format('create policy family_read on public.%I for select to anon, authenticated using (true)',t);
    execute format('revoke insert,update,delete,truncate,references,trigger on public.%I from anon, authenticated',t);
  end loop;
end $$;

grant insert(name,role,pin,avatar_id,is_active), update(name,is_active,archived_at,archived_by)
  on public.app_users to anon, authenticated;
create policy child_insert on public.app_users for insert to anon, authenticated
  with check (role='child' and is_active);
create policy child_update on public.app_users for update to anon, authenticated
  using (role='child' and is_active)
  with check (role='child' and (is_active or public.is_active_parent(archived_by)));

grant insert(name,currency,owner_child_id,created_by,is_active), update(name,is_active,closed_at,closed_by)
  on public.accounts to anon, authenticated;
create policy account_insert on public.accounts for insert to anon, authenticated
  with check (is_active and public.is_active_parent(created_by) and exists (
    select from public.app_users u where u.id=owner_child_id and u.role='child' and u.is_active));
create policy account_update on public.accounts for update to anon, authenticated
  using (is_active) with check (is_active or public.is_active_parent(closed_by));

grant insert(account_id,type,amount,currency,note,related_account_id,created_by,transfer_group_id,request_id,request_input,note_prefix,is_void),
  update(note,note_revision,is_void,voided_by,voided_at) on public.transactions to anon, authenticated;
create policy entry_insert on public.transactions for insert to anon, authenticated
  with check (type <> 'interest' and not is_void and amount>0 and public.is_active_parent(created_by)
    and exists (select from public.accounts a where a.id=account_id and a.is_active and a.currency=transactions.currency));
create policy entry_update on public.transactions for update to anon, authenticated
  using (type <> 'interest' and not is_void)
  with check (type <> 'interest' and (not is_void or public.is_active_parent(voided_by)));
