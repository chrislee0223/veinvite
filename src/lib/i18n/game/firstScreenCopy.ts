import { isLocale, type Locale, type SupportedLocale } from '@/lib/i18n/locales';

/**
 * Home for someone without a wallet. The idea is Chris's: a friend who stays active keeps paying off.
 * The last sentence stays, because the friend activity reward needs the inviter's own activity and vote
 * in the same round. Never word it as a fixed or guaranteed income.
 */
type Row = readonly [title: string, earn: string, own: string, week: string];

const FIRST_SCREEN_COPY: Record<SupportedLocale, Row> = {
  en: ['One good friend,\nrewards every week', 'Get B3TR for every round your friend is active.', 'Just be active and vote too!', 'Week {n}'],
  ko: ['잘 초대한 친구 한 명,\n매주 이어지는 보상', '친구가 활동한 라운드마다 B3TR을 받아요.', '나도 활동하고 투표하면 끝!', '{n}주'],
  zh: ['邀请一位好友，\n奖励周周延续', '好友每活跃一轮，你就能获得 B3TR。', '你也保持活跃并投票就行！', '第 {n} 周'],
  hi: ['एक अच्छा दोस्त,\nहर हफ़्ते रिवॉर्ड', 'जिस राउंड में दोस्त सक्रिय रहे, उसमें B3TR पाएँ।', 'बस आप भी सक्रिय रहें और वोट करें!', 'हफ़्ता {n}'],
  es: ['Un buen amigo,\nrecompensas cada semana', 'Recibe B3TR en cada ronda en que tu amigo participe.', '¡Solo participa y vota tú también!', 'Sem. {n}'],
  ja: ['友だち1人の招待が、\n毎週の報酬につながる', '友だちが活動したラウンドごとに B3TR を獲得。', 'あなたも活動して投票するだけ！', '{n}週目'],
  it: ['Un buon amico,\nricompense ogni settimana', 'Ricevi B3TR per ogni round in cui il tuo amico è attivo.', 'Basta essere attivo e votare anche tu!', 'Sett. {n}'],
  tr: ['İyi bir arkadaş,\nher hafta ödül', 'Arkadaşının etkin olduğu her turda B3TR kazan.', 'Sen de etkin ol ve oy ver, yeter!', '{n}. hafta'],
  nl: ['Eén goede vriend,\nelke week beloningen', 'Krijg B3TR voor elke ronde waarin je vriend actief is.', 'Wees zelf ook actief en stem!', 'Week {n}'],
  de: ['Ein guter Freund,\njede Woche Belohnungen', 'Erhalte B3TR für jede Runde, in der dein Freund aktiv ist.', 'Sei einfach auch aktiv und stimm ab!', 'Woche {n}'],
  fr: ['Un bon ami,\nrécompenses hebdo', 'Recevez des B3TR à chaque round où votre ami est actif.', 'Soyez actif et votez aussi, c’est tout !', 'Sem. {n}'],
  ar: ['صديق واحد جيد،\nومكافآت أسبوعًا بعد أسبوع', 'احصل على B3TR في كل جولة ينشط فيها صديقك.', 'فقط كن نشطًا وصوّت أنت أيضًا!', 'الأسبوع {n}'],
  bn: ['একজন ভালো বন্ধু,\nপ্রতি সপ্তাহে রিওয়ার্ড', 'বন্ধু যে রাউন্ডে সক্রিয় থাকে, সেই রাউন্ডে B3TR পান।', 'শুধু আপনিও সক্রিয় থাকুন ও ভোট দিন!', 'সপ্তাহ {n}'],
  pt: ['Um bom amigo,\nrecompensas toda semana', 'Receba B3TR em cada rodada em que seu amigo participar.', 'É só participar e votar também!', 'Sem. {n}'],
  ru: ['Один хороший друг —\nнаграды каждую неделю', 'Получайте B3TR за каждый раунд, в котором друг активен.', 'Просто будьте активны и голосуйте сами!', 'Нед. {n}'],
  id: ['Satu teman yang tepat,\nreward tiap minggu', 'Dapatkan B3TR di setiap ronde saat temanmu aktif.', 'Kamu juga cukup aktif dan memberikan suara!', 'Mgg {n}'],
  vi: ['Một người bạn tốt,\nphần thưởng mỗi tuần', 'Nhận B3TR ở mỗi vòng mà bạn của bạn hoạt động.', 'Chỉ cần bạn cũng hoạt động và bỏ phiếu!', 'Tuần {n}'],
  'zh-tw': ['邀請一位好友，\n獎勵週週延續', '好友每活躍一輪，你就能獲得 B3TR。', '你也保持活躍並投票就行！', '第 {n} 週'],
  sv: ['En bra vän,\nbelöning varje vecka', 'Få B3TR för varje runda din vän är aktiv.', 'Var bara aktiv och rösta du också!', 'Vecka {n}'],
  ro: ['Un prieten bun,\nrecompense săptămânale', 'Primești B3TR pentru fiecare rundă în care prietenul tău e activ.', 'Trebuie doar să fii activ și să votezi și tu!', 'Săpt. {n}'],
  ur: ['ایک اچھا دوست،\nہر ہفتے انعام', 'جس راؤنڈ میں دوست سرگرم رہے، اس میں B3TR پائیں۔', 'بس آپ بھی سرگرم رہیں اور ووٹ دیں!', 'ہفتہ {n}'],
  pcm: ['One correct friend,\nreward every week', 'Collect B3TR for every round wey your friend dey active.', 'Just dey active and vote too!', 'Week {n}'],
  arz: ['صاحب واحد كويس،\nومكافآت كل أسبوع', 'خد B3TR في كل جولة صاحبك ينشط فيها.', 'بس انشط وصوّت إنت كمان!', 'أسبوع {n}'],
  mr: ['एक चांगला मित्र,\nदर आठवड्याला रिवॉर्ड', 'मित्र ज्या राउंडमध्ये सक्रिय असेल त्यात B3TR मिळवा.', 'फक्त तुम्हीही सक्रिय रहा आणि मत द्या!', 'आठवडा {n}'],
  te: ['ఒక మంచి స్నేహితుడు,\nప్రతి వారం రివార్డులు', 'మీ స్నేహితుడు యాక్టివ్‌గా ఉన్న ప్రతి రౌండ్‌కు B3TR పొందండి.', 'మీరూ యాక్టివ్‌గా ఉండి ఓటు వేస్తే చాలు!', 'వారం {n}'],
  sw: ['Rafiki mmoja mzuri,\nzawadi kila wiki', 'Pata B3TR kwa kila raundi ambayo rafiki yako anashiriki.', 'Wewe pia shiriki na upige kura tu!', 'Wiki {n}'],
  ha: ['Aboki ɗaya nagari,\nlada kowane mako', 'Samu B3TR a kowane zagaye da abokinka ya yi aiki.', 'Kai ma ka yi aiki ka kuma yi zaɓe kawai!', 'Mako {n}'],
  el: ['Ένας καλός φίλος,\nεβδομαδιαίες ανταμοιβές', 'Πάρε B3TR για κάθε γύρο που ο φίλος σου είναι ενεργός.', 'Απλώς γίνε ενεργός και ψήφισε κι εσύ!', 'Εβδ. {n}'],
  cs: ['Jeden dobrý přítel,\nodměny každý týden', 'Získej B3TR za každé kolo, ve kterém je tvůj přítel aktivní.', 'Stačí být aktivní a hlasovat taky!', '{n}. týden'],
};

export function firstScreenCopy(locale: Locale): Row {
  return FIRST_SCREEN_COPY[isLocale(locale) ? locale : 'en'];
}
