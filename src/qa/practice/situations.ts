/** Situations of the real home screen that answer to presses. The server side is played by `practiceServer`. */
export const PRACTICE_SITUATIONS = [
  ['claim', '받을 보상이 있을 때', '종 모양을 눌러 알림을 보고, 보상을 받아 보세요. 몇 초 뒤 지급 완료로 바뀌어요.'],
  ['none', '받을 보상이 없을 때', '보상 카드가 없고 이번 라운드 보상 풀만 보여요.'],
  ['ending', '보는 중에 라운드가 끝날 때', '20초 뒤에 라운드가 끝나요. 수령 버튼이 어떻게 바뀌는지 보세요.'],
  ['processing', '지급이 늦어질 때', '수령을 눌렀지만 아직 지급이 끝나지 않은 모습이에요.'],
  ['claim-error', '수령을 눌렀는데 오류가 날 때', '수령 버튼을 누르면 오류 안내가 나와요. 다시 누르면 성공해요.'],
  ['load-error', '보상을 불러오지 못할 때', '첫 화면에 오류가 보여요. 다시 불러오기를 누르면 정상으로 돌아와요.'],
  ['share', '기본 보상을 받은 뒤 X에 공유하기 전', '공유 버튼을 누르면 글을 올린 것처럼 바뀌어요. 실제 X는 열리지 않아요.'],
  ['connect', 'X 계정을 연결하지 않았을 때', '연결 버튼을 누르면 연결이 끝난 화면으로 넘어가요.'],
  ['holding', 'X 글을 확인하는 중일 때', '글을 찾았고, 정해진 시각까지 글을 유지해야 하는 상태예요.'],
  ['review', 'X 글 확인이 늦어질 때', '확인이 늦어지고 있다는 안내가 함께 보여요.'],
  ['missed', 'X 공유 기한이 지났을 때', '공유 버튼이 사라지고 기한이 지났다는 안내가 보여요.'],
  ['results', 'X 추가 보상 결과', '지급 대기, 지급 완료, 검토 중을 한 번에 모았어요.'],
  ['returned', 'X 추가 보상을 받지 못했을 때', '이유별 안내를 한 번에 모았어요.'],
  ['offset', '시빌로 판정된 초대의 보상이 상계될 때', '이번에 빠진 금액과 앞으로 빠질 금액이 함께 보여요.'],
  ['pool-checking', '보상 풀을 계산하는 중일 때', '이번 라운드 보상 풀 자리를 보세요.'],
  ['pool-delayed', '보상 풀 확인이 늦어질 때', '이번 라운드 보상 풀 자리를 보세요.'],
  ['pool-first', '업데이트 후 첫 라운드', '첫 라운드 풀은 예전 미션에 먼저 쓰인다는 안내가 보여요.'],
  ['friend', '친구가 미션을 하는 중일 때', '초대 칸에 친구의 진행 상황이 보여요.'],
  ['network-empty', '피초대자가 아직 없는 네트워크', '아래 메뉴의 네트워크를 눌러 보세요. 앞으로 이어질 자리가 점선으로 보여요.'],
  ['network-one', '피초대자가 1명인 네트워크', '아래 메뉴의 네트워크를 눌러 보세요.'],
  ['friend-news', '친구 소식 알림이 왔을 때', '종 모양을 눌러 보세요.'],
] as const;

export type PracticeSituation = (typeof PRACTICE_SITUATIONS)[number][0];

export function isPracticeSituation(value: string | undefined): value is PracticeSituation {
  return PRACTICE_SITUATIONS.some(([id]) => id === value);
}

/** Fixed screens drawn by the existing state renderer, named for a reader who does not know the code. */
export const SCREEN_GROUPS: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  ['초대받은 친구', [
    ['PRI-LANGUAGE-SETUP', '첫 방문: 언어 고르기'], ['PRI-LANDING', '첫 화면'], ['PRI-WALLET-REQUIRED', '지갑 연결 전'],
    ['PRI-WALLET-CONNECTED', '지갑 연결됨'], ['PRI-ELIGIBILITY-CHECKING', '참여 자격 확인 중'],
    ['PRI-SUCCESS-NEW', '참여 성공: 새 유저'], ['PRI-SUCCESS-RETURNING', '참여 성공: 돌아온 유저'],
    ['PRI-ERROR-EXISTING', '이미 쓰던 유저'], ['PRI-ERROR-ALREADY-REFERRED', '다른 초대에 연결됨'],
    ['PRI-ERROR-SELF', '내 링크를 내가 누름'], ['PRI-ERROR-SLOTS-FULL', '친구 자리가 찼을 때'],
    ['PRI-ERROR-INVALID', '쓸 수 없는 링크'], ['PRI-ERROR-ELIGIBILITY', '활동 이력 확인 실패'],
  ]],
  ['친구 미션', [
    ['LEG-MISSION-0-3', '시작 전'], ['LEG-MISSION-1-3', 'dApp 1개 완료'], ['LEG-MISSION-2-3', 'dApp 2개 완료'],
    ['LEG-VOT3-DONE', '투표 전, 활동이 하나 모자람'], ['LEG-VOTE-READY', '투표만 남음'], ['LEG-ALL-MISSIONS-DONE', '모두 완료'],
  ]],
  ['홈', [
    ['HOME-NO-WALLET', '지갑 연결 전'], ['HOME-SLOTS-FULL', '초대 자리 2개가 모두 찼을 때'],
    ['HOME-SLOT-REVIEW', '친구 최종 확인 중'], ['HOME-CANCEL-CONFIRM', '초대 취소 확인'],
    ['HOME-RELEASE-CONFIRM', '친구 초대 해제 확인'], ['HOME-COPY-SUCCESS', '링크 복사 안내'],
    ['HOME-COPY-ERROR', '링크 복사 실패'], ['HOME-LOAD-ERROR', '초대 목록 불러오기 실패'],
  ]],
  ['알림', [
    ['NOTI-BELL-EMPTY', '알림 없음'], ['NOTI-BELL-UNREAD', '안 읽은 알림 표시'], ['NOTI-HISTORY-OPEN', '알림 목록'],
    ['NOTI-HISTORY-ERROR', '알림 불러오기 실패'], ['NOTI-INVITE-ACCEPTED', '친구가 시작함'],
    ['NOTI-DAPP-1', '친구 진행 상황'], ['NOTI-DAPP-3', '친구가 dApp 3개 완료'], ['NOTI-VOT3', '친구가 VOT3 전환 완료'],
    ['NOTI-REWARD-READY', '보상 준비됨 (기존 미션)'], ['NOTI-REWARD-PAID', '보상 지급됨 (기존 미션)'],
    ['NOTI-INELIGIBLE', '친구가 조건에 안 맞음'], ['NOTI-SECURITY-REVIEW', '보상 전 추가 확인'],
    ['NOTI-POST-PAYOUT-REVIEW', '보상 후 추가 확인'], ['NOTI-POST-PAYOUT-CLEARED', '추가 확인 정상 종료'],
    ['NOTI-REFERRAL-INVALIDATED', '초대 무효 처리'], ['NOTI-REFERRAL-RESTORED', '초대 복구'],
    ['NOTI-INVITER-HOLD', '초대 활동 확인 중'],
    ['NOTI-INVITER-RESTRICTED', '참여 제한'], ['NOTI-INVITER-RESTORED', '참여 복구'],
  ]],
  ['설정과 지갑', [
    ['SETTINGS-WALLET-CONNECTED', '설정: 지갑 연결됨'], ['SETTINGS-WALLET-DISCONNECTED', '설정: 지갑 없음'],
    ['SETTINGS-LANGUAGE-OPEN', '언어 바꾸기'], ['SETTINGS-SWITCH-CONFIRM', '다른 지갑 연결 확인'],
    ['SETTINGS-DISCONNECT-CONFIRM', '지갑 연결 해제 확인'], ['SETTINGS-ACTION-ERROR', '지갑 동작 오류'],
    ['LEGAL-REQUIRED', '약관 동의'], ['LEGAL-ERROR', '약관 동의 확인 실패'],
    ['SESSION-ERROR', '지갑 확인 실패'], ['SESSION-WALLET-MISMATCH', '지갑이 바뀌었을 때'],
  ]],
];
