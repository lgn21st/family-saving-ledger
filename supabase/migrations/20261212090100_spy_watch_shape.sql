-- Normalize initial deployment samples without discarding their original values.
update spy_watch.samples set data=(data #>> '{}')::jsonb, health=(health #>> '{}')::jsonb,
  alerts=(alerts #>> '{}')::jsonb where jsonb_typeof(data)='string';
update spy_watch.events set health=(health #>> '{}')::jsonb where jsonb_typeof(health)='string';
alter table spy_watch.samples add constraint watch_objects check(
  jsonb_typeof(data)='object' and jsonb_typeof(health)='object' and jsonb_typeof(alerts)='object'
);
alter table spy_watch.events add constraint event_object check(jsonb_typeof(health)='object');
