import { isRtlLocale, type Locale, type SupportedLocale } from './locales.ts';

/**
 * Home during the first five-level round only. New missions are paid from the next round's pool, so the
 * card shows an estimate of it and names no round: [title, how the leader reward is earned].
 */
const COPY: Record<SupportedLocale, readonly [title: string, leader: string]> = {
  en: ['Reward pool', 'Each round, earn for the most successful direct invites among inviters who use VeBetter and vote.'],
  ko: ['보상 풀', '라운드마다 활동하고 투표한 초대자 중 직접 초대 성공이 가장 많으면 보상을 받아요.'],
  zh: ['奖励池', '每轮使用 VeBetter 并投票的邀请人中，直接邀请成功人数最多者可获得奖励。'],
  hi: ['रिवॉर्ड पूल', 'हर राउंड में VeBetter इस्तेमाल करके वोट करने वालों में सबसे ज़्यादा सफल सीधे आमंत्रण पर रिवॉर्ड मिलता है।'],
  es: ['Fondo de recompensas', 'En cada ronda gana quien logra más invitaciones directas entre quienes usan VeBetter y votan.'],
  ja: ['報酬プール', 'ラウンドごとに、活動して投票した招待者のうち、直接招待の成功数が最も多いと受け取れます。'],
  it: ['Fondo ricompense', 'In ogni round guadagna chi ottiene più inviti diretti riusciti tra chi usa VeBetter e vota.'],
  tr: ['Ödül havuzu', 'Her turda VeBetter’ı kullanıp oy verenler arasında en çok başarılı doğrudan daveti yapan kazanır.'],
  nl: ['Beloningspot', 'Elke ronde verdien je met de meeste geslaagde directe uitnodigingen onder wie VeBetter gebruikt en stemt.'],
  de: ['Belohnungspool', 'In jeder Runde verdienst du mit den meisten erfolgreichen direkten Einladungen unter allen, die VeBetter nutzen und abstimmen.'],
  fr: ['Cagnotte', 'À chaque round, gagnez en réussissant le plus d’invitations directes parmi ceux qui utilisent VeBetter et votent.'],
  ar: ['صندوق المكافآت', 'في كل جولة تحصل على مكافأة إذا حققت أكبر عدد من الدعوات المباشرة الناجحة بين الداعين الذين استخدموا VeBetter وصوّتوا.'],
  bn: ['রিওয়ার্ড পুল', 'প্রতি রাউন্ডে VeBetter ব্যবহার করে ভোট দেওয়া আমন্ত্রণকারীদের মধ্যে সবচেয়ে বেশি সফল সরাসরি আমন্ত্রণ হলে রিওয়ার্ড পাবেন।'],
  pt: ['Fundo de recompensas', 'Em cada rodada, ganha quem tiver mais convites diretos concluídos entre quem usa o VeBetter e vota.'],
  ru: ['Призовой фонд', 'В каждом раунде награду получает тот, у кого больше всего успешных прямых приглашений среди тех, кто пользовался VeBetter и голосовал.'],
  id: ['Dana reward', 'Di setiap ronde, dapatkan reward jika undangan langsung kamu paling banyak berhasil di antara pengundang yang memakai VeBetter dan memberikan suara.'],
  vi: ['Quỹ thưởng', 'Mỗi vòng, nhận thưởng khi có nhiều lời mời trực tiếp thành công nhất trong số người mời đã dùng VeBetter và bỏ phiếu.'],
  'zh-tw': ['獎勵池', '每輪使用 VeBetter 並投票的邀請人中，直接邀請成功人數最多的人可獲得獎勵。'],
  sv: ['Belöningspott', 'Varje runda tjänar du om du har flest lyckade direkta inbjudningar bland dem som använder VeBetter och röstar.'],
  ro: ['Fond de recompense', 'În fiecare rundă câștigă cine are cele mai multe invitații directe reușite dintre cei care folosesc VeBetter și votează.'],
  ur: ['انعامی فنڈ', 'ہر راؤنڈ میں VeBetter استعمال کرنے اور ووٹ دینے والوں میں سب سے زیادہ کامیاب براہِ راست دعوتوں پر انعام ملتا ہے۔'],
  pcm: ['Reward pool', 'Every round, you go earn if your direct invites wey succeed pass, among people wey use VeBetter and vote.'],
  arz: ['صندوق المكافآت', 'في كل جولة بتكسب لو عندك أكتر دعوات مباشرة ناجحة بين اللي استخدموا VeBetter وصوّتوا.'],
  mr: ['रिवॉर्ड पूल', 'प्रत्येक राउंडमध्ये VeBetter वापरून मत देणाऱ्यांमध्ये सर्वाधिक यशस्वी थेट आमंत्रणे असल्यास रिवॉर्ड मिळतो.'],
  te: ['రివార్డ్ పూల్', 'ప్రతి రౌండ్‌లో VeBetter వాడి ఓటు వేసిన వారిలో మీ నేరుగా చేసిన విజయవంతమైన ఆహ్వానాలు అందరికంటే ఎక్కువ ఉంటే రివార్డ్ వస్తుంది.'],
  sw: ['Mfuko wa zawadi', 'Kila raundi, pata zawadi ukiwa na mialiko ya moja kwa moja iliyofaulu zaidi kati ya waalikaji waliotumia VeBetter na kupiga kura.'],
  ha: ['Asusun lada', 'A kowane zagaye, za ka samu lada idan ka fi yawan gayyatar kai tsaye da ta yi nasara cikin waɗanda suka yi amfani da VeBetter suka kaɗa ƙuri’a.'],
  el: ['Ταμείο ανταμοιβών', 'Σε κάθε γύρο κερδίζει όποιος έχει τις περισσότερες επιτυχημένες άμεσες προσκλήσεις ανάμεσα σε όσους χρησιμοποιούν το VeBetter και ψηφίζουν.'],
  cs: ['Fond odměn', 'V každém kole získá odměnu ten, kdo má nejvíc úspěšných přímých pozvánek mezi těmi, kdo používají VeBetter a hlasují.'],
};

export const firstRoundCopy = (locale: Locale) => COPY[locale as SupportedLocale] ?? COPY.en;

const ABOUT: Partial<Record<Locale, string>> = { ko: '약 ', ja: '約', zh: '约', 'zh-tw': '約' };
/** Languages that read a comma as the decimal sign get no separator. */
const DECIMAL_COMMA: readonly string[] = ['de', 'es', 'fr', 'it', 'nl', 'pt', 'ro', 'ru', 'cs', 'sv', 'el', 'tr', 'id', 'vi'];

/** A whole, rounded amount: decimals would make an estimate look exact. */
export const wholeB3tr = (locale: Locale, amount: number, about = false): string => {
  const digits = DECIMAL_COMMA.includes(locale) ? String(amount) : amount.toLocaleString('en-US');
  const text = `${about ? ABOUT[locale] ?? '~' : ''}${digits} B3TR`;
  return isRtlLocale(locale) ? `\u2066${text}\u2069` : text;
};
