import { displayB3tr } from '../rewards/multilevelSharePolicy.ts';
import { isRtlLocale, type Locale, type SupportedLocale } from './locales.ts';
import { ha, pcm, sw } from './roundReward/african.ts';
import { ar, arz, ur } from './roundReward/arabicScript.ts';
import { en, ja, ko, zh, zhTw } from './roundReward/eastAsian.ts';
import { cs, de, nl, ru, sv } from './roundReward/germanicSlavic.ts';
import { bn, te } from './roundReward/bengaliTelugu.ts';
import { hi, mr } from './roundReward/devanagari.ts';
import { es, fr, it, pt, ro } from './roundReward/romance.ts';
import { id, vi } from './roundReward/southeastAsian.ts';
import { el, tr } from './roundReward/turkishGreek.ts';
import type { RoundRewardCopy } from './roundReward/types.ts';

export const ROUND_REWARD_COPY: Record<SupportedLocale, RoundRewardCopy> = {
  en, ko, zh, hi, es, ja, it, tr, nl, de, fr, ar, bn, pt, ru, id, vi, 'zh-tw': zhTw,
  sv, ro, ur, pcm, arz, mr, te, sw, ha, el, cs,
};

export const roundRewardCopy = (locale: Locale): RoundRewardCopy =>
  ROUND_REWARD_COPY[locale as SupportedLocale] ?? en;

/** Numbers stay left-to-right and in one piece inside every script. */
export const fill = (text: string, value: number): string =>
  text.replace(/\{(?:round|n)\}/u, String(value));

/** Right-to-left text would otherwise put the unit before the number. */
export const b3trText = (locale: Locale, wei: string, sign = ''): string => {
  const text = `${sign}${displayB3tr(wei)} B3TR`;
  return isRtlLocale(locale) ? `\u2066${text}\u2069` : text;
};

// Browsers without data for these languages would silently use the device language.
const DATE_LOCALE: Partial<Record<string, string>> = { arz: 'ar-EG', pcm: 'en-NG', ha: 'ha-NG', zh: 'zh-CN', pt: 'pt-BR' };

/** The digits match the amounts beside them. */
export const roundRewardTime = (locale: Locale, value: string): string =>
  new Date(value).toLocaleString((DATE_LOCALE[locale] ?? locale) + '-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });
