import { isLocale, type Locale, type SupportedLocale } from '@/lib/i18n/locales';

/** title, any app counts, search, vote for {app}, vote for {n} apps, sign, checking, failed, VeBetterDAO's own page. */
type Row = readonly [
  title: string, any: string, find: string, one: string, many: string,
  sign: string, checking: string, failed: string, official: string,
];

const VOTE_COPY: Record<SupportedLocale, Row> = {
  en: ['Which app do you want to support?', 'A vote for any app completes the mission', 'Find an app', 'Vote for {app}', 'Vote for {n} apps', 'Approve it in your wallet', 'Checking your vote', 'The vote was not sent. Please try again.', 'Vote on VeBetterDAO'],
  ko: ['어느 앱을 응원할까요?', '어느 앱이든 투표하면 미션 완료예요', '앱 찾기', '{app}에 투표하기', '앱 {n}개에 투표하기', '지갑에서 승인해 주세요', '투표를 확인하고 있어요', '투표하지 못했어요. 다시 시도해 주세요.', 'VeBetterDAO에서 투표하기'],
  zh: ['想支持哪个应用？', '投给任何应用都能完成任务', '查找应用', '投票给 {app}', '投票给 {n} 个应用', '请在钱包中确认', '正在确认你的投票', '投票未发送，请重试。', '在 VeBetterDAO 投票'],
  'zh-tw': ['想支持哪個應用程式？', '投給任何應用程式都能完成任務', '尋找應用程式', '投票給 {app}', '投票給 {n} 個應用程式', '請在錢包中確認', '正在確認你的投票', '投票未送出，請再試一次。', '在 VeBetterDAO 投票'],
  ja: ['どのアプリを応援しますか？', 'どのアプリに投票してもミッション完了です', 'アプリを探す', '{app}に投票する', '{n}個のアプリに投票する', 'ウォレットで承認してください', '投票を確認しています', '投票できませんでした。もう一度お試しください。', 'VeBetterDAOで投票する'],
  hi: ['आप किस ऐप का साथ देंगे?', 'किसी भी ऐप को वोट देने से मिशन पूरा होता है', 'ऐप खोजें', '{app} को वोट दें', '{n} ऐप को वोट दें', 'अपने वॉलेट में मंज़ूरी दें', 'आपका वोट जाँचा जा रहा है', 'वोट नहीं भेजा गया। फिर कोशिश करें।', 'VeBetterDAO पर वोट दें'],
  mr: ['तुम्ही कोणत्या ॲपला साथ द्याल?', 'कोणत्याही ॲपला मत दिल्यास मिशन पूर्ण होते', 'ॲप शोधा', '{app} ला मत द्या', '{n} ॲप्सना मत द्या', 'तुमच्या वॉलेटमध्ये मंजुरी द्या', 'तुमचे मत तपासत आहोत', 'मत पाठवले गेले नाही. पुन्हा प्रयत्न करा.', 'VeBetterDAO वर मत द्या'],
  bn: ['কোন অ্যাপকে সমর্থন করবেন?', 'যেকোনো অ্যাপে ভোট দিলেই মিশন শেষ', 'অ্যাপ খুঁজুন', '{app}-কে ভোট দিন', '{n}টি অ্যাপে ভোট দিন', 'আপনার ওয়ালেটে অনুমোদন দিন', 'আপনার ভোট যাচাই হচ্ছে', 'ভোট পাঠানো যায়নি। আবার চেষ্টা করুন।', 'VeBetterDAO-তে ভোট দিন'],
  te: ['ఏ యాప్‌కు మద్దతు ఇస్తారు?', 'ఏ యాప్‌కు ఓటు వేసినా మిషన్ పూర్తవుతుంది', 'యాప్ వెతకండి', '{app}కు ఓటు వేయండి', '{n} యాప్‌లకు ఓటు వేయండి', 'మీ వాలెట్‌లో ఆమోదించండి', 'మీ ఓటును తనిఖీ చేస్తున్నాం', 'ఓటు పంపలేదు. మళ్లీ ప్రయత్నించండి.', 'VeBetterDAOలో ఓటు వేయండి'],
  es: ['¿Qué app quieres apoyar?', 'Votar por cualquier app completa la misión', 'Buscar una app', 'Votar por {app}', 'Votar por {n} apps', 'Apruébalo en tu billetera', 'Comprobando tu voto', 'No se envió el voto. Inténtalo de nuevo.', 'Votar en VeBetterDAO'],
  it: ['Quale app vuoi sostenere?', 'Un voto a qualsiasi app completa la missione', 'Cerca un’app', 'Vota per {app}', 'Vota per {n} app', 'Approva nel tuo wallet', 'Controlliamo il tuo voto', 'Il voto non è stato inviato. Riprova.', 'Vota su VeBetterDAO'],
  nl: ['Welke app wil je steunen?', 'Een stem op elke app voltooit de missie', 'Zoek een app', 'Stem op {app}', 'Stem op {n} apps', 'Keur het goed in je wallet', 'We controleren je stem', 'Je stem is niet verstuurd. Probeer het opnieuw.', 'Stem op VeBetterDAO'],
  de: ['Welche App möchtest du unterstützen?', 'Eine Stimme für jede App schließt die Mission ab', 'App suchen', 'Für {app} stimmen', 'Für {n} Apps stimmen', 'Bestätige in deiner Wallet', 'Deine Stimme wird geprüft', 'Nicht gesendet. Bitte versuche es noch einmal.', 'Auf VeBetterDAO abstimmen'],
  fr: ['Quelle app voulez-vous soutenir ?', 'Un vote pour n’importe quelle app termine la mission', 'Chercher une app', 'Voter pour {app}', 'Voter pour {n} apps', 'Approuvez dans votre portefeuille', 'Vérification de votre vote', 'Le vote n’a pas été envoyé. Réessayez.', 'Voter sur VeBetterDAO'],
  pt: ['Qual app você quer apoiar?', 'Votar em qualquer app conclui a missão', 'Buscar um app', 'Votar em {app}', 'Votar em {n} apps', 'Aprove na sua carteira', 'Verificando seu voto', 'O voto não foi enviado. Tente de novo.', 'Votar no VeBetterDAO'],
  ro: ['Ce aplicație vrei să susții?', 'Un vot pentru orice aplicație încheie misiunea', 'Caută o aplicație', 'Votează {app}', 'Votează {n} aplicații', 'Aprobă în portofel', 'Îți verificăm votul', 'Votul nu a fost trimis. Încearcă din nou.', 'Votează pe VeBetterDAO'],
  sv: ['Vilken app vill du stötta?', 'En röst på valfri app slutför uppdraget', 'Sök app', 'Rösta på {app}', 'Rösta på {n} appar', 'Godkänn i din plånbok', 'Vi kontrollerar din röst', 'Rösten skickades inte. Försök igen.', 'Rösta på VeBetterDAO'],
  cs: ['Kterou aplikaci chceš podpořit?', 'Hlas pro kteroukoli aplikaci splní misi', 'Najít aplikaci', 'Hlasovat pro {app}', 'Hlasovat pro aplikace: {n}', 'Potvrď to v peněžence', 'Ověřujeme tvůj hlas', 'Hlas se neodeslal. Zkus to znovu.', 'Hlasovat na VeBetterDAO'],
  el: ['Ποια εφαρμογή θέλεις να στηρίξεις;', 'Μια ψήφος σε οποιαδήποτε εφαρμογή ολοκληρώνει την αποστολή', 'Βρες εφαρμογή', 'Ψήφισε {app}', 'Ψήφισε {n} εφαρμογές', 'Έγκρινέ το στο πορτοφόλι σου', 'Ελέγχουμε την ψήφο σου', 'Η ψήφος δεν στάλθηκε. Δοκίμασε ξανά.', 'Ψήφισε στο VeBetterDAO'],
  ru: ['Какое приложение поддержать?', 'Голос за любое приложение завершает миссию', 'Найти приложение', 'Голосовать за {app}', 'Голосовать за приложения: {n}', 'Подтвердите в кошельке', 'Проверяем ваш голос', 'Голос не отправлен. Попробуйте ещё раз.', 'Голосовать на VeBetterDAO'],
  tr: ['Hangi uygulamayı desteklemek istersin?', 'Herhangi bir uygulamaya oy vermek görevi tamamlar', 'Uygulama bul', 'Oy ver: {app}', '{n} uygulamaya oy ver', 'Cüzdanında onayla', 'Oyun kontrol ediliyor', 'Oy gönderilmedi. Tekrar dene.', 'VeBetterDAO’da oy ver'],
  ar: ['أي تطبيق تريد دعمه؟', 'التصويت لأي تطبيق يُكمل المهمة', 'ابحث عن تطبيق', 'صوّت لـ {app}', 'صوّت للتطبيقات: {n}', 'وافق في محفظتك', 'نتحقق من صوتك', 'لم يُرسل الصوت. حاول مرة أخرى.', 'صوّت على VeBetterDAO'],
  arz: ['عايز تدعم أنهي تطبيق؟', 'التصويت لأي تطبيق بيكمّل المهمة', 'دوّر على تطبيق', 'صوّت لـ {app}', 'صوّت للتطبيقات: {n}', 'وافق من محفظتك', 'بنتأكد من صوتك', 'الصوت ما اتبعتش. جرّب تاني.', 'صوّت على VeBetterDAO'],
  ur: ['آپ کس ایپ کا ساتھ دیں گے؟', 'کسی بھی ایپ کو ووٹ دینے سے مشن مکمل ہو جاتا ہے', 'ایپ تلاش کریں', '{app} کو ووٹ دیں', '{n} ایپس کو ووٹ دیں', 'اپنے والیٹ میں منظوری دیں', 'آپ کا ووٹ چیک ہو رہا ہے', 'ووٹ نہیں بھیجا گیا۔ دوبارہ کوشش کریں۔', 'VeBetterDAO پر ووٹ دیں'],
  id: ['Aplikasi mana yang ingin kamu dukung?', 'Memilih aplikasi apa pun menyelesaikan misi', 'Cari aplikasi', 'Pilih {app}', 'Pilih {n} aplikasi', 'Setujui di dompetmu', 'Memeriksa suaramu', 'Suara tidak terkirim. Coba lagi.', 'Pilih di VeBetterDAO'],
  vi: ['Bạn muốn ủng hộ ứng dụng nào?', 'Bỏ phiếu cho ứng dụng nào cũng hoàn thành nhiệm vụ', 'Tìm ứng dụng', 'Bỏ phiếu cho {app}', 'Bỏ phiếu cho {n} ứng dụng', 'Hãy duyệt trong ví của bạn', 'Đang kiểm tra phiếu của bạn', 'Chưa gửi được phiếu. Hãy thử lại.', 'Bỏ phiếu trên VeBetterDAO'],
  pcm: ['Which app you wan support?', 'Vote for any app go complete di mission', 'Find app', 'Vote for {app}', 'Vote for {n} apps', 'Approve am for your wallet', 'We dey check your vote', 'Di vote no go. Abeg try again.', 'Vote for VeBetterDAO'],
  sw: ['Ungependa kuunga mkono programu gani?', 'Kura kwa programu yoyote inakamilisha misheni', 'Tafuta programu', 'Pigia kura {app}', 'Pigia kura programu {n}', 'Idhinisha kwenye pochi yako', 'Tunakagua kura yako', 'Kura haikutumwa. Jaribu tena.', 'Piga kura kwenye VeBetterDAO'],
  ha: ['Wace manhaja kake son tallafawa?', 'Zaɓen kowace manhaja yana kammala aikin', 'Nemo manhaja', 'Zaɓi {app}', 'Zaɓi manhajoji {n}', 'Amince a walat ɗinka', 'Muna duba ƙuri’arka', 'Ba a aika ƙuri’ar ba. Sake gwadawa.', 'Yi zaɓe a VeBetterDAO'],
};

export function voteCopy(locale: Locale) {
  const [title, any, find, one, many, sign, checking, failed, official] =
    (isLocale(locale) ? VOTE_COPY[locale] : undefined) ?? VOTE_COPY.en;
  return {
    title, any, find, sign, checking, failed, official,
    voteFor: (names: readonly string[]) => names.length === 1
      ? one.replace('{app}', () => names[0])
      : many.replace('{n}', String(names.length)),
  };
}
