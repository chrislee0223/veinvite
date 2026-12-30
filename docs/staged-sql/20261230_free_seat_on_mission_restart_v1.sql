-- VeInvite: when an unfinished mission restarts, its place among the inviter's two is given back.
-- The invitation itself stays: the friend can come back, finish, and still count for the inviter.
-- Runs as one piece. A second run stops with ALREADY_INSTALLED and changes nothing.
begin;
set local lock_timeout = '8s';
set local statement_timeout = '60s';

do $$ begin
  if exists (select from pg_attribute where attrelid = 'public.invitations'::regclass
      and attname = 'seat_freed_at' and not attisdropped) then
    raise exception 'ALREADY_INSTALLED: nothing was changed';
  end if;
end $$;

lock table public.invitations in access exclusive mode;
alter table public.invitations add column seat_freed_at timestamptz;
comment on column public.invitations.seat_freed_at is
  'Set when the mission restarted unfinished. The invitation goes on without holding one of the two places.';

-- Two places per inviter, counted without the invitations that gave theirs back.
drop index public.invitations_one_active_per_inviter_slot;
create unique index invitations_one_active_per_inviter_slot on public.invitations
  using btree (lower(inviter_wallet), invite_slot)
  where seat_freed_at is null and (
    status = 'PENDING_ACCEPTANCE'
    or (status in ('ACTIVATING','UNDER_REVIEW') and eligibility_check_id is not null
      and activation_network is not null and sybil_status <> 'BLOCKED')
    or (status = 'COMPLETED' and eligibility_check_id is not null
      and activation_network is not null and sybil_status <> 'BLOCKED' and slot_released_at is null));

-- The live functions keep their exact text apart from the added condition. Any other text stops the file.
do $$
declare
  e record; body text; opts text[];
begin
  for e in select * from (values
    ('public.claim_permanent_referral_with_entry_proof(text,text,text,text,bigint,text,text,jsonb)',
     'and i.invite_slot = s.slot',
     'and i.invite_slot = s.slot and i.seat_freed_at is null'),
    ('public.prevent_released_v2_blocked_slot_reactivation()',
     'and i.invite_slot = old.invite_slot',
     'and i.invite_slot = old.invite_slot and i.seat_freed_at is null and old.seat_freed_at is null'),
    ('public.reinstate_sybil_v2_invitee_restriction(uuid,text,text,text)',
     'and i.invite_slot = v_invitation.invite_slot',
     'and i.invite_slot = v_invitation.invite_slot and i.seat_freed_at is null and v_invitation.seat_freed_at is null'),
    ('public.undo_sybil_auto_rule(text,text,text)',
     'and o.invite_slot = v.s and',
     'and o.invite_slot = v.s and o.seat_freed_at is null and i.seat_freed_at is null and')
  ) v(fn, old_text, new_text) loop
    body := pg_get_functiondef(e.fn::regprocedure);
    if (length(body) - length(replace(body, e.old_text, ''))) <> length(e.old_text) then
      raise exception 'UNEXPECTED_FUNCTION %: nothing was changed', e.fn;
    end if;
    execute replace(body, e.old_text, e.new_text);
  end loop;

  select reloptions into opts from pg_class where oid = 'public.operator_sybil_v2_active_invitee_restrictions'::regclass;
  body := pg_get_viewdef('public.operator_sybil_v2_active_invitee_restrictions'::regclass);
  if opts is distinct from array['security_invoker=true']
     or (length(body) - length(replace(body, '(replacement.invite_slot = i.invite_slot)', ''))) <> length('(replacement.invite_slot = i.invite_slot)') then
    raise exception 'UNEXPECTED_VIEW: nothing was changed';
  end if;
  execute 'create or replace view public.operator_sybil_v2_active_invitee_restrictions with (security_invoker=true) as '
    || replace(body, '(replacement.invite_slot = i.invite_slot)',
      '(replacement.invite_slot = i.invite_slot) AND (replacement.seat_freed_at IS NULL) AND (i.seat_freed_at IS NULL)');
end $$;

-- A new attempt exists only after the chain proved that the last period ended unfinished,
-- so a vote that is still being checked never costs anyone the place.
create function public.free_seat_on_mission_restart_v1() returns trigger
language plpgsql security definer set search_path to 'pg_catalog', 'public' as $$
begin
  update public.invitations set seat_freed_at = clock_timestamp()
    where id = new.invitation_id and seat_freed_at is null
      and status = 'ACTIVATING' and slot_released_at is null;
  return null;
end $$;
revoke all on function public.free_seat_on_mission_restart_v1() from public, anon, authenticated;
create trigger free_seat_on_mission_restart_v1
  after insert on reward_admission_bridge.mission_retry_attempts_v1
  for each row execute function public.free_seat_on_mission_restart_v1();

-- Missions that already restarted at least once.
update public.invitations i set seat_freed_at = clock_timestamp()
  where i.status = 'ACTIVATING' and i.slot_released_at is null
    and exists (select from reward_admission_bridge.mission_retry_attempts_v1 a where a.invitation_id = i.id);

commit;

select count(*) filter (where seat_freed_at is not null) as places_given_back,
  count(*) filter (where status = 'ACTIVATING' and invitee_wallet is not null
    and slot_released_at is null and seat_freed_at is null) as still_holding
from public.invitations;
