import assert from 'node:assert/strict';
import test from 'node:test';
import { SUPPORTED_LOCALES } from '../src/lib/i18n/locales.ts';
import { ROUND_REWARD_COPY, fill, roundRewardCopy, roundRewardTime } from '../src/lib/i18n/roundRewardCopy.ts';

const en = ROUND_REWARD_COPY.en;
const placeholders = (text) => [...text.matchAll(/\{\w+\}/gu)].map(([found]) => found);

test('round reward wording exists in every language with the same placeholders', () => {
  assert.deepEqual(Object.keys(ROUND_REWARD_COPY).sort(), [...SUPPORTED_LOCALES].sort());
  for (const locale of SUPPORTED_LOCALES) {
    const copy = ROUND_REWARD_COPY[locale];
    assert.deepEqual(Object.keys(copy).sort(), Object.keys(en).sort(), locale);
    for (const [key, text] of Object.entries(copy)) {
      assert.ok(text.trim() === text && text, `${locale}.${key}`);
      assert.deepEqual(placeholders(text), placeholders(en[key]), `${locale}.${key}`);
    }
  }
});

test('no full sentence was left in English', () => {
  for (const locale of SUPPORTED_LOCALES.filter((code) => code !== 'en')) {
    for (const [key, text] of Object.entries(ROUND_REWARD_COPY[locale])) {
      if (en[key].split(' ').length > 5) assert.notEqual(text, en[key], `${locale}.${key}`);
    }
  }
});

test('brand names, currency and time limits survive translation', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const copy = ROUND_REWARD_COPY[locale];
    assert.match(copy.whyActive, /VeBetter/u, locale);
    assert.match(copy.paidNote, /X/u, locale);
    assert.doesNotMatch(copy.paidNote, /B3TR|·/u, locale);
    assert.match(copy.unlockHint, /dApp/iu, locale);
    for (const key of ['connectFirst', 'shareHow', 'postFound', 'madePrivate', 'deleted', 'edited']) {
      assert.match(copy[key], /24/u, `${locale}.${key}`);
    }
  }
});

test('round numbers and times use the same digits as the amounts', () => {
  assert.equal(fill(roundRewardCopy('ko').noticeTitle, 128), '128라운드 보상을 받을 수 있어요');
  for (const locale of SUPPORTED_LOCALES) {
    assert.match(roundRewardTime(locale, '2026-12-25T03:00:00Z'), /(?:20)?26/u, locale);
  }
  assert.equal(roundRewardCopy('unknown'), en);
});
