import { ENTRY_REJECTION_COPY } from './entryRejectionCopy';
import type { Locale, SupportedLocale } from './locales';

/** Entry wording from the five-level round on, when only first-time VeBetterDAO users can join. */
const COPY: Record<SupportedLocale, { reassurance: string; reason: string }> = {
  en: { reassurance: 'New to VeBetterDAO? We check eligibility and guide you step by step.', reason: 'Earlier VeBetterDAO activity was found, and invites are only for first-time users.' },
  ko: { reassurance: 'VeBetterDAO가 처음이어도 괜찮아요. 자격 확인 후 한 단계씩 안내해 드려요.', reason: '이전 VeBetterDAO 활동 이력이 확인됐어요. 초대는 처음 시작하는 분만 참여할 수 있어요.' },
  zh: { reassurance: '第一次使用 VeBetterDAO？我们会先确认资格，再一步步带你完成。', reason: '检测到此前的 VeBetterDAO 活动，邀请仅限首次使用的新用户参与。' },
  hi: { reassurance: 'VeBetterDAO पर नए हैं? हम पहले पात्रता जाँचेंगे और फिर हर चरण में मार्गदर्शन करेंगे।', reason: 'पहले की VeBetterDAO गतिविधि मिली है, और आमंत्रण केवल पहली बार आने वाले उपयोगकर्ताओं के लिए हैं।' },
  es: { reassurance: '¿Eres nuevo en VeBetterDAO? Comprobamos tu elegibilidad y te guiamos paso a paso.', reason: 'Se detectó actividad anterior en VeBetterDAO y las invitaciones son solo para usuarios nuevos.' },
  ja: { reassurance: 'VeBetterDAOが初めてでも大丈夫です。参加条件を確認してから順番にご案内します。', reason: '過去のVeBetterDAO活動が確認されました。招待に参加できるのは初めての方のみです。' },
  it: { reassurance: 'Sei nuovo su VeBetterDAO? Verifichiamo l’idoneità e ti guidiamo passo dopo passo.', reason: 'È stata rilevata attività precedente su VeBetterDAO e gli inviti sono riservati ai nuovi utenti.' },
  tr: { reassurance: 'VeBetterDAO’da yeni misin? Uygunluğunu kontrol edip adım adım yönlendiriyoruz.', reason: 'Daha önceki VeBetterDAO etkinliği tespit edildi. Davetler yalnızca ilk kez katılanlar içindir.' },
  nl: { reassurance: 'Nieuw bij VeBetterDAO? We controleren eerst of je in aanmerking komt en begeleiden je daarna stap voor stap.', reason: 'Er is eerdere VeBetterDAO-activiteit gevonden en uitnodigingen zijn alleen voor nieuwe gebruikers.' },
  de: { reassurance: 'Neu bei VeBetterDAO? Wir prüfen zuerst deine Teilnahmeberechtigung und führen dich dann Schritt für Schritt durch den Ablauf.', reason: 'Es wurde frühere VeBetterDAO-Aktivität festgestellt. Einladungen gelten nur für neue Nutzer.' },
  fr: { reassurance: 'Vous découvrez VeBetterDAO ? Nous vérifions votre éligibilité puis vous guidons étape par étape.', reason: 'Une activité antérieure sur VeBetterDAO a été détectée et les invitations sont réservées aux nouveaux utilisateurs.' },
  ar: { reassurance: 'جديد على VeBetterDAO؟ نتحقق من أهليتك ونرشدك خطوة بخطوة.', reason: 'تم العثور على نشاط سابق في VeBetterDAO، والدعوات مخصّصة للمستخدمين الجدد فقط.' },
  bn: { reassurance: 'VeBetterDAO-তে নতুন? আমরা যোগ্যতা যাচাই করে ধাপে ধাপে নির্দেশনা দেব।', reason: 'আগের VeBetterDAO কার্যকলাপ পাওয়া গেছে, আর আমন্ত্রণ শুধু নতুন ব্যবহারকারীদের জন্য।' },
  pt: { reassurance: 'Novo no VeBetterDAO? Verificamos sua elegibilidade e orientamos você passo a passo.', reason: 'Foi encontrada atividade anterior no VeBetterDAO, e os convites são apenas para novos usuários.' },
  ru: { reassurance: 'Впервые в VeBetterDAO? Мы проверим соответствие условиям и проведём вас по шагам.', reason: 'Обнаружена прежняя активность в VeBetterDAO, а приглашения доступны только новым пользователям.' },
  id: { reassurance: 'Baru di VeBetterDAO? Kami memeriksa kelayakan dan memandu Anda langkah demi langkah.', reason: 'Aktivitas VeBetterDAO sebelumnya ditemukan, dan undangan hanya untuk pengguna baru.' },
  vi: { reassurance: 'Mới dùng VeBetterDAO? Chúng tôi sẽ kiểm tra điều kiện và hướng dẫn bạn từng bước.', reason: 'Đã phát hiện hoạt động VeBetterDAO trước đây, và lời mời chỉ dành cho người dùng mới.' },
  'zh-tw': { reassurance: '第一次使用 VeBetterDAO？我們會檢查資格並一步一步引導你。', reason: '偵測到先前的 VeBetterDAO 活動，邀請僅限首次使用的新使用者參與。' },
  sv: { reassurance: 'Ny i VeBetterDAO? Vi kontrollerar behörigheten och guidar dig steg för steg.', reason: 'Tidigare aktivitet i VeBetterDAO upptäcktes, och inbjudningar gäller bara nya användare.' },
  ro: { reassurance: 'Ești nou în VeBetterDAO? Îți verificăm eligibilitatea și te ghidăm pas cu pas.', reason: 'A fost detectată activitate VeBetterDAO anterioară, iar invitațiile sunt doar pentru utilizatori noi.' },
  ur: { reassurance: 'VeBetterDAO پر نئے ہیں؟ ہم اہلیت چیک کریں گے اور قدم بہ قدم رہنمائی کریں گے۔', reason: 'پہلے کی VeBetterDAO سرگرمی ملی ہے، اور دعوتیں صرف نئے صارفین کے لیے ہیں۔' },
  pcm: { reassurance: 'You new for VeBetterDAO? We go check if you qualify and guide you step by step.', reason: 'We see old VeBetterDAO activity, and invites na only for people wey dey start for the first time.' },
  arz: { reassurance: 'جديد على VeBetterDAO؟ هنراجع أهليتك ونمشي معاك خطوة بخطوة.', reason: 'لقينا نشاط قديم على VeBetterDAO، والدعوات للمستخدمين الجداد بس.' },
  mr: { reassurance: 'VeBetterDAO वर नवीन आहात? आम्ही पात्रता तपासून तुम्हाला प्रत्येक पायरीवर मार्गदर्शन करू.', reason: 'आधीची VeBetterDAO अ‍ॅक्टिव्हिटी आढळली आहे आणि आमंत्रणे फक्त नवीन वापरकर्त्यांसाठी आहेत.' },
  te: { reassurance: 'VeBetterDAO కు కొత్తవారా? మీ అర్హతను తనిఖీ చేసి దశలవారీగా గైడ్ చేస్తాం.', reason: 'గతంలో చేసిన VeBetterDAO యాక్టివిటీ కనిపించింది. ఆహ్వానాలు కొత్త యూజర్లకు మాత్రమే.' },
  sw: { reassurance: 'Ni mpya kwenye VeBetterDAO? Tutakagua ustahiki wako na kukuongoza hatua kwa hatua.', reason: 'Shughuli ya awali ya VeBetterDAO imeonekana, na mialiko ni kwa watumiaji wapya tu.' },
  ha: { reassurance: 'Sabon mai amfani ne a VeBetterDAO? Za mu duba cancantarka mu jagorance ka mataki-mataki.', reason: 'An ga tsohon aiki a VeBetterDAO, kuma gayyata na sabbin masu amfani ne kawai.' },
  el: { reassurance: 'Είσαι νέος στο VeBetterDAO; Θα ελέγξουμε την επιλεξιμότητά σου και θα σε καθοδηγήσουμε βήμα-βήμα.', reason: 'Εντοπίστηκε προηγούμενη δραστηριότητα στο VeBetterDAO και οι προσκλήσεις είναι μόνο για νέους χρήστες.' },
  cs: { reassurance: 'Jsi ve VeBetterDAO nový? Ověříme tvoji způsobilost a provedeme tě krok za krokem.', reason: 'Byla zjištěna dřívější aktivita ve VeBetterDAO a pozvánky jsou jen pro nové uživatele.' },
};

export const newUsersOnlyCopy = (locale: Locale) => COPY[locale as SupportedLocale] ?? COPY.en;

export const newUsersOnlyHelp = (locale: Locale): string => {
  const { reasonLabel, help } = ENTRY_REJECTION_COPY[locale];
  return `${reasonLabel}: ${newUsersOnlyCopy(locale).reason} ${help}`;
};
