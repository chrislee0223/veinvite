import { isLocale, type Locale, type SupportedLocale } from '@/lib/i18n/locales';

/** label, what to do while it is short, which rounds count ({n} is read from the chain). */
type Row = readonly [label: string, short: string, recent: string];

const ACTIVITY_COPY: Record<SupportedLocale, Row> = {
  en: ['Activity', 'Use apps a little more to vote', 'Only the last {n} rounds count'],
  ko: ['활동', '투표하려면 앱을 조금 더 이용해 주세요', '최근 {n}라운드 활동만 세요'],
  zh: ['活跃度', '再多用一些应用才能投票', '只计算最近 {n} 轮'],
  'zh-tw': ['活躍度', '再多用一些應用程式才能投票', '只計算最近 {n} 輪'],
  ja: ['活動', '投票するには、アプリをもう少し使ってください', '直近{n}ラウンドの活動だけ数えます'],
  hi: ['गतिविधि', 'वोट के लिए ऐप थोड़ा और इस्तेमाल करें', 'सिर्फ़ पिछले {n} राउंड गिने जाते हैं'],
  mr: ['सहभाग', 'मत देण्यासाठी ॲप्स थोडे अजून वापरा', 'फक्त मागील {n} राउंड मोजले जातात'],
  bn: ['কার্যকলাপ', 'ভোট দিতে অ্যাপ আরেকটু ব্যবহার করুন', 'শুধু শেষ {n} রাউন্ড গোনা হয়'],
  te: ['యాక్టివిటీ', 'ఓటు వేయడానికి యాప్‌లను ఇంకొంచెం వాడండి', 'చివరి {n} రౌండ్లు మాత్రమే లెక్కిస్తారు'],
  es: ['Actividad', 'Usa un poco más las apps para votar', 'Solo cuentan las últimas {n} rondas'],
  it: ['Attività', 'Usa ancora un po’ le app per votare', 'Contano solo gli ultimi {n} round'],
  nl: ['Activiteit', 'Gebruik apps nog iets meer om te stemmen', 'Alleen de laatste {n} rondes tellen'],
  de: ['Aktivität', 'Nutze Apps noch etwas mehr, um abzustimmen', 'Nur die letzten {n} Runden zählen'],
  fr: ['Activité', 'Utilisez encore un peu les apps pour voter', 'Seuls les {n} derniers rounds comptent'],
  pt: ['Atividade', 'Use os apps mais um pouco para votar', 'Só contam as últimas {n} rodadas'],
  ro: ['Activitate', 'Folosește aplicațiile încă puțin ca să votezi', 'Contează doar ultimele {n} runde'],
  sv: ['Aktivitet', 'Använd appar lite mer för att rösta', 'Bara de senaste {n} rundorna räknas'],
  cs: ['Aktivita', 'Pro hlasování ještě trochu používej aplikace', 'Počítají se jen poslední {n} kola'],
  el: ['Δραστηριότητα', 'Χρησιμοποίησε λίγο ακόμη τις εφαρμογές για να ψηφίσεις', 'Μετρούν μόνο οι τελευταίοι {n} γύροι'],
  ru: ['Активность', 'Чтобы голосовать, ещё немного попользуйтесь приложениями', 'Считаются только последние {n} раунда'],
  tr: ['Etkinlik', 'Oy vermek için uygulamaları biraz daha kullan', 'Yalnızca son {n} tur sayılır'],
  ar: ['النشاط', 'استخدم التطبيقات أكثر قليلًا لتتمكن من التصويت', 'تُحتسب آخر {n} جولات فقط'],
  arz: ['النشاط', 'استخدم التطبيقات شوية كمان عشان تصوّت', 'بيتحسب آخر {n} جولات بس'],
  ur: ['سرگرمی', 'ووٹ کے لیے ایپس تھوڑی اور استعمال کریں', 'صرف پچھلے {n} راؤنڈ گنے جاتے ہیں'],
  id: ['Aktivitas', 'Pakai aplikasi sedikit lagi untuk memberi suara', 'Hanya {n} ronde terakhir yang dihitung'],
  vi: ['Hoạt động', 'Dùng ứng dụng thêm một chút để bỏ phiếu', 'Chỉ tính {n} vòng gần nhất'],
  pcm: ['Activity', 'Use apps small more make you fit vote', 'Na only di last {n} rounds dey count'],
  sw: ['Shughuli', 'Tumia programu kidogo zaidi ili upige kura', 'Raundi {n} za mwisho tu ndizo zinahesabiwa'],
  ha: ['Ayyuka', 'Ƙara amfani da manhajoji kaɗan don ka yi zaɓe', 'Zagaye {n} na ƙarshe kawai ake ƙidayawa'],
};

export function activityCopy(locale: Locale, rounds: number) {
  const [label, short, recent] = (isLocale(locale) ? ACTIVITY_COPY[locale] : undefined) ?? ACTIVITY_COPY.en;
  return { label, short, recent: recent.replace('{n}', String(rounds)) };
}
