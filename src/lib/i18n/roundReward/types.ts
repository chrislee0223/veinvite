/**
 * Wording of the five-level round rewards. `{round}` and `{n}` are replaced by numbers.
 * Column names (`col…`) and tabs sit in narrow spaces: keep them to one or two short words.
 */
export type RoundRewardCopy = {
  // Reward names and shared words
  onboarding: string; active: string; leader: string;
  round: string; level: string; thisRound: string; allTime: string; inProgress: string;
  // Home: reward pool
  pool: string; poolChecking: string; poolRetry: string; poolDelayed: string;
  /** One word beside the amount until the chain has confirmed it. */
  expected: string;
  whyOnboarding: string; whyActive: string; whyLeader: string;
  perInvite: string; myNetwork: string; roundRanks: string; waiting: string;
  // Network: activity of levels 1 to 5
  levels: string; total: string; eligible: string; activeUsers: string; rate: string; blocked: string;
  estimate: string; unlockHint: string; rateHint: string; estimateHint: string;
  // Rankings
  board: string; inviters: string; countries: string; allResults: string;
  colTotal: string; colOnboarding: string; colActive: string; colLeader: string;
  colInvited: string; colNewUsers: string; colActiveUsers: string;
  unknown: string; ranksWait: string; noResults: string; provisional: string; provisionalNote: string;
  paidNote: string; roundNote: string; trophy: string; previous: string; next: string;
  // Claim cards
  rewards: string; baseTotal: string; xExtra: string; claimBefore: string; roundChanged: string;
  claimAll: string; processing: string; arrived: string; arrivedNote: string; paid: string; connectFirst: string; shareHow: string;
  keepUntil: string; shareBy: string; checkDelayed: string; postFound: string; windowClosed: string;
  previewPost: string; needLink: string; failed: string;
  shareQueued: string; sharePaid: string; shareReturned: string; shareReview: string;
  unshared: string; madePrivate: string; deleted: string; edited: string;
  unavailable: string; ended: string;
  // Notification
  noticeTitle: string; totalNow: string; goClaim: string;
  // History
  history: string; viewPayment: string; received: string; xShare: string; notPaid: string;
  historyLoading: string; historyFailed: string; older: string;
  // Guide
  guideTitle: string; guideBody: string;
};
