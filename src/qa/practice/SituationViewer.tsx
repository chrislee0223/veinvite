'use client';

import {useEffect, useState} from 'react';
import {LANGUAGE_OPTIONS} from '@/lib/i18n/locales';
import styles from './SituationViewer.module.css';
import {PRACTICE_SITUATIONS, SCREEN_GROUPS} from './situations';

const items = [
  ...PRACTICE_SITUATIONS.map(([id, label, note]) => ({key: 'do:' + id, label, note, path: '/qa/practice?situation=' + id})),
  ...SCREEN_GROUPS.flatMap(([, screens]) => screens.map(([id, label]) => ({
    key: id, label, note: '모습을 보는 화면이에요. 버튼을 눌러도 다음으로 넘어가지 않을 수 있어요.',
    path: '/qa/state?v2=1&state=' + id,
  }))),
];
const messages = {
  shared: 'X에 글을 올린 것으로 바꿨어요. 실제 앱에서는 여기서 X 글쓰기 창이 열려요.',
  outside: '연습용이라 다른 사이트는 열지 않아요.',
} as const;

export function SituationViewer() {
  const [index, setIndex] = useState(0);
  const [locale, setLocale] = useState('ko');
  const [run, setRun] = useState(0);
  const [message, setMessage] = useState('');
  const item = items[index];
  const show = (next: number) => { setIndex((next + items.length) % items.length); setMessage(''); };
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const kind: unknown = event.origin === window.location.origin ? event.data?.practice : undefined;
      if (kind === 'shared' || kind === 'outside') setMessage(messages[kind]);
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, []);
  return <main className={styles.viewer}>
    <div className={styles.bar}>
      <div className={styles.row}>
        <select aria-label="상황 고르기" value={item.key} onChange={event => show(items.findIndex(({key}) => key === event.target.value))}>
          <optgroup label="눌러 보는 홈 화면">
            {PRACTICE_SITUATIONS.map(([id, label]) => <option key={id} value={'do:' + id}>{label}</option>)}
          </optgroup>
          {SCREEN_GROUPS.map(([group, screens]) => <optgroup key={group} label={group}>
            {screens.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </optgroup>)}
        </select>
        <select aria-label="언어 고르기" className={styles.language} value={locale} onChange={event => setLocale(event.target.value)}>
          {LANGUAGE_OPTIONS.map(option => <option key={option.locale} value={option.locale}>{option.nativeName}</option>)}
        </select>
      </div>
      <div className={styles.row}>
        <button type="button" onClick={() => show(index - 1)}>이전</button>
        <button type="button" onClick={() => show(index + 1)}>다음</button>
        <button type="button" onClick={() => { setRun(run + 1); setMessage(''); }}>처음부터 다시</button>
      </div>
      <p className={styles.note} role="status">{index + 1}. {message || item.note}</p>
    </div>
    <div className={styles.stage}>
      <iframe key={item.key + locale + run} title={item.label} src={item.path + '&locale=' + locale} />
    </div>
  </main>;
}
