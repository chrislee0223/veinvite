export function safePositiveBlock(
  value: number | string | null,
): number | null {
  const parsed =
    typeof value === 'number'
      ? value
      : Number(value);

  return Number.isSafeInteger(parsed) &&
    parsed > 0
    ? parsed
    : null;
}

export function safeNonNegativeBlock(
  value:
    | number
    | string
    | null
    | undefined,
): number | null {
  if (
    value === null ||
    value === undefined ||
    (
      typeof value === 'string' &&
      value.trim() === ''
    )
  ) {
    return null;
  }

  const parsed =
    typeof value === 'number'
      ? value
      : Number(value);

  return Number.isSafeInteger(parsed) &&
    parsed >= 0
    ? parsed
    : null;
}

export function isFinalizedVoteCheckpoint({
  voteCompleted,
  voteBlock,
  finalizedBlock,
}: {
  voteCompleted: boolean;
  voteBlock:
    | number
    | string
    | null
    | undefined;
  finalizedBlock:
    | number
    | string
    | null
    | undefined;
}): boolean {
  if (!voteCompleted) {
    return false;
  }

  const parsedVoteBlock =
    safeNonNegativeBlock(voteBlock);
  const parsedFinalizedBlock =
    safeNonNegativeBlock(finalizedBlock);

  return (
    parsedVoteBlock !== null &&
    parsedFinalizedBlock !== null &&
    parsedFinalizedBlock >=
      parsedVoteBlock
  );
}

export function safeRevision(
  value:
    | number
    | string
    | null
    | undefined,
): number | null {
  const parsed =
    typeof value === 'number'
      ? value
      : Number(value);

  return Number.isSafeInteger(parsed) &&
    parsed >= 0
    ? parsed
    : null;
}

export function safeError(
  error: unknown,
): string {
  const message =
    error instanceof Error
      ? error.message
      : String(error);

  return message.slice(0, 1000);
}

export function normalizeWallet(
  value: string,
): string {
  return value.trim().toLowerCase();
}

export function unique<T>(
  values: T[],
): T[] {
  return [...new Set(values)];
}

export function intervalsSimilar(
  left: Array<number | string> | null,
  right: Array<number | string> | null,
): boolean {
  if (
    !left ||
    !right ||
    left.length === 0 ||
    left.length !== right.length
  ) {
    return false;
  }

  return left.every((value, index) => {
    const a = Number(value);
    const b = Number(right[index]);

    if (
      !Number.isFinite(a) ||
      !Number.isFinite(b)
    ) {
      return false;
    }

    const absolute = Math.abs(a - b);
    const relative =
      absolute /
      Math.max(60, a, b);

    return (
      absolute <= 600 &&
      relative <= 0.35
    );
  });
}

export function appOverlap(
  left: string[],
  right: string[],
): number {
  const a = new Set(left);
  const b = new Set(right);
  const union = new Set([...a, ...b]);

  if (union.size === 0) {
    return 0;
  }

  let intersection = 0;

  for (const value of a) {
    if (b.has(value)) {
      intersection += 1;
    }
  }

  return intersection / union.size;
}

export function hasHighSignal(
  signals: Array<{
    code: string;
    strength: string;
    score: number;
  }>,
  code: string,
): boolean {
  return signals.some(
    (signal) =>
      signal.code === code &&
      signal.strength === 'HIGH' &&
      signal.score > 0,
  );
}

export function sequentialWalletSwitchGapSeconds({
  leftFirstSeenAt,
  leftLastSeenAt,
  rightFirstSeenAt,
  rightLastSeenAt,
}: {
  leftFirstSeenAt: string;
  leftLastSeenAt: string;
  rightFirstSeenAt: string;
  rightLastSeenAt: string;
}): number | null {
  const leftFirst = Date.parse(leftFirstSeenAt);
  const leftLast = Date.parse(leftLastSeenAt);
  const rightFirst = Date.parse(rightFirstSeenAt);
  const rightLast = Date.parse(rightLastSeenAt);

  if (
    [leftFirst, leftLast, rightFirst, rightLast]
      .some((value) => Number.isNaN(value))
  ) {
    return null;
  }

  if (rightFirst >= leftLast) {
    return (rightFirst - leftLast) / 1000;
  }
  if (leftFirst >= rightLast) {
    return (leftFirst - rightLast) / 1000;
  }

  return 0;
}

export function safeEligibilityRound(
  value: unknown,
): number | null {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' &&
          /^\d+$/.test(value)
        ? Number(value)
        : null;

  return (
    parsed !== null &&
    Number.isSafeInteger(parsed) &&
    parsed > 0
  )
    ? parsed
    : null;
}



/**
 * Third-app freshness is scheduling/monitoring only, not a Sybil verdict.
 * A retry projection (including 0/3) supersedes immutable original progress.
 * The current retry number must match the assessment's evidence revision.
 */
export function isCurrentMissionBehaviorStale({
  originalApps,
  originalCompletedAt,
  retry,
  assessedAt,
  completedChecks,
  assessedRetryAttemptNo,
}: {
  originalApps: unknown;
  originalCompletedAt: unknown;
  retry?: { appsCompleted: number; appsCompletedAt: string | null; attemptNo: number };
  assessedAt: unknown;
  completedChecks: unknown;
  assessedRetryAttemptNo: unknown;
}): boolean {
  const apps = retry ? retry.appsCompleted : Number(originalApps ?? 0);
  if (!Number.isFinite(apps) || apps < 3) return false;
  const thirdAt = retry ? retry.appsCompletedAt : originalCompletedAt;
  const thirdMs = typeof thirdAt === 'string' ? Date.parse(thirdAt) : Number.NaN;
  const checkedMs = typeof assessedAt === 'string' ? Date.parse(assessedAt) : Number.NaN;
  return !Array.isArray(completedChecks) ||
    !completedChecks.includes('MISSION_BEHAVIOR') ||
    Number.isNaN(checkedMs) ||
    (!Number.isNaN(thirdMs) && thirdMs > checkedMs) ||
    (retry !== undefined && assessedRetryAttemptNo !== retry.attemptNo);
}

/** Mirror security_identity_v2_observation_complete in the DB. This marks
 * evidence complete, not the referral safe; policy still evaluates signals. */
export function isSecurityIdentityObservationComplete({
  identity_link_status: status,
  identity_link_checked_at: checkedAt,
  identity_link_policy_version: policyVersion,
  identity_link_evidence: evidence,
  vote_completed_at: voteAt,
}: {
  identity_link_status: string;
  identity_link_checked_at: string | null;
  identity_link_policy_version: string | null;
  identity_link_evidence: Record<string, unknown> | null;
  vote_completed_at: string | null;
}): boolean {
  const count = evidence?.observedClientCount;
  const override = evidence?.operatorOverride;
  return policyVersion === 'security_client_v2' &&
    ['NO_KNOWN_LINK', 'REVIEW', 'LINKED_EXISTING', 'OPERATOR_CLEARED'].includes(status) &&
    (typeof count === 'number' || typeof count === 'string') &&
    /^[1-9][0-9]*$/.test(String(count)) &&
    (status !== 'OPERATOR_CLEARED' || override === true || override === 'true') &&
    checkedAt !== null && voteAt !== null &&
    Date.parse(checkedAt) >= Date.parse(voteAt);
}
