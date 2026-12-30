-- Recognised friends and the leaderboard: one read-only query, one compact JSON row.
-- Run on Production (upfjvkidaqtnbmmnhupz). Guide: docs/OPERATOR_QUICK_LOOKUP.md
-- recognised: [friend, inviter, round of the finishing vote, rounds from 131 on in which the friend was active]
-- leaderboard_total: [rank, wallet, B3TR, friends, active]; leaderboard_this_round: [rank, wallet, new friends, active]
SELECT jsonb_build_object(
  'recognised', (SELECT jsonb_agg(jsonb_build_array(lower(q.child_wallet), lower(q.sponsor_wallet), i.vote_round_id,
      (SELECT coalesce(jsonb_agg(a.round_id ORDER BY a.round_id), '[]') FROM veinvite_five_level.live_activity_v2 a
        WHERE a.network = q.network AND a.wallet = lower(q.child_wallet) AND a.active)) ORDER BY i.vote_round_id, q.child_wallet)
    FROM public.network_qualified_referral_relationships q
    JOIN public.invitations i ON i.id = q.source_invitation_id
    WHERE q.network = 'mainnet'),
  'leaderboard_total', (SELECT jsonb_agg(jsonb_build_array(r->'rank', r->'id', round((r->>'total')::numeric / 1e18, 2), r->'invited', r->'active'))
    FROM jsonb_array_elements(public.multilevel_preview_ranks_v2('mainnet', false, true, 'total', 0)->'rows') r),
  'leaderboard_this_round', (SELECT jsonb_agg(jsonb_build_array(r->'rank', r->'id', r->'invited', r->'active'))
    FROM jsonb_array_elements(public.multilevel_preview_ranks_v2('mainnet', false, false, 'invited', 0)->'rows') r)
) AS people;
