import type { Locale, SupportedLocale } from './locales';

/** Shown for the first five-level round only: its whole pool is shared under the earlier policy. */
const COPY: Record<SupportedLocale, string> = {
  en: 'This round’s pool is shared the previous way. The new rewards start next round.',
  ko: '이번 라운드의 풀은 기존 방식으로 나눠요. 새 보상은 다음 라운드부터 시작돼요.',
  zh: '本轮奖励池按原有方式分配，新奖励从下一轮开始。',
  hi: 'इस राउंड का पूल पुराने तरीके से बाँटा जाएगा। नए इनाम अगले राउंड से शुरू होंगे।',
  es: 'El fondo de esta ronda se reparte como hasta ahora. Las nuevas recompensas empiezan en la próxima ronda.',
  ja: '今ラウンドのプールはこれまでの方式で分配します。新しい報酬は次のラウンドから始まります。',
  it: 'Il fondo di questo round viene diviso come prima. Le nuove ricompense iniziano dal prossimo round.',
  tr: 'Bu turun havuzu önceki yöntemle paylaştırılır. Yeni ödüller bir sonraki turda başlar.',
  nl: 'De pot van deze ronde wordt nog op de oude manier verdeeld. De nieuwe beloningen starten volgende ronde.',
  de: 'Der Pool dieser Runde wird noch wie bisher verteilt. Die neuen Prämien starten in der nächsten Runde.',
  fr: 'La cagnotte de ce round est répartie comme avant. Les nouvelles récompenses commencent au prochain round.',
  ar: 'تُوزَّع مكافآت هذه الجولة بالطريقة السابقة. تبدأ المكافآت الجديدة من الجولة القادمة.',
  bn: 'এই রাউন্ডের পুল আগের নিয়মে ভাগ করা হবে। নতুন রিওয়ার্ড পরের রাউন্ড থেকে শুরু হবে।',
  pt: 'O fundo desta rodada é dividido como antes. As novas recompensas começam na próxima rodada.',
  ru: 'Пул этого раунда распределяется по-прежнему. Новые награды начнутся со следующего раунда.',
  id: 'Dana ronde ini dibagi dengan cara sebelumnya. Reward baru dimulai pada ronde berikutnya.',
  vi: 'Quỹ của vòng này được chia theo cách cũ. Phần thưởng mới bắt đầu từ vòng sau.',
  'zh-tw': '本輪獎勵池按原有方式分配，新獎勵從下一輪開始。',
  sv: 'Den här rundans pott delas som tidigare. De nya belöningarna börjar nästa runda.',
  ro: 'Fondul acestei runde se împarte ca până acum. Noile recompense încep din runda următoare.',
  ur: 'اس راؤنڈ کا فنڈ پرانے طریقے سے تقسیم ہوگا۔ نئے انعامات اگلے راؤنڈ سے شروع ہوں گے۔',
  pcm: 'Dem go share this round pool the old way. New rewards go start next round.',
  arz: 'مكافآت الجولة دي بتتوزع بالطريقة القديمة. المكافآت الجديدة هتبدأ من الجولة الجاية.',
  mr: 'या राउंडचा पूल आधीच्या पद्धतीने वाटला जाईल. नवीन रिवॉर्ड पुढच्या राउंडपासून सुरू होतील.',
  te: 'ఈ రౌండ్ పూల్‌ను పాత పద్ధతిలో పంచుతాం. కొత్త రివార్డులు తర్వాతి రౌండ్ నుంచి మొదలవుతాయి.',
  sw: 'Mfuko wa raundi hii unagawanywa kwa njia ya awali. Zawadi mpya zinaanza raundi ijayo.',
  ha: 'Ana raba asusun wannan zagaye ta tsohuwar hanya. Sabbin lada za su fara a zagaye na gaba.',
  el: 'Το ταμείο αυτού του γύρου μοιράζεται όπως πριν. Οι νέες ανταμοιβές ξεκινούν στον επόμενο γύρο.',
  cs: 'Odměny tohoto kola se dělí jako dosud. Nové odměny začnou příští kolo.',
};

export const firstRoundCopy = (locale: Locale): string => COPY[locale as SupportedLocale] ?? COPY.en;
