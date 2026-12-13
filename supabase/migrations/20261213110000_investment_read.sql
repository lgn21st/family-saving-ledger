-- Same trusted-family actor model as the ledger RPCs. No direct table grants.
create or replace function public.read_investment(p_actor_id uuid, p_child_id uuid, p_before date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if not exists (
    select from public.app_users where id = p_actor_id and is_active
      and (role = 'parent' or (role = 'child' and id = p_child_id))
  ) then
    raise exception 'Investment access denied' using errcode = '42501';
  end if;

  with page as (
    select e.family_day, e.amount_usd, e.shares, q.published_at, q.answer
    from public.investment_entries e
    join public.investment_accounts a using (child_id, period)
    left join public.investment_quotes q on q.round_id = e.quote_round
    where e.child_id = p_child_id and (p_before is null or e.family_day < p_before)
    order by e.family_day desc limit 11
  ), visible as (
    select * from page order by family_day desc limit 10
  )
  select jsonb_build_object(
    'childId', p.child_id, 'period', p.period, 'timezone', a.timezone,
    'paused', plan.state = 'paused', 'pending', p.pending_usd,
    'family', contributions.family, 'personal', p.invested_usd - contributions.family,
    'monthInvested', contributions.month_invested,
    'invested', p.invested_usd, 'shares', p.shares::text,
    'value', p.value_usd, 'profit', p.profit_usd,
    'price', p.price_usd::text, 'published', p.published_at,
    'previousPrice', p.published_at is not null and (
      not investment.week_open(statement_timestamp()) or
      statement_timestamp() - p.published_at > interval '24 hours'),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'day', family_day, 'amount', amount_usd, 'shares', shares::text,
      'published', published_at, 'price', (answer * 1e-8)::text
    ) order by family_day desc) from visible), '[]'::jsonb),
    'more', (select count(*) > 10 from page)
  ) into result
  from investment.positions p join public.investment_accounts a using (child_id)
  join public.app_users u on u.id = p.child_id and u.role = 'child' and u.is_active
  cross join lateral (
    select coalesce(sum(e.amount_usd) filter (where e.source = 'gift'), 0) family,
      coalesce(sum(e.amount_usd) filter (where
        date_trunc('month', q.published_at at time zone a.timezone) =
        date_trunc('month', statement_timestamp() at time zone a.timezone)), 0) month_invested
    from public.investment_entries e join public.investment_quotes q on q.round_id = e.quote_round
    where e.child_id = p.child_id and e.period = p.period
  ) contributions
  cross join public.investment_plan plan
  where p.child_id = p_child_id and plan.state <> 'disabled';
  return result;
end;
$$;
revoke all on function public.read_investment(uuid,uuid,date) from public;
grant execute on function public.read_investment(uuid,uuid,date) to anon, authenticated, service_role;
