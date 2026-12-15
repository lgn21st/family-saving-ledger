with bounds as (
  select floor(extract(epoch from now())/60)::bigint as stop
), samples as (
  select slot, finished, health, data->'rest' r, data->'dex' d,
    to_timestamp(slot*60) at time zone 'America/New_York' as ny
  from spy_watch.samples, bounds
  where slot >= stop - :days * 1440 and slot < stop
), prices as (
  select *, (r->>'generated')::timestamptz published,
    (r->>'bid')::numeric bid, (r->>'ask')::numeric ask
  from samples where ny::time >= time '09:30' and ny::time < time '16:00'
)
select (select min(slot) from spy_watch.samples) as first_slot,
  stop, coalesce((select json_agg(json_build_array(slot,
    case when r @> '{"error":null}' and d @> '{"paused":false}'
      and d->>'error' is null and floor(extract(epoch from finished)/60)=slot
      and published between finished-interval '60 seconds' and finished
      and bid>0 and ask>=bid and ask<'Infinity'::numeric and ask<=bid*1.002
      then round((bid+ask)/2,8) end,
    extract(epoch from published),
    case when coalesce(health->>'diagnostic',health->>'reason')='ok' and health @> '{"down":false}' and d @> '{"valid":true}'
      and jsonb_array_length(d->'pools')=2 and (d->>'height')::bigint>0 then 'pass'
      else coalesce(health->>'diagnostic',health->>'reason') end
  ) order by slot) from prices), '[]') as minutes
from bounds
