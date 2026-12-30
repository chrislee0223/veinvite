-- VeInvite: a B3TR to VOT3 conversion counts anywhere inside the same mission try,
-- also when it was made before the first dApp reward. Unchanged: at least one dApp
-- must be recorded, the conversion must lie inside the try, and the vote must follow it.
-- Runs as one piece. A second run stops with ALREADY_INSTALLED and changes nothing.
-- No member record is changed here.
-- No quoted text spans two lines, so blanks that an editor adds while pasting do no harm.
begin;
set local lock_timeout = '8s';
set local statement_timeout = '60s';

do $$
declare e record; body text; n integer := 0;
begin
  if exists (select from pg_proc p where p.oid =
      'public.enforce_invitation_execution_order()'::regprocedure
      and obj_description(p.oid,'pg_proc') = 'conversion_anywhere_in_try_v1') then
    raise exception 'ALREADY_INSTALLED: nothing was changed';
  end if;
  for e in select * from (values
    ('public.validate_mission_attempt_event_v1()', 'e0c9a32ac480a0eca51f0d88e09c7eb2', 'e956f6652dbab4d91778054ab396cf28',
     E'    IF NOT FOUND OR\n       (new.block_number,new.tx_index,new.clause_index) <=\n       (first_dapp.block_number,first_dapp.tx_index,first_dapp.clause_index) THEN\n',
     E'    IF NOT FOUND THEN\n'),
    ('public.record_mission_two_round_resolution_v1(text,text,bigint,bigint,bigint,bigint,bigint,bigint,jsonb)', 'f784521a8833dbc67718a96e07d49620', '648ebf39c80162e5a3d0ab0dbcd26b97',
     E'  SELECT * INTO first_app FROM jsonb_to_recordset(normalized) AS x(event_type text,block_number bigint,tx_index integer,clause_index integer)\n    WHERE event_type=''DAPP_REWARD'' ORDER BY block_number,tx_index,clause_index LIMIT 1;\n  SELECT * INTO conversion FROM jsonb_to_recordset(normalized) AS x(event_type text,block_number bigint,tx_index integer,clause_index integer)\n    WHERE event_type=''VOT3_CONVERSION'';\n  IF (conversion.block_number,conversion.tx_index,conversion.clause_index)<=(first_app.block_number,first_app.tx_index,first_app.clause_index)\n  THEN RAISE EXCEPTION ''MISSION_RESOLUTION_CONVERSION_ORDER''; END IF;\n',
     E'  SELECT * INTO conversion FROM jsonb_to_recordset(normalized) AS x(event_type text,block_number bigint,tx_index integer,clause_index integer)\n    WHERE event_type=''VOT3_CONVERSION'';\n'),
    ('public.enforce_invitation_execution_order()', '4f03f737b155fbd4c48efdc3fa21e66a', '9dfa83f1880b452381497238217130f2',
     E'          and r.clause_index is not null\n          and (\n            r.block_number < c.block_number\n            or (\n              r.block_number = c.block_number\n              and (\n                r.tx_index < c.tx_index\n                or (\n                  r.tx_index = c.tx_index\n                  and r.clause_index < c.clause_index\n                )\n              )\n            )\n          )\n',
     E'          and r.clause_index is not null\n'),
    ('public.sync_invitation_reward_eligibility()', '4e079fe6fadd0b5a90ec79a072fb5393', 'f492a8c3e5015dee72410d4324c2ff69',
     E'            and r.block_number >= new.activation_block\n            and r.block_number <= c.block_number\n',
     E'            and r.block_number >= new.activation_block\n')
  ) v(fn, expected, result, old_text, new_text)
  loop
    if (select md5(prosrc) from pg_proc where oid = e.fn::regprocedure) is distinct from e.expected then
      raise exception 'UNEXPECTED_VERSION %: nothing was changed', e.fn;
    end if;
    body := pg_get_functiondef(e.fn::regprocedure);
    if (length(body) - length(replace(body, e.old_text, ''))) <> length(e.old_text) then
      raise exception 'UNEXPECTED_TEXT %: nothing was changed', e.fn;
    end if;
    execute replace(body, e.old_text, e.new_text);
    if (select md5(prosrc) from pg_proc where oid = e.fn::regprocedure) is distinct from e.result then
      raise exception 'UNEXPECTED_RESULT %: nothing was changed', e.fn;
    end if;
    n := n + 1;
  end loop;
  if n <> 4 then raise exception 'INCOMPLETE: nothing was changed'; end if;
end $$;
comment on function public.enforce_invitation_execution_order() is 'conversion_anywhere_in_try_v1';
commit;

select count(*) as changed_functions from pg_proc p
where p.proname in ('validate_mission_attempt_event_v1','record_mission_two_round_resolution_v1',
    'enforce_invitation_execution_order','sync_invitation_reward_eligibility')
  and p.prosrc not like '%CONVERSION_ORDER%' and p.prosrc not like '%(first_dapp.block_number%'
  and p.prosrc not like '%r.block_number < c.block_number%' and p.prosrc not like '%r.block_number <= c.block_number%';
