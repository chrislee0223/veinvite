-- Country ranking: the active users of a country are invited people only, like its new users and the total on top.
-- One expression of one read-only function changes. No reward, payment, member record or access changes.
-- Runs as one piece and is safe to run twice.
begin;
set local lock_timeout = '8s';
set local statement_timeout = '30s';

do $$
declare
  target constant regprocedure := 'public.multilevel_preview_ranks_v2(text,boolean,boolean,text,integer)'::regprocedure;
  wanted constant text := 'count(*) FILTER(WHERE inviter IS NOT NULL AND CASE WHEN p_all THEN ever_active ELSE current_active END)';
  before constant text := 'count(*) FILTER(WHERE CASE WHEN p_all THEN ever_active ELSE current_active END)';
  source text := pg_get_functiondef(target);
begin
  if position(wanted in source) = 0 then
    if (length(source) - length(replace(source, before, ''))) / length(before) <> 1 then
      raise exception 'UNEXPECTED_FUNCTION: nothing was changed';
    end if;
    execute replace(source, before, wanted);
  end if;
end;
$$;
commit;

select 'DONE' as result, position('WHERE inviter IS NOT NULL AND CASE' in
  pg_get_functiondef('public.multilevel_preview_ranks_v2(text,boolean,boolean,text,integer)'::regprocedure)) > 0 as invited_only;
