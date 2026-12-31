/** What each five-level alarm means and what the operator should do. Shown in the alert e-mail. */
export const OPERATOR_ALERTS = {
  SETTLEMENT_REVIEW: ['정산 보류: 확인이 필요한 사람이 있어요', '관리자 화면의 시빌 검토에서 정상 또는 제한을 결정해 주세요. 결정하면 정산이 자동으로 이어져요.'],
  SYBIL_AUTOMATIC: ['시빌 자동 판정이 있었어요', '관리자 화면의 시빌 검토에서 누가 왜 판정됐는지 볼 수 있어요. 잘못된 판정이면 되돌리기를 눌러 주세요.'],
  SYBIL_APPEAL: ['재검토 요청이 들어왔어요', '관리자 화면의 시빌 검토에서 요청 내용을 보고 되돌리기 또는 그대로 두기를 눌러 주세요.'],
  SETTLEMENT_DELAY: ['정산 지연: 라운드가 끝난 지 3시간이 넘었어요', '자동으로 다시 시도하고 있어요. 다음 확인에도 남아 있으면 점검이 필요해요.'],
  SETTLEMENT_UNFUNDED: ['정산 중단: 끝난 라운드의 보상 풀 기록이 없어요', '해당 라운드의 보상 풀 입금 기록을 점검해 주세요.'],
  ROUND_NOT_OPEN: ['수령 시작 전: 지난 라운드 보상이 아직 열리지 않았어요', '정산이나 입금을 기다리는 중일 수 있어요. 같은 시각의 다른 알림을 함께 확인해 주세요.'],
  ROUND_FAILED: ['라운드 전환 실패', '자동으로 다시 시도하고 있어요. 계속되면 점검이 필요해요.'],
  FUNDING_UNVERIFIED: ['보상 풀 미확정: 이번 라운드 입금을 확인하지 못했어요', '할당금을 보상 풀로 옮겼는지 확인해 주세요. 이미 옮겼다면 다시 보내지 마세요.'],
  POOL_TRANSFER_REQUIRED: ['보상 풀 이체가 필요해요: 이번 라운드 할당금이 확인됐어요', '할당금을 보상 풀로 옮겨 주세요. 이미 옮겼다면 다시 보내지 마세요.'],
  POOL_REVIEW: ['보상 풀 기록 불일치', '추가로 이체하기 전에 입금 기록을 점검해 주세요.'],
  POOL_FINALITY_DELAY: ['보상 풀 확정 지연: 이체 후 2시간 30분이 지났어요', '점검이 필요해요. 다시 보내지 마세요.'],
  PAYOUT_GAS_LOW: ['지급용 지갑의 수수료를 확인해 주세요', '거래 수수료를 낼 수 있는 VTHO가 확인될 때까지 새 서명을 멈췄어요.'],
  PAYOUT_RECOVERY_STOPPED: ['지급 복구 중단: 확인이 필요해요', '이전 거래 기록을 확인해 주세요. 직접 다시 보내지 마세요.'],
  PAYMENT_DELAY: ['지급 지연: 신청한 보상이 15분 넘게 도착하지 않았어요', '지급용 지갑의 잔액과 상태를 확인해 주세요.'],
  EXPIRY_DELAY: ['반환 지연: 기한이 지난 미수령 보상이 아직 반환되지 않았어요', '자동으로 다시 시도하고 있어요. 계속되면 점검이 필요해요.'],
  FACTS_DELAY: ['집계 지연: 리더보드와 네트워크 숫자가 늦어지고 있어요', '보상 금액에는 영향이 없어요. 자동으로 다시 시도하고 있어요.'],
  X_REVIEW: ['X 공유 확인 지연', 'X 조회 한도와 연결 상태를 확인해 주세요. 공유 보상은 확인될 때까지 보관돼요.'],
  X_DISABLED: ['X 공유 확인이 꺼져 있어요', '공유 확인 설정을 점검해 주세요.'],
  X_BUDGET_LIMIT: ['X 조회 비용 한도에 도달했어요', '한도를 올리거나 다음 달까지 기다려야 해요. 공유 보상은 확인될 때까지 보관돼요.'],
  X_LINK_REQUIRED: ['X 연결이 필요해요', '공유한 회원의 X 연결 상태를 확인해 주세요.'],
  X_CONNECT_KEYS_REFUSED: ['X 계정 연결이 막혀 있어요: X가 우리 앱의 키를 거절했어요', 'X 개발자 화면의 키와 Vercel에 저장된 키가 같은지 확인해 주세요. 고칠 때까지 아무도 X 계정을 연결할 수 없어요.'],
  X_UNAVAILABLE: ['X 조회 실패', '자동으로 다시 시도하고 있어요. 계속되면 X 연결을 점검해 주세요.'],
  HEALTH_UNAVAILABLE: ['상태 확인 실패: 보상 장부를 읽지 못했어요', '데이터베이스 상태를 확인해 주세요.'],
  SCHEDULE_STOPPED: ['보상 자동 작업이 멈췄어요', '예정된 작업이 실행되지 않고 있어요. Vercel 상태를 확인해 주세요.'],
} as const satisfies Record<string, readonly [string, string]>;

export type OperatorAlertCode = keyof typeof OPERATOR_ALERTS;

/** Normal at the start of a round. Each has a specific alert once it needs attention. */
export const QUIET_CODES: ReadonlySet<string> = new Set(['ROUND_NOT_OPEN', 'FUNDING_UNVERIFIED', 'X_LINK_REQUIRED']);

export function operatorAlerts(codes: readonly string[], now: number) {
  // Sentry e-mails the operator for each new issue only. An hour in the key makes a later
  // recurrence a new issue, while repeats within the hour stay together.
  const hour = new Date(now).toISOString().slice(0, 13);
  return [...new Set(codes)].filter(code => !QUIET_CODES.has(code)).map(code => {
    const [title, action] = Object.hasOwn(OPERATOR_ALERTS, code)
      ? OPERATOR_ALERTS[code as OperatorAlertCode] : ['알 수 없는 보상 알림', '점검이 필요해요.'];
    return {code, message: `[VeInvite] ${title}`, action, fingerprint: ['veinvite-operator', code, hour]};
  });
}

