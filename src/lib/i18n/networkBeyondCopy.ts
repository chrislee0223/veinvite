import { isLocale, type Locale, type SupportedLocale } from '@/lib/i18n/locales';

/** Under a network where nobody has invited anybody yet. Five is the number of levels that count for rewards. */
const NETWORK_BEYOND_COPY: Record<SupportedLocale, readonly [title: string, text: string]> = {
  en: ['It goes on to friends of friends', 'Your rewards grow when friends of your friends are active too. Up to 5 levels.'],
  ko: ['친구의 친구까지 이어져요', '친구가 초대한 친구가 활동해도 보상이 커져요. 5단계까지 이어져요.'],
  zh: ['好友的好友也会连进来', '好友邀请的好友保持活跃，你的奖励也会增加。最多 5 级。'],
  hi: ['दोस्तों के दोस्तों तक जुड़ता है', 'आपके दोस्त के बुलाए दोस्त सक्रिय हों, तब भी रिवॉर्ड बढ़ता है। 5 लेवल तक।'],
  es: ['Llega hasta los amigos de tus amigos', 'Tus recompensas crecen cuando también participan los amigos de tus amigos. Hasta 5 niveles.'],
  ja: ['友だちの友だちまでつながる', '友だちが招待した友だちの活動でも報酬が増えます。レベル5まで。'],
  it: ['Arriva fino agli amici degli amici', 'Le tue ricompense crescono anche quando sono attivi gli amici dei tuoi amici. Fino a 5 livelli.'],
  tr: ['Arkadaşlarının arkadaşlarına uzanır', 'Arkadaşlarının davet ettikleri etkin olunca da ödülün artar. 5 seviyeye kadar.'],
  nl: ['Het loopt door tot vrienden van vrienden', 'Je beloningen groeien ook als vrienden van je vrienden actief zijn. Tot 5 niveaus.'],
  de: ['Es reicht bis zu Freunden von Freunden', 'Deine Belohnungen wachsen auch, wenn Freunde deiner Freunde aktiv sind. Bis zu 5 Stufen.'],
  fr: ['Jusqu’aux amis de vos amis', 'Vos récompenses augmentent aussi quand les amis de vos amis sont actifs. Jusqu’à 5 niveaux.'],
  ar: ['تمتد إلى أصدقاء أصدقائك', 'تزيد مكافآتك أيضًا عندما ينشط أصدقاء أصدقائك. حتى 5 مستويات.'],
  bn: ['বন্ধুর বন্ধু পর্যন্ত পৌঁছায়', 'বন্ধুর আমন্ত্রিত বন্ধুরা সক্রিয় থাকলেও আপনার রিওয়ার্ড বাড়ে। 5 লেভেল পর্যন্ত।'],
  pt: ['Vai até os amigos dos amigos', 'Suas recompensas também crescem quando os amigos dos seus amigos participam. Até 5 níveis.'],
  ru: ['Доходит до друзей друзей', 'Награды растут и тогда, когда активны друзья ваших друзей. До 5 уровней.'],
  id: ['Tersambung sampai teman dari teman', 'Reward kamu juga bertambah saat teman dari temanmu aktif. Hingga 5 level.'],
  vi: ['Nối đến cả bạn của bạn bè', 'Phần thưởng cũng tăng khi bạn của bạn bè bạn hoạt động. Tối đa 5 cấp.'],
  'zh-tw': ['好友的好友也會連進來', '好友邀請的好友保持活躍，你的獎勵也會增加。最多 5 層。'],
  sv: ['Det når ända till vänners vänner', 'Dina belöningar växer också när dina vänners vänner är aktiva. Upp till 5 nivåer.'],
  ro: ['Ajunge până la prietenii prietenilor', 'Recompensele tale cresc și când sunt activi prietenii prietenilor tăi. Până la 5 niveluri.'],
  ur: ['دوستوں کے دوستوں تک پھیلتا ہے', 'آپ کے دوست کے بلائے ہوئے دوست سرگرم ہوں تب بھی انعام بڑھتا ہے۔ 5 لیول تک۔'],
  pcm: ['E dey reach friends of your friends', 'Your reward dey grow too when friends of your friends dey active. Up to 5 levels.'],
  arz: ['بتوصل لأصحاب أصحابك', 'مكافآتك بتزيد كمان لما أصحاب أصحابك ينشطوا. لحد 5 مستويات.'],
  mr: ['मित्रांच्या मित्रांपर्यंत पोहोचते', 'मित्राने बोलावलेले मित्र सक्रिय असले तरीही तुमचे रिवॉर्ड वाढते. 5 लेव्हलपर्यंत.'],
  te: ['స్నేహితుల స్నేహితుల వరకు సాగుతుంది', 'మీ స్నేహితులు ఆహ్వానించిన వారు యాక్టివ్‌గా ఉన్నా మీ రివార్డులు పెరుగుతాయి. 5 లెవెల్‌ల వరకు.'],
  sw: ['Hufika hadi marafiki wa marafiki', 'Zawadi zako hukua pia marafiki wa marafiki zako wanaposhiriki. Hadi ngazi 5.'],
  ha: ['Tana kaiwa har abokan abokai', 'Ladanka na ƙaruwa kuma idan abokan abokanka suna aiki. Har zuwa mataki 5.'],
  el: ['Φτάνει ως τους φίλους των φίλων', 'Οι ανταμοιβές σου μεγαλώνουν και όταν είναι ενεργοί οι φίλοι των φίλων σου. Έως 5 επίπεδα.'],
  cs: ['Sahá až k přátelům přátel', 'Odměny ti rostou, i když jsou aktivní přátelé tvých přátel. Až 5 úrovní.'],
};

export function networkBeyondCopy(locale: Locale): readonly [title: string, text: string] {
  return NETWORK_BEYOND_COPY[isLocale(locale) ? locale : 'en'];
}
