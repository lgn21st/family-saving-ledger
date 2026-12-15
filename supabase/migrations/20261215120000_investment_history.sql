-- One indexed last mark per family day, even when minute quotes span years.
create index investment_quote_time on public.investment_quotes(published_at desc, round_id desc);

create function public.read_investment_history(p_actor_id uuid, p_child_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  summary jsonb := public.read_investment(p_actor_id,p_child_id);
  zone text := summary->>'timezone';
  today date := (statement_timestamp() at time zone zone)::date;
  history jsonb;
begin
  if summary is null then return null; end if;
  with entries as materialized (
    select e.*, q.answer, q.published_at,
      coalesce((t.created_at at time zone zone)::date,e.family_day) as entered,
      (q.published_at at time zone zone)::date as filled
    from public.investment_entries e
    left join public.investment_quotes q on q.round_id=e.quote_round
    left join public.transactions t on t.id=e.transaction_id
    where e.child_id=p_child_id
  ), periods as (
    select period,min(entered) first_day,
      coalesce(max(entered) filter(where source='payout'),today) last_day,
      max(quote_round) filter(where source='payout') exit_round
    from entries group by period
  ), changes as (
    select period,entered as day,amount_usd principal,0 invested,0 units
    from entries where source<>'payout'
    union all
    select period,greatest(entered,filled),0,amount_usd,shares
    from entries where source<>'payout' and filled is not null
  ), daily as (
    select p.period,p.first_day+n as day,
      case when p.first_day+n=p.last_day then p.exit_round end exit_round,
      sum(sum(c.principal)) over w principal, sum(sum(c.invested)) over w invested,
      sum(sum(c.units)) over w units
    from periods p cross join lateral generate_series(0,p.last_day-p.first_day) n
    left join changes c on c.period=p.period and c.day=p.first_day+n
    group by p.period,p.first_day+n,p.last_day,p.exit_round
    window w as (partition by p.period order by p.first_day+n)
  ), marks as (
    select d.*, coalesce(exit_price.answer,latest.answer) answer
    from daily d left join public.investment_quotes exit_price on exit_price.round_id=d.exit_round
    left join lateral (
      select answer from public.investment_quotes
      where published_at < ((d.day+1)::timestamp at time zone zone)
      order by published_at desc,round_id desc limit 1
    ) latest on d.units>0
  )
  select jsonb_build_object(
    'today',today,'more',false,
    'rows',coalesce((select jsonb_agg(jsonb_build_object(
      'day',family_day,'period',period,'amount',amount_usd,'shares',shares::text,
      'published',published_at,'price',(answer*1e-8)::text
    ) order by family_day desc) from entries where source='gift'),'[]'),
    'trend',coalesce((select jsonb_agg(jsonb_build_object(
      'day',day,'period',period,'principal',principal,
      'total',principal-invested+case when units=0 then 0 else round(units*answer*1e-8,2) end
    ) order by period,day) from marks),'[]')
  ) into history;
  return summary || history;
end $$;
revoke all on function public.read_investment_history(uuid,uuid) from public;
grant execute on function public.read_investment_history(uuid,uuid) to anon,authenticated,service_role;
