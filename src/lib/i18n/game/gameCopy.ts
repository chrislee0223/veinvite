import { isLocale, type Locale } from '@/lib/i18n/locales';

import { GAME_COPY_EUROPE } from './europe';
import { GAME_COPY_ASIA } from './asia';
import { GAME_COPY_OTHER } from './other';
import type { GameCopy } from './types';

const GAME_COPY = {
  ...GAME_COPY_EUROPE,
  ...GAME_COPY_ASIA,
  ...GAME_COPY_OTHER,
};

export function gameCopy(locale: Locale): GameCopy {
  return (isLocale(locale) ? GAME_COPY[locale] : undefined) ?? GAME_COPY_EUROPE.en!;
}
