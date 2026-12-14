with bounds as (
  select floor(extract(epoch from now())/60)::bigint as stop,
         (select min(slot) from spy_watch.samples) as first_slot
), window_bounds as (
  select greatest(stop - :days * 1440, first_slot) as start, stop from bounds
), checks as (
  select s.slot, health->>'reason' reason, (health->>'down')::boolean alarm,
    data#>>'{rest,error}' is null and data#>>'{rest,price}' is not null as rest_ok,
    extract(epoch from finished)-(data#>>'{dex,pools,0,at}')::bigint between -5 and 300 as a,
    extract(epoch from finished)-(data#>>'{dex,pools,1,at}')::bigint between -5 and 300 as b,
    alerts->>'worker'='disabled' and alerts->>'market'='disabled' as disabled,
    coalesce(alerts->>'worker','') <> 'sent' or coalesce(alerts->>'market','') <> 'sent' as unsent
  from spy_watch.samples s, window_bounds w where s.slot>=w.start and s.slot<w.stop
), summary as (
  select count(*) samples, count(*) filter(where reason='ok') healthy,
    count(*) filter(where reason='closed') closed,
    count(*) filter(where alarm) alarm_minutes,
    count(*) filter(where disabled) disabled, count(*) filter(where unsent and disabled is not true) unsent,
    count(*) filter(where reason='dex' and rest_ok and a and b is not true) only_a,
    count(*) filter(where reason='dex' and rest_ok and b and a is not true) only_b,
    (select jsonb_object_agg(reason,n) from (
      select reason,count(*) n from checks where reason not in ('ok','closed') group by reason
    ) r) issues
  from checks
), changes as (
  select e.slot, health->>'reason' reason, (health->>'down')::boolean alarm,
    (health->>'down')::boolean is distinct from lag((health->>'down')::boolean,1,false)
       over(order by slot) as changed
  from spy_watch.events e
), incidents as (
  select slot, reason, alarm, lead(slot) over(order by slot) as recovered
  from changes where changed
), latest as (
  select finished, health, alerts, data#>>'{reference,usd}' price, data#>>'{reference,source}' source,
    floor(extract(epoch from now()-finished))::int age
  from spy_watch.samples order by slot desc limit 1
)
select w.*,summary.*, (select to_jsonb(l) from latest l) as latest,
  (select count(*) from incidents where alarm and slot>=w.start and slot<w.stop) as alarms,
  (select jsonb_build_object('slot',slot,'reason',reason,'end',recovered)
    from incidents where alarm and slot<w.stop and (recovered is null or recovered>w.start)
    order by slot desc limit 1) as last_alarm
from window_bounds w cross join summary;
