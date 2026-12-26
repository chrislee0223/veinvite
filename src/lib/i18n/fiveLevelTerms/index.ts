import { LEGAL_COPY, type LegalDocumentKind } from '../legalCopy';
import type { SupportedLocale } from '../locales';
import { sw, ha, pcm } from './african';
import { ar, arz, ur } from './arabicScript';
import { bn, te } from './bengaliTelugu';
import { hi, mr } from './devanagari';
import { en, ko, ja, zh, zhTw } from './eastAsian';
import { de, nl, sv, cs, ru } from './germanicSlavic';
import { es, pt, it, fr, ro } from './romance';
import { id, vi } from './southeastAsian';
import { tr, el } from './turkishGreek';
import type { FiveLevelTerms } from './types';

const TERMS: Record<SupportedLocale, FiveLevelTerms> = {
  en, ko, ja, zh, 'zh-tw': zhTw, es, pt, it, fr, ro, de, nl, sv, cs, ru, id, vi, tr, el, sw, ha, pcm, ar, arz, ur, hi, mr, bn, te,
};

/** The day the five-level rewards start. Shown only when those rewards are on. Correct it if the start moves. */
export const FIVE_LEVEL_TERMS_DATE = '2026-12-28';

/** The legal text to show: the Terms change only once the five-level rewards are on. */
export function legalDocumentCopy(kind: LegalDocumentKind, locale: SupportedLocale, fiveLevel: boolean) {
  const copy = LEGAL_COPY[kind][locale] ?? LEGAL_COPY[kind].en;
  if (kind !== 'terms' || !fiveLevel) return copy;
  const next = TERMS[locale] ?? TERMS.en;
  const [eligibility, rewards, limits, ...rest] = copy.sections;
  return {
    ...copy,
    updated: FIVE_LEVEL_TERMS_DATE,
    intro: next.intro,
    sections: [
      { ...eligibility, body: next.eligibility },
      { ...rewards, body: next.rewards },
      limits,
      { heading: next.claimHeading, body: next.claim },
      ...rest,
    ],
  };
}
