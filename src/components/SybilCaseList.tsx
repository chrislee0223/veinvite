'use client';

import { useCallback, useEffect, useState } from 'react';

import type { PausedInviter } from '@/lib/sybil/v2/inviterPause';
import type { ReviewCase } from '@/lib/sybil/v2/reviewCases';

const API = '/api/admin/sybil/cases';
const short = (wallet: string) => `${wallet.slice(0, 5)}…${wallet.slice(-3)}`;

export function SybilCaseList({ refreshKey, onOpen }: { refreshKey: unknown; onOpen: (code: string) => void }) {
  const [data, setData] = useState<{ cases: ReviewCase[]; paused: PausedInviter[] } | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch(API, { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setData(body);
      setError('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '검토 목록을 불러오지 못했습니다.');
    }
  }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);

  async function resume(inviter: PausedInviter) {
    const reason = window.prompt('다시 초대할 수 있게 하는 이유를 12자 이상 적어 주세요.');
    if (!reason) return;
    const response = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent: 'RESUME_INVITER', wallet: inviter.wallet, latestCode: inviter.latestCode, reason }) });
    if (!response.ok) setError((await response.json().catch(() => null))?.error ?? '처리하지 못했습니다.');
    else await load();
  }

  if (error) return <div className="notice error" role="alert">{error}</div>;
  if (!data) return null;
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-label="묶어 보기">
      <h2>확인할 건 {data.cases.length}건</h2>
      {data.cases.length === 0 ? <p>지금 결정할 일이 없어요.</p> : data.cases.map(item => (
        <article key={item.id} style={{ borderTop: '1px solid rgba(255,255,255,.12)', padding: '12px 0' }}>
          <strong>{item.adviceText}</strong>
          <ul style={{ margin: '6px 0', paddingLeft: 18 }}>
            {item.reasons.map(reason => <li key={reason}>{reason}</li>)}
          </ul>
          {item.waiting ? <p>아직 검사가 끝나지 않아 지금은 차단만 할 수 있어요.</p> : null}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {item.codes.map(code => (
              <button key={code} type="button" className="ghost" onClick={() => onOpen(code)}>{code}</button>
            ))}
          </div>
        </article>
      ))}
      {data.paused.length ? (
        <details>
          <summary>새 초대가 멈춘 초대자 {data.paused.length}명 (할 일 없음)</summary>
          {data.paused.map(inviter => (
            <p key={inviter.wallet} title={inviter.wallet}>
              {short(inviter.wallet)} · 시빌 친구 {inviter.count}명{' '}
              <button type="button" className="ghost" onClick={() => void resume(inviter)}>다시 허용</button>
            </p>
          ))}
        </details>
      ) : null}
    </section>
  );
}
