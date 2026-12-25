import 'server-only';
import {runPreviewCycle} from './multilevelCycle';
import {previewV2Network} from './multilevelPreviewDemand';
import {advancePreviewFunding} from './multilevelPreviewFunding';
import {advanceTestnetTransfers} from './multilevelPreviewTransfer';
import {advancePreviewFacts, advancePreviewRound, advancePreviewShares, previewWorkerHealth, recordPreviewAlarms}
  from './multilevelPreviewWorker';
import {LEASE_SECONDS, type ScheduledTask} from './multilevelSchedule';

/** Null until the five-level ledger is switched on for this deployment. Makes no database call. */
export function scheduledRewardTasks(): ScheduledTask[] | null {
  if (!previewV2Network()) return null;
  return [
    {name: 'multilevel:transfers', everySeconds: 45, leaseSeconds: LEASE_SECONDS, run: advanceTestnetTransfers},
    {name: 'multilevel:funding', everySeconds: 45, leaseSeconds: LEASE_SECONDS, run: advancePreviewFunding},
    {name: 'multilevel:cycle', everySeconds: 285, leaseSeconds: LEASE_SECONDS, run: async () => {
      const result = await runPreviewCycle({round: advancePreviewRound, facts: advancePreviewFacts,
        shares: advancePreviewShares, health: previewWorkerHealth});
      // Alarms are recorded by their own ledger. A completed check is a completed run.
      await recordPreviewAlarms(result.alarms);
      return result;
    }},
  ];
}
