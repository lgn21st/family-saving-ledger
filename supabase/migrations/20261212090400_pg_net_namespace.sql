-- pg_net cannot be relocated with ALTER EXTENSION. Preserve its response
-- history and sequence within one transaction. Never discard pending work.
do $$
declare
  installed text;
  previous_id bigint;
  was_called boolean;
begin
  select extversion into installed from pg_extension
    where extname='pg_net' and extnamespace='public'::regnamespace;
  if installed is null then return; end if;
  perform set_config('lock_timeout','2s',true);
  lock table net.http_request_queue, net._http_response in access exclusive mode;
  if exists(select from net.http_request_queue) then
    raise exception 'pg_net still has pending requests';
  end if;
  create temporary table retained_net_responses on commit drop as table net._http_response;
  select last_value,is_called into strict previous_id,was_called from net.http_request_queue_id_seq;
  drop extension pg_net restrict;
  execute format('create extension pg_net with schema extensions version %L',installed);
  insert into net._http_response select * from retained_net_responses;
  perform setval('net.http_request_queue_id_seq',previous_id,was_called);
  if (select count(*) from retained_net_responses) <> (select count(*) from net._http_response)
     or not exists(select from pg_extension where extname='pg_net' and extnamespace='extensions'::regnamespace)
     or not exists(select from net.http_request_queue_id_seq where last_value=previous_id and is_called=was_called)
     or not has_function_privilege('postgres','net.http_post(text,jsonb,jsonb,jsonb,integer)','execute')
  then raise exception 'pg_net validation failed'; end if;
end $$;
