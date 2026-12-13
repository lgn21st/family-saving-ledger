do $$
declare
  violation_count bigint;
begin
  select count(*) into violation_count
  from public.accounts account_row
  join public.app_users owner_row on owner_row.id = account_row.owner_child_id
  join public.app_users creator_row on creator_row.id = account_row.created_by
  where owner_row.role <> 'child' or creator_row.role <> 'parent';
  if violation_count > 0 then
    raise exception '发现 % 个账户的 owner/creator 角色不合法', violation_count;
  end if;

  select count(*) into violation_count
  from public.transactions transaction_row
  join public.accounts account_row on account_row.id = transaction_row.account_id
  where transaction_row.amount <= 0
     or transaction_row.currency <> account_row.currency;
  if violation_count > 0 then
    raise exception '发现 % 条金额或币种不合法的交易', violation_count;
  end if;

  select count(*) into violation_count
  from (
    select transfer_group_id
    from public.transactions
    where transfer_group_id is not null
    group by transfer_group_id
    having count(*) <> 2
       or count(*) filter (where type = 'transfer_in') <> 1
       or count(*) filter (where type = 'transfer_out') <> 1
       or min(amount) <> max(amount)
       or min(currency) <> max(currency)
       or count(distinct (is_void, voided_at is null)) <> 1
  ) invalid_transfer_group;
  if violation_count > 0 then
    raise exception '发现 % 个不完整或不一致的转账组', violation_count;
  end if;

  select count(*) into violation_count
  from public.account_balances
  where balance < 0;
  if violation_count > 0 then
    raise exception '发现 % 个负余额账户', violation_count;
  end if;

  select count(*) into violation_count
  from public.accounts account_row
  left join public.account_balances balance_row on balance_row.account_id = account_row.id
  where account_row.is_active = false
    and coalesce(balance_row.balance, 0) <> 0;
  if violation_count > 0 then
    raise exception '发现 % 个非零余额的已关闭账户', violation_count;
  end if;
end
$$;

-- COPY runs in replica mode, so verify investment references explicitly.
do $$
declare
  plan public.investment_plan;
begin
  select * into strict plan from public.investment_plan;
  if not exists (select from investment.restore_guard) then
    raise exception '未冻结恢复副本的投资调度';
  end if;
  if exists (
    select from public.investment_accounts a
    left join public.app_users u on u.id = a.child_id
    where plan.state = 'disabled' or u.id is null or u.role <> 'child' or not u.is_active
       or a.opened_at <> greatest(plan.enabled_at, u.created_at)
       or not exists (select from pg_timezone_names z where z.name = a.timezone)
  ) or (plan.state <> 'disabled' and exists (
    select from public.app_users u where u.role = 'child' and u.is_active
    and not exists (select from public.investment_accounts a where a.child_id = u.id)
  )) then
    raise exception '投资账户与计划或孩子不一致';
  end if;
  if exists (
    select from public.investment_entries e
    left join public.investment_accounts a using (child_id)
    where a.child_id is null or e.period <> a.period
       or e.family_day < (a.opened_at at time zone a.timezone)::date
       or e.due_at <> investment.due_time(a.opened_at, a.timezone, e.family_day)
  ) or exists (
    select from public.investment_entries e join public.investment_accounts a using (child_id)
    group by a.child_id
    having count(*) <> max(e.family_day) - (a.opened_at at time zone a.timezone)::date + 1
  ) then
    raise exception '投资赠予日期不连续或归属错误';
  end if;
end
$$;

do $$
begin
  if exists (
    select from public.investment_entries e
    left join public.investment_quotes q on q.round_id = e.quote_round
    where e.quote_round is not null and (q.round_id is null or q.published_at < e.due_at
      or e.shares <> investment.units(e.amount_usd, q.answer))
  ) then
    raise exception '投资成交缺少有效报价或份额不一致';
  end if;
end
$$;
