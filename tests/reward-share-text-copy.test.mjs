import assert from 'node:assert/strict';
import test from 'node:test';
import { xIntentText } from '../src/lib/rewards/xIntentText.ts';
import { shareCopy, shareLink, verifyShareContent } from '../src/lib/rewards/multilevelSharePolicy.ts';
import { rewardReceiptXIntentUrl } from '../src/lib/rewards/rewardReceiptShare.ts';
import { SHARE_TEXT_COPY } from '../src/lib/i18n/shareTextCopy.ts';
import { SUPPORTED_LOCALES } from '../src/lib/i18n/locales.ts';

const token = '12345678-1234-4123-8123-123456789012';
const link = shareLink('abcdefghijklmnop', token, 'active');

test('round share text copied verbatim passes the unchanged verifier', () => {
  const row = { round: 135, base: '27000000000000000000',
    breakdown: [{ category: 'active', baseClaimWei: '27000000000000000000' }] };
  const text = shareCopy(row, link);
  const intent = 'https://x.com/intent/post?text=' + encodeURIComponent(text);
  assert.equal(xIntentText(intent), text);
  assert.equal(verifyShareContent({ round: row.round, base: row.base, link }, xIntentText(intent), [link]), 'VALID');
});

test('legacy and browser intents retain every character including line breaks, emoji, URL and tags', () => {
  const intent = rewardReceiptXIntentUrl({ locale: 'ko', amountB3tr: '27', referralUrl: link });
  assert.equal(xIntentText(intent), new URL(intent).searchParams.get('text'));
  const split = new URL('https://x.com/intent/post');
  const text = 'A + B 🎉\n\n#B3TR #VeBetterDAO';
  split.searchParams.set('text', text);
  split.searchParams.set('url', link);
  assert.equal(xIntentText(split.toString()), text + ' ' + link);
  assert.equal(xIntentText(null), '');
  assert.equal(xIntentText('not a URL'), '');
  assert.equal(xIntentText('https://x.com/intent/post'), '');
});

test('share-copy labels and manual fallback cover the full locale registry', () => {
  assert.deepEqual(Object.keys(SHARE_TEXT_COPY).sort(), [...SUPPORTED_LOCALES].sort());
  for (const locale of SUPPORTED_LOCALES) {
    const copy = SHARE_TEXT_COPY[locale];
    for (const text of Object.values(copy)) assert.ok(text.trim());
    if (locale !== 'en') assert.notEqual(copy.manual, SHARE_TEXT_COPY.en.manual);
  }
  assert.equal(SHARE_TEXT_COPY.ko.button, '공유 글 복사');
});
