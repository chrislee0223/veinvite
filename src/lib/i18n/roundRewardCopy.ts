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

// A delayed settlement has its own receiving window, which need not end with the current round.
const lateClaimUntil:Record<SupportedLocale,string>={
 en:'Claim by at least {date}',ko:'최소 {date}까지 수령할 수 있어요',zh:'至少可领取至 {date}',hi:'कम से कम {date} तक प्राप्त करें',
 es:'Disponible al menos hasta {date}',ja:'少なくとも {date} まで受取可能',it:'Disponibile almeno fino al {date}',tr:'En az {date} tarihine kadar alınabilir',
 nl:'Beschikbaar tot minstens {date}',de:'Mindestens bis {date} verfügbar',fr:'Disponible au moins jusqu’au {date}',ar:'متاح للاستلام حتى {date} على الأقل',
 bn:'অন্তত {date} পর্যন্ত গ্রহণ করা যাবে',pt:'Disponível pelo menos até {date}',ru:'Доступно как минимум до {date}',id:'Bisa diklaim setidaknya sampai {date}',
 vi:'Có thể nhận ít nhất đến {date}','zh-tw':'至少可領取至 {date}',sv:'Tillgängligt minst till {date}',ro:'Disponibil cel puțin până la {date}',
 ur:'کم از کم {date} تک وصول کر سکتے ہیں',pcm:'You fit collect am reach at least {date}',arz:'تقدر تستلم لحد {date} على الأقل',
 mr:'किमान {date} पर्यंत घेता येईल',te:'కనీసం {date} వరకు తీసుకోవచ్చు',sw:'Dai angalau hadi {date}',ha:'Za a iya karɓa har aƙalla {date}',
 el:'Διαθέσιμο τουλάχιστον έως {date}',cs:'K vyzvednutí nejméně do {date}',
};
export function claimWindowLabel(locale:Locale,row:{lateWindow?:boolean;awaitingBoundary?:boolean;closes?:string}){
 if(row.lateWindow&&row.closes)
   return (lateClaimUntil[locale as SupportedLocale]??lateClaimUntil.en).replace('{date}',roundRewardTime(locale,row.closes));
 return roundRewardCopy(locale).claimBefore;
}
