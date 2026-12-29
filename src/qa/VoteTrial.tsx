'use client';

import { useCallback, useEffect, useState } from 'react';

import { useWalletLauncher } from '@/components/WalletControl';
import { AutoVoteSetting } from '@/components/game/AutoVote';
import { VoteBallot } from '@/components/game/VoteBallot';
import type { AutoVote } from '@/lib/vebetter/autoVote';
import type { Ballot } from '@/lib/vebetter/ballot';

type Facts = { ballot: Ballot | null; autoVote: AutoVote | null };

/** Tries the real voting parts with a real wallet before they are released. Korean only. */
export function VoteTrial() {
  const { wallet, openWallet } = useWalletLauncher();
  const [ready, setReady] = useState(false);
  const [facts, setFacts] = useState<{ wallet: string; value: Facts } | null>(null);
  const [failed, setFailed] = useState(false);
  const [voted, setVoted] = useState(false);

  // The voting parts ask the application API, which the QA host refuses.
  useEffect(() => {
    const original = window.fetch;
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
      return url.origin === window.location.origin && url.pathname === '/api/auto-vote'
        ? original(`/qa/vote/read${url.search}`, init)
        : original(input, init);
    };
    setReady(true);
    return () => { window.fetch = original; };
  }, []);

  const load = useCallback(async () => {
    if (!wallet) return;
    try {
      const response = await fetch(`/qa/vote/read?wallet=${wallet}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('read');
      const value = (await response.json()) as Facts;
      setFacts({ wallet, value });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [wallet]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const known = facts && facts.wallet === wallet ? facts.value : null;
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
      </section>

      {wallet && known && ready ? (
        <>
          <AutoVoteSetting wallet={wallet} locale="ko" />
          <section className="gx-card" style={{ marginTop: 14 }}>
            {voted && !known.ballot ? (
              <h1>투표 완료! 블록체인에서 확인했어요</h1>
            ) : known.ballot ? (
              <VoteBallot
                ballot={known.ballot}
                wallet={wallet}
                locale="ko"
                onOpen={() => {}}
                onVoted={() => setVoted(true)}
              />
            ) : (
              <p style={{ wordBreak: 'keep-all' }}>이 지갑은 지금 투표할 수 없어요. 이미 투표했거나, 자동 투표가 켜져 있거나, 앱 활동이 모자라요.</p>
            )}
          </section>
        </>
      ) : null}
    </main>
  );
}
