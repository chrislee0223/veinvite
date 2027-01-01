'use client';

import { useSendTransaction } from '@vechain/vechain-kit';
import { useCallback, useEffect, useState } from 'react';

import { useWalletLauncher } from '@/components/WalletControl';
import { AutoVoteSetting } from '@/components/game/AutoVote';
import { VoteBallot } from '@/components/game/VoteBallot';
import type { AutoVote } from '@/lib/vebetter/autoVote';
import type { Ballot } from '@/lib/vebetter/ballot';
import type { BallotAnswer } from '@/lib/memberScreenWaits';
import { fetchWithin } from '@/lib/fetchWithin';

type Facts = {
  contract: string;
  ballot: Ballot | null;
  autoVote: AutoVote | null;
  why: { vote: string | null; autoVote: string | null };
};

/** `getUserVotingPreferences(address)` and `isUserAutoVotingEnabled(address)`: both only read. */
const GET_PREFERENCES = '0x412caf0b';
const IS_AUTO_VOTING = '0x802d2709';

const WHY: Record<string, string> = {
  navigator: '다른 사람 대신 투표하는 내비게이터로 등록된 지갑이에요.',
  delegated: '투표를 내비게이터에게 맡긴 지갑이에요.',
  activity: '최근 4라운드의 앱 활동이 모자라요.',
  voted: '이번 라운드에 이미 투표했어요.',
  auto: '자동 투표가 켜져 있어요.',
  power: 'VOT3가 1개보다 적어요.',
  other: '투표 조건이 맞지 않아요.',
};

/**
 * A real approval that changes nothing: two questions to the voting contract, sent the way the
 * voting parts send theirs. Any wallet can approve it, whatever its activity.
 */
function PracticeApproval({ wallet, contract }: { wallet: string; contract: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
  const transaction = useSendTransaction({
    signerAccountAddress: wallet,
    onTxConfirmed: () => setState('done'),
    onTxFailedOrCancelled: () => setState('failed'),
  });
  const send = async () => {
    setState('busy');
    const about = wallet.slice(2).toLowerCase().padStart(64, '0');
    try {
      transaction.resetStatus();
      await transaction.sendTransaction([
        { to: contract, value: '0x0', data: GET_PREFERENCES + about },
        { to: contract, value: '0x0', data: IS_AUTO_VOTING + about },
      ]);
    } catch {
      setState('failed');
    }
  };
  return (
    <section className="gx-card" style={{ marginTop: 14 }}>
      <h1>연습 승인</h1>
      <p style={{ wordBreak: 'keep-all' }}>투표도, 자동 투표도 바뀌지 않아요. 네트워크 수수료(VTHO)만 조금 나가요.</p>
      <button type="button" className="gx-btn" disabled={state === 'busy'} onClick={() => void send()}>
        {state === 'busy' ? '지갑에서 승인해 주세요' : '연습 승인하기'}
      </button>
      {state === 'done' ? <p role="status"><b>성공! 블록체인에 기록됐어요.</b></p> : null}
      {state === 'failed' ? <p role="alert">승인되지 않았어요. 취소했거나 VTHO가 모자랄 수 있어요.</p> : null}
    </section>
  );
}

/** Tries the real voting parts with a real wallet before they are released. Korean only. */
export function VoteTrial() {
  const { wallet, openWallet, connectAnotherWallet, isWalletActionPending } = useWalletLauncher();
  const [ready, setReady] = useState(false);
  const [facts, setFacts] = useState<{ wallet: string; value: Facts } | null>(null);
  const [failed, setFailed] = useState(false);
  const [voted, setVoted] = useState(false);
  const [held, setHeld] = useState<{ wallet: string; ballot: Ballot } | null>(null);

  // The voting parts ask the application API, which the QA host refuses.
  useEffect(() => {
    const original = window.fetch;
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
      const own = url.origin === window.location.origin;
      // There is no login here, so leaving a wallet has no session to end.
      if (own && url.pathname === '/api/auth/session') return Promise.resolve(new Response(null, { status: 204 }));
      return own && url.pathname === '/api/auto-vote'
        ? original(`/qa/vote/read${url.search}`, init)
        : original(input, init);
    };
    setReady(true);
    return () => { window.fetch = original; };
  }, []);

  const load = useCallback(async (): Promise<BallotAnswer | undefined> => {
    if (!wallet) return;
    try {
      const response = await fetchWithin(10_000, `/qa/vote/read?wallet=${wallet}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('read');
      const value = (await response.json()) as Facts;
      setFacts({ wallet, value });
      setFailed(false);
      return value.ballot ? { kind: 'READY', ballot: value.ballot } : { kind: 'EMPTY' };
    } catch {
      setFailed(true);
      return { kind: 'UNAVAILABLE' };
    }
  }, [wallet]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const known = facts && facts.wallet === wallet ? facts.value : null;
  const shownBallot = (held?.wallet === wallet ? held?.ballot : null) ?? known?.ballot;
  return (
    <main className="gx" style={{ maxWidth: 480, margin: '0 auto', padding: '24px 16px 60px' }}>
      <section className="gx-card">
        <h1>투표 테스트</h1>
        {wallet ? (
          <p>지갑 {wallet.slice(0, 5)}…{wallet.slice(-3)}</p>
        ) : (
          <button type="button" className="gx-btn" onClick={openWallet}>지갑 연결하기</button>
        )}
        {wallet && !known ? <p role="status">{failed ? '읽지 못했어요. 다시 읽는 중이에요.' : '블록체인에서 읽는 중이에요.'}</p> : null}
        {known ? (
          <p role="status">
            블록체인 확인: 자동 투표 <b>{known.autoVote ? (known.autoVote.enabled ? '켜짐' : '꺼짐') : '켤 수 없는 지갑'}</b>
          </p>
        ) : null}
        {known && !known.autoVote ? <p style={{ wordBreak: 'keep-all' }}>{WHY[known.why.autoVote ?? 'other']}</p> : null}
        {wallet ? (
          <button
            type="button"
            className="uiSmallButton"
            style={{ marginTop: 14, padding: '0 18px', border: '1px solid var(--gx-line)' }}
            disabled={isWalletActionPending}
            onClick={() => { setVoted(false); setHeld(null); void connectAnotherWallet().catch(() => setFailed(true)); }}
          >
            다른 지갑 연결하기
          </button>
        ) : null}
      </section>

      {wallet && known && ready ? (
        <>
          <PracticeApproval key={wallet} wallet={wallet} contract={known.contract} />
          <AutoVoteSetting wallet={wallet} locale="ko" />
          <section className="gx-card" style={{ marginTop: 14 }}>
            {voted && !known.ballot ? (
              <h1>투표 완료! 블록체인에서 확인했어요</h1>
            ) : shownBallot ? (
              <VoteBallot
                key={`${wallet}:${shownBallot.roundId}`}
                ballot={shownBallot}
                wallet={wallet}
                locale="ko"
                onOpen={() => {}}
                onVoted={() => setVoted(true)}
                onHold={(ballot) => setHeld(ballot ? { wallet, ballot } : null)}
                refreshBallot={load}
              />
            ) : (
              <p style={{ wordBreak: 'keep-all' }}>이 지갑은 지금 투표할 수 없어요. {WHY[known.why.vote ?? 'power']}</p>
            )}
          </section>
        </>
      ) : null}
    </main>
  );
}
