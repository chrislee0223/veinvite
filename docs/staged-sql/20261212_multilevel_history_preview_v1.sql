-- Staging only. Read original invitation and successful retry in one snapshot.
BEGIN;
CREATE FUNCTION public.multilevel_preview_mission_history_v1(
  p_network text,p_wallet text,p_code text,p_dapp_round bigint,p_vote_round bigint
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object(
    'originalBlock',i.activation_block,'originalStart',i.activated_at,
    'hasPriorSuccess',EXISTS(
      SELECT 1 FROM public.invitations other
      WHERE other.activation_network=p_network AND other.invitee_wallet=p_wallet
        AND other.id<>i.id AND (other.status='COMPLETED' OR other.reward_status='PAID')
    ),
    'retryBlock',(
      SELECT t.attempt_start_block FROM reward_admission_bridge.mission_retry_attempts_v1 t
      WHERE t.invitation_id=i.id AND t.network=p_network AND t.invite_code=i.invite_code
        AND t.dapp_round_id=p_dapp_round AND t.vote_round_id=p_vote_round
        AND t.state='FINISHED' AND t.completed_at IS NOT NULL AND t.entered_at>=i.activated_at
        AND t.attempt_start_block BETWEEN t.round_start_block AND t.round_end_block
        AND i.apps_completed_block BETWEEN t.attempt_start_block AND t.round_end_block
        AND i.vote_completed_block BETWEEN t.vote_window_start_block AND t.vote_window_end_block
    )
  )
  FROM public.invitations i
  WHERE p_network IN ('testnet','testnet-staging') AND i.activation_network=p_network
    AND i.invitee_wallet=p_wallet AND i.invite_code=p_code AND i.status='COMPLETED'
    AND i.vote_round_id=p_vote_round AND p_vote_round=p_dapp_round+1;
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_mission_history_v1(text,text,text,bigint,bigint)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_mission_history_v1(text,text,text,bigint,bigint)
  TO service_role;
COMMIT;
