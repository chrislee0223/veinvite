# Sybil v2.18

The prior once-per-day incoming transfer scan could finish after the reward. Long-term subject follow-up also relied on WATCH, a retired decision. Mainnet now reads finalized funding at the effective completion block. A partial result cannot issue a new clearance. A peer who joins later can trigger a fresh evaluation, and a stale authorization cannot advance through the payment queue.

An account funding both assets for at least three invitees requires review. A shared gas source also requires at least three invitees, two inviters and three nearby conversion or vote blocks within 90 blocks of the subject. Neither signal alone authorizes a new automatic ban. Existing independently verified preclaim restriction rules still run.

The production reconcile job follows settled invitees from the vote through 259200 blocks after payout, with 30 blocks of lookahead. The SQL rule checks a sliding 30-minute interval, three distinct signers, three distinct token transactions, further VTHO transactions within five minutes to the same plain address, common gas funding and a direct inviter relationship with the receiver inside the group. Anonymous destinations and inviter-only convergence do not establish an invitee violation. Two inviters sharing a first outbound destination within 720 blocks of their respective payouts generate a separate review. Evidence predating rollout can inform a new review but cannot trigger a retroactive action.

Automatic decisions serialize against historical review, restrict only the proven invitee and use the existing notification, invalidation and recovery authorities. A system actor is recorded explicitly with a null human wallet. Reinstatement uses the existing historical RPC. An unconsumed recovery reverses and a consumed recovery requires review. Paid records are immutable. No new transfer or inviter restriction is issued.

## Operations

Check operator_sybil_v218_review using the service role. Resolve a genuine violation through the historical referral review. Dismiss an individual finding by recording the exact code, evidence key, authenticated operator wallet and reason in sybil_v218_review_decisions. Never infer wallet ownership from nationality or service usage. Setting automatic_returns to false in sybil_v218_rollout keeps the review queue active. Do not reset started_at or delete evidence during rollback.

## Checks

Run node --experimental-strip-types --test tests/reward-sybil-v218-gate.test.mjs. In a disposable QA database, replace the marked line in tests/sql/sybil-v218-qa.sql.in with the two migrations in version order, replacing public. with check218. in those migrations only. The fixture uses empty copies of tables and rolls back. It tests deadline, actor, scope, duplicate execution and appeal handling. A separate QA rehearsal used the recovery procedures and synthetic receipt amounts to check exact accounting and reversal.

The retrospective funding replay had complete data for 75 of 170 accepted referrals. It flagged 26 of 41 invalidated paid cases and none of eight still recognized. This uses full peer history, not just the evidence visible when each payment was made. It cannot measure the accuracy of future decisions.
