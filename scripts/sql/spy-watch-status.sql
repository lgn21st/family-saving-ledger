with latest as (select * from spy_watch.samples order by slot desc limit 1)
select now()-finished as age, health, alerts, data->'reference' as diagnostic_only,
  data#>>'{rest,generated}' as rest_generated,
  data#>>'{dex,height}' as block, data#>>'{dex,usd}' as usdg,
  (select data->'oracle' from spy_watch.samples where data->>'oracle' is not null
    order by slot desc limit 1) as last_oracle,
  (select jsonb_build_object('samples',count(*),'missing_between',max(slot)-min(slot)+1-count(*),
    'rest',count(data#>>'{rest,price}'),'both_pools',count(data#>>'{dex,pools,1,price}'),
    'alarm_minutes',count(*) filter(where health->>'down'='true'))
    from spy_watch.samples where finished>now()-interval '24 hours') as last_day
from latest;
