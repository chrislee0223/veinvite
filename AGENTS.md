# VeInvite development instructions

Read the current code, live schema and latest verified release before making changes. This repository, not a prior chat or a draft PR, is the authoritative implementation reference. Check open PRs and existing automation ownership before editing; never duplicate or overwrite another in-progress change.

## Owner's engineering principles

- Natural-language feature requests are sufficient. Derive affected subsystems, edge cases and tests without requiring the owner to specify technical implementation. Continue delivering new features; stability is not a reason to freeze feature development.
- Correct root causes in existing code; prefer shared canonical logic, remove demonstrably redundant paths and do not add monitoring/recovery mechanisms as a substitute. Do not remove active safety checks just to simplify.
- Preserve approved business rules, network isolation, wallet authentication, Sybil protections, exact decimal-string Wei, and historical immutable financial records. No live test claims, fake success, forced PAID or duplicate transfer. Confirm actual user-facing behavior independently of green cron logs.
- Before changing behavior, map inputs, authority, downstream consumers, caches and state transitions. Use current deployed state and actual evidence to distinguish external chain delay from application error.
- Performance changes require measured evidence (recent query/runtime data and representative tests); cumulative statistics are not per-minute rates. Do not optimize by disabling correctness, security or active processing.

## Cross-feature impact checklist

| Domain | Source/authority to inspect | Consumers to verify |
| --- | --- | --- |
| Mission lifecycle/retry | `invitations`, `reward_admission_bridge.mission_retry_attempts_v1`, effective funding reader, canonical chain evidence | Progress, expiry/reset, Sybil, reward reservation, forecast counts, history |
| Eligibility/security | Current Sybil assessment and canonical mission proof; server wallet session | Reservation/Claim, slot release, alert/history, recovery, ranking exclusions |
| Reward pricing | Current rolling window/legacy policy, exact membership, outstanding liability and immutable queue/reservation | Forecast and first paint, Claim amount, X obligation, admin/financial reports |
| Claim/transfer/settlement | Existing queue, submission journal, canonical successful transfer evidence, final settlement and receipts | Wallet feedback, notifications, payout state, X participation, leaderboard |
| X promotion | Enrollment policy and authoritative split/obligation; finalized receipt before additional payout | Base amount, bonuses, notices and financial audit |
| Public presentation | `publicElasticForecastReader.ts`, first paint/API shared reader, model/cache version; leaderboard RPC | Mobile/browser/locales, stale vs current, correct protected vs free capacity, no private data exposure |
| Automation | Existing `vercel.json` cron and queue paths; job state and locks | No overlapping writers, no extra polling or duplicate jobs unless evidence warrants |

For reward changes, check first completion, incomplete and expired/restarted attempts, overlapping rounds, late entrants, CLEAR/REVIEW/BLOCKED, zero/insufficient/top-up funds, simultaneous claims, retries, canonical transfer before full finality, finalized receipt, X legacy/withheld policies, cache consistency, historical and new rounds. The finality gate for immutable accounting must not be confused with the earlier verified transfer UX. Test successful and failing flows; never weaken gates to pass a test.

## Release discipline

Use small coherent changes, existing regression suites and SQL integration tests for financial/schema changes. Verify exact production target and migration history. Stage and rehearse DB changes before applying; apply only reviewed compatible migrations. Require CI on the exact head, relevant browser/multilingual tests, then actual Vercel production alias and endpoint checks. For each change, document the root cause, affected consumers, test evidence, deployment and remaining limitations. Keep this checklist current when authority or policy changes. Read `docs/rolling-immediate-reward-rollout.md` for historical design context, but do not mistake its draft rollout prose for current production activation; verify current DB settings and source.

## Questions about users and records

Start with `docs/OPERATOR_QUICK_LOOKUP.md`. It names the one source for each question and the columns that mislead.
