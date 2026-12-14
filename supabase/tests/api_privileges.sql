do $test$
declare
  actor uuid := gen_random_uuid();
  child uuid;
  a uuid;
  b uuid;
  entry uuid;
  movement uuid;
  role_name text;
  relation_name text;
  function_name text;
begin
  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    foreach relation_name in array array[
      'public.app_users',
      'public.accounts',
      'public.transactions',
      'public.interest_log',
      'public.settings',
      'public.account_balances'
    ] loop
      if not has_table_privilege(role_name, relation_name, 'SELECT') then
        raise exception '% lacks SELECT on %', role_name, relation_name;
      end if;
    end loop;

    foreach function_name in array array[
      'public.apply_transaction(uuid,text,numeric,text,uuid,uuid)',
      'public.transfer_between_accounts(uuid,uuid,numeric,text,uuid,uuid)',
      'public.void_transaction(uuid,uuid)',
      'public.update_transaction_note(uuid,text,integer,uuid)',
      'public.close_account(uuid,uuid)',
      'public.archive_child(uuid,uuid)',
      'public.create_child(text,text,text,uuid)',
      'public.update_child_name(uuid,text,uuid)',
      'public.create_account(text,text,uuid,uuid)',
      'public.update_account_name(uuid,text,uuid)',
      'public.get_account_balance(uuid)',
      'public.get_balance_before_date(uuid,timestamp with time zone)',
      'public.is_active_parent(uuid)'
    ] loop
      if not has_function_privilege(role_name, function_name, 'EXECUTE') then
        raise exception '% lacks EXECUTE on %', role_name, function_name;
      end if;
    end loop;
  end loop;

  if has_function_privilege(
    'anon',
    'public.run_monthly_interest()',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.run_monthly_interest()',
    'EXECUTE'
  ) or has_function_privilege(
    'anon',
    'public.run_monthly_interest_impl()',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.run_monthly_interest_impl()',
    'EXECUTE'
  ) then
    raise exception 'Monthly interest settlement is exposed to API roles';
  end if;

  insert into public.app_users(id,name,role,pin) values(actor,'权限测试','parent','8156');
  foreach role_name in array array['anon','authenticated'] loop
    execute format('set local role %I',role_name);
    perform 1 from public.account_balances limit 0;
    if has_table_privilege('public.settings','UPDATE') or has_table_privilege('public.interest_log','INSERT')
      or has_column_privilege('public.transactions','amount','UPDATE')
      or has_column_privilege('public.app_users','role','UPDATE')
      or has_table_privilege('public.accounts','TRUNCATE') then raise exception 'excess API grants'; end if;
    begin
      insert into public.app_users(name,role,pin) values('invalid','parent','1892');
      raise exception 'unexpected parent creation';
    exception when insufficient_privilege then null;
    end;
    child := public.create_child('测试','5149','child-1',actor);
    a := public.create_account('甲','SGD',child,actor);
    b := public.create_account('乙','SGD',child,actor);
    perform public.update_child_name(child,'更名',actor);
    perform public.update_account_name(a,'新账户',actor);
    entry := (public.apply_transaction(a,'deposit',20,null,actor,gen_random_uuid())).id;
    perform public.update_transaction_note(entry,'测试',0,actor);
    select id into movement from public.transfer_between_accounts(a,b,5,null,actor,gen_random_uuid()) limit 1;
    if public.get_account_balance(b)<>5 or public.get_balance_before_date(a,now()+interval '1 minute')<>15
      then raise exception 'unexpected balance'; end if;
    perform public.void_transaction(movement,actor);
    perform public.void_transaction(entry,actor);
    perform public.close_account(b,actor);
    perform public.archive_child(child,actor);
    execute 'reset role';
  end loop;

  raise exception 'API_PRIVILEGE_TESTS_PASSED';
end;
$test$;
