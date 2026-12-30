'use client';

import { useCallback, useEffect, useState } from 'react';

import type { PausedInviter } from '@/lib/sybil/v2/inviterPause';
import { displayB3tr } from '@/lib/rewards/multilevelSharePolicy';
import type { AutomaticCase, RewardRefund, ReviewCase } from '@/lib/sybil/v2/reviewCases';

const API = '/api/admin/sybil/cases';
const short = (wallet: string) => `${wallet.slice(0, 5)}…${wallet.slice(-3)}`;

export function SybilCaseList({ refreshKey, onOpen }: { refreshKey: unknown; onOpen: (code: string) => void }) {
  const [data, setData] = useState<{ cases: ReviewCase[]; paused: PausedInviter[]; automatic: AutomaticCase[];
    refunds: RewardRefund[] } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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

  async function decide(item: AutomaticCase, intent: 'UNDO_AUTOMATIC' | 'KEEP_AUTOMATIC') {
    if (busy || !window.confirm(intent === 'UNDO_AUTOMATIC'
      ? '이 피초대자의 차단을 풀고 미션과 보상 자격을 되돌릴까요?' : '차단을 그대로 두고 요청을 마무리할까요?')) return;
    setBusy(true);
    try {
      const response = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intent, code: item.code, requestId: item.request?.id }) });
      if (response.ok) await load();
      else window.alert((await response.json().catch(() => null))?.error ?? '처리하지 못했습니다.');
    } catch {
      window.alert('연결이 끊겼어요. 새로고침해서 결과를 확인해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  async function refunded(refund: RewardRefund) {
    if (busy || !window.confirm(`${displayB3tr(refund.wei)} B3TR을 이미 보내셨나요? 확인하면 목록에서 사라져요.`)) return;
    setBusy(true);
    try {
      const response = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intent: 'REFUND_SENT', code: refund.code }) });
      if (response.ok) await load();
      else window.alert((await response.json().catch(() => null))?.error ?? '처리하지 못했습니다.');
    } catch {
      window.alert('연결이 끊겼어요. 새로고침해서 결과를 확인해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  async function resume(inviter: PausedInviter) {
    const reason = window.prompt('다시 초대할 수 있게 하는 이유를 12자 이상 적어 주세요.');
    if (!reason) return;
    const response = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent: 'RESUME_INVITER', wallet: inviter.wallet, latestCode: inviter.latestCode, reason }) });
    if (!response.ok) setError((await response.json().catch(() => null))?.error ?? '처리하지 못했습니다.');
    else await load();
  }

  if (error) return <div className="caseError" role="alert">{error}
    <style jsx>{`.caseError{padding:12px 15px;border:1px solid rgba(255,101,126,.3);border-radius:20px;color:#ff9aac;font-size:.8rem}`}</style>
  </div>;
  if (!data) return null;
  const requests = data.automatic.filter(item => item.request);
  const judged = data.automatic.filter(item => !item.request);
  const card = (item: AutomaticCase) => (
    <article key={item.code}>
      <strong className="check">{item.automatic ? '자동 판정' : '예전 판정'} · {short(item.wallet)}</strong>
      <ul>{item.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
      {item.request ? <p className="request">{item.request.text}</p> : null}
      <div className="codes">
        {item.automatic ? <button type="button" disabled={busy} onClick={() => void decide(item, 'UNDO_AUTOMATIC')}>되돌리기</button> : null}
        {item.automatic && item.request
          ? <button type="button" disabled={busy} onClick={() => void decide(item, 'KEEP_AUTOMATIC')}>그대로 두기</button> : null}
        <button type="button" onClick={() => onOpen(item.code)}>자세히</button>
      </div>
    </article>
  );
  return (
    <section className="cases" aria-label="묶어 보기">
      {requests.length ? <><h2>재검토 요청 {requests.length}건</h2>{requests.map(card)}</> : null}
      {data.refunds.length ? <><h2>돌려줄 보상 {data.refunds.length}건</h2>
        {data.refunds.map(refund => (
          <article key={refund.code}>
            <strong className="check">{displayB3tr(refund.wei)} B3TR</strong>
            <p className="request">판정을 되돌렸지만 이미 상계된 보상이에요. 이 초대자에게 보내 주세요.{'\n'}{refund.wallet}</p>
            <div className="codes"><button type="button" disabled={busy} onClick={() => void refunded(refund)}>보냈어요</button></div>
          </article>
        ))}</> : null}
      <h2>확인할 건 {data.cases.length}건</h2>
      {data.cases.length === 0 ? <p>지금 결정할 일이 없어요.</p> : data.cases.map(item => (
        <article key={item.id}>
          <strong className={item.advice === 'BLOCK' ? 'block' : 'check'}>{item.adviceText}</strong>
          <ul>
            {item.reasons.map(reason => <li key={reason}>{reason}</li>)}
          </ul>
          {item.waiting ? <p>아직 검사가 끝나지 않아 지금은 차단만 할 수 있어요.</p> : null}
          <div className="codes">
            {item.codes.map(code => (
              <button key={code} type="button" onClick={() => onOpen(code)}>{code}</button>
            ))}
          </div>
        </article>
      ))}
      {judged.length ? (
        <details>
          <summary>자동으로 판정된 피초대자 {judged.length}명 (할 일 없음)</summary>
          {judged.map(card)}
        </details>
      ) : null}
      {data.paused.length ? (
        <details>
          <summary>새 초대가 멈춘 초대자 {data.paused.length}명 (할 일 없음)</summary>
          {data.paused.map(inviter => (
            <p className="paused" key={inviter.wallet} title={inviter.wallet}>
              <span>{short(inviter.wallet)} · 시빌 피초대자 {inviter.count}명</span>
              <button type="button" onClick={() => void resume(inviter)}>다시 허용</button>
            </p>
          ))}
        </details>
      ) : null}
      <style jsx>{`
        .cases{padding:16px;border:1px solid rgba(255,255,255,.1);border-radius:20px;background:rgba(255,255,255,.045);word-break:keep-all}
        h2{margin:0 0 4px;font-size:1.15rem}
        p,li,summary{font-size:.82rem;line-height:1.55;color:#c7c1ce}
        p{margin:6px 0}
        article{padding:13px 0;border-top:1px solid rgba(255,255,255,.1)}
        article:first-of-type{border-top:0}
        strong{font-size:.88rem;line-height:1.45}
        .block{color:#ff9aac}
        .check{color:#ffd27c}
        ul{margin:6px 0 10px;padding-left:18px}
        .codes{display:flex;flex-wrap:wrap;gap:7px}
        button{min-height:38px;padding:0 13px;border:1px solid rgba(255,255,255,.16);border-radius:11px;background:rgba(255,255,255,.05);color:#fff;font:inherit;font-size:.78rem;font-weight:800;cursor:pointer}
        details{padding-top:12px;border-top:1px solid rgba(255,255,255,.1)}
        summary{cursor:pointer}
        .request{padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.05);white-space:pre-wrap;overflow-wrap:anywhere}
        .paused{display:flex;align-items:center;justify-content:space-between;gap:10px}
      `}</style>
    </section>
  );
}
