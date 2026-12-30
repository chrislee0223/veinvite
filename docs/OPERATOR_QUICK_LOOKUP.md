# Quick lookup: which source answers which question

Start here when the owner asks how the app is doing. Use one source per question; do not piece numbers together from raw tables.
Production is `upfjvkidaqtnbmmnhupz`. Everything below is read-only.

| Question | Source |
| --- | --- |
| Overall status, mission steps, sybil counts, visitors of the last 7 days, rewards paid | `select public.read_operator_status_v1();` (or `scripts/operator-status.sql`, the same query) |
| How an earlier day looked, or what changed since | `select day, status from public.operator_status_daily order by day desc limit 7;` One saved answer a day, about 09:47 Seoul, from 2026-12-30 |
| Only the basic counts, or the visitors of one day | `select public.read_operator_fast_status('YYYY-MM-DD');` (no argument = today, Seoul) |
| Who the recognised friends and leaders are | `scripts/operator-people.sql` |
| Were friends active in earlier rounds | `node scripts/read-friend-activity.mjs <first round> <wallet> ...` (chain, about a second) |
| Rank changes since the last round | `select * from public.get_public_lifetime_leaderboard_v2('mainnet', null, 100, <last round>, 'recognized_referrals_v3');` This list is ordered by number of friends; the order by B3TR is in `scripts/operator-people.sql` |
| Country of a wallet, or how many are known | `select country, count(*) from veinvite_five_level.inviter_country_v2 group by 1 order by 2 desc;` First confirmed country of every wallet that logged in. A friend's own country at joining is in `public.referral_activation_country_facts` |
| Visits by language, device or source | `select * from public.read_app_usage_dimension_breakdown(<from>, <to>, 'locale');` (or `device`, `source`) |
| One invite or wallet | `docs/operator-data-guide.md`, "Wallet-specific investigation" |

Run the SQL files as they are, in one call. Each returns one short JSON row.

## Reading the numbers

- `accepted_by_result` adds up to `accepted`. Real finished friends are `recognised` only.
- `recognised` can be higher than `recognised_friends.joined`: a friend whose inviter has not claimed the old reward yet is not in the new leaderboard.
- `in_progress` shows the current try. `started_an_app_before_restart` = did at least one app in the first try, nothing in the current one.
- `visitors_by_day` is `[visitors, with a connected wallet]`, Seoul days, today still running. The same person on two days counts twice, so never add days up to people.
- `wallets_logged_in.today` counts new logins; a visitor with an older session still counts as "with a connected wallet".
- `numbers_check` is the daily comparison of the fast tables with the source tables. If `ok` is not true, or it is older than two days, say so and use `public.compute_operator_raw_status()`.
- The operator's own wallets are left out.

## Traps

- `invitations.status = 'COMPLETED'`, `reward_status = 'PAID'` and `sybil_status = 'CLEAR'` still include friends found to be fake after payment. Leave out active rows of `sybil_v2_referral_invalidations`.
- For the same reason do not use `completed_referrals` of `operator_analytics_overview` or `get_operator_cumulative_overview`, nor `allMissionsComplete`, as the number of real friends. On 2026-12-30 they gave 50, 50 and 75; the real number was 9. `docs/staged-sql/20261230_operator_records_v1.sql` corrects `get_operator_cumulative_overview`, `get_operator_round_overview` and `get_operator_new_user_growth`; the other two stay as they are.
- `invitations.apps_completed`, `vot3_converted` and `vote_completed` keep the first try. After a restart use `read_mission_auto_reset_progress_v1`, as the status file does. On 2026-12-30 the raw column showed 14 of 27 friends with at least one app; in the current try it was 2.
- `veinvite_five_level.live_activity_v2` starts at round 131. A missing earlier round means "not recorded", not "inactive".
- `read_operator_status_v1` and `operator_status_daily` come with that same file. If they are missing, it has not been run yet: use the SQL file above.
- `invitation_lifecycle_audit_log` records changes only. From that file on, an update that only moves the last check time is not logged.
