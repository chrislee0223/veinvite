import type { Locale, SupportedLocale } from '@/lib/i18n/locales';

type Row = readonly [voteDelayed: string, progressFailed: string, recheck: string];
const COPY: Record<SupportedLocale, Row> = {
  en: ['Your vote was sent. Confirmation is taking a little longer.', 'We could not check your progress.', 'Check again'],
  ko: ['투표는 보냈어요. 확인이 조금 늦어지고 있어요.', '진행 상황을 확인하지 못했어요.', '다시 확인'],
  zh: ['投票已发送，确认需要多一点时间。', '暂时无法确认任务进度。', '再次确认'],
  'zh-tw': ['投票已送出，確認需要多一點時間。', '暫時無法確認任務進度。', '再次確認'],
  ja: ['投票は送信済みです。確認に少し時間がかかっています。', '進み具合を確認できませんでした。', 'もう一度確認'],
  hi: ['वोट भेज दिया गया है। पुष्टि में थोड़ा समय लग रहा है।', 'आपकी प्रगति जाँची नहीं जा सकी।', 'फिर जाँचें'],
  mr: ['मत पाठवले आहे. खात्री करण्यास थोडा वेळ लागत आहे.', 'तुमची प्रगती तपासता आली नाही.', 'पुन्हा तपासा'],
  bn: ['ভোট পাঠানো হয়েছে। নিশ্চিত করতে একটু বেশি সময় লাগছে।', 'আপনার অগ্রগতি যাচাই করা যায়নি।', 'আবার যাচাই করুন'],
  te: ['మీ ఓటు పంపబడింది. నిర్ధారణకు కొంచెం ఎక్కువ సమయం పడుతోంది.', 'మీ పురోగతిని తనిఖీ చేయలేకపోయాం.', 'మళ్లీ తనిఖీ చేయండి'],
  es: ['Tu voto se envió. La confirmación está tardando un poco más.', 'No pudimos comprobar tu progreso.', 'Comprobar de nuevo'],
  it: ['Il tuo voto è stato inviato. La conferma sta richiedendo più tempo.', 'Non abbiamo potuto verificare i tuoi progressi.', 'Verifica di nuovo'],
  nl: ['Je stem is verstuurd. De bevestiging duurt iets langer.', 'We konden je voortgang niet controleren.', 'Opnieuw controleren'],
  de: ['Deine Stimme wurde gesendet. Die Bestätigung dauert etwas länger.', 'Wir konnten deinen Fortschritt nicht prüfen.', 'Erneut prüfen'],
  fr: ['Votre vote a été envoyé. La confirmation prend un peu plus de temps.', 'Nous n’avons pas pu vérifier votre progression.', 'Vérifier à nouveau'],
  pt: ['Seu voto foi enviado. A confirmação está demorando um pouco mais.', 'Não conseguimos verificar seu progresso.', 'Verificar novamente'],
  ro: ['Votul tău a fost trimis. Confirmarea durează puțin mai mult.', 'Nu am putut verifica progresul tău.', 'Verifică din nou'],
  sv: ['Din röst har skickats. Bekräftelsen tar lite längre tid.', 'Vi kunde inte kontrollera dina framsteg.', 'Kontrollera igen'],
  cs: ['Tvůj hlas byl odeslán. Potvrzení trvá trochu déle.', 'Nepodařilo se ověřit tvůj postup.', 'Zkontrolovat znovu'],
  el: ['Η ψήφος σου στάλθηκε. Η επιβεβαίωση αργεί λίγο.', 'Δεν μπορέσαμε να ελέγξουμε την πρόοδό σου.', 'Έλεγχος ξανά'],
  ru: ['Голос отправлен. Подтверждение занимает чуть больше времени.', 'Не удалось проверить ваш прогресс.', 'Проверить снова'],
  tr: ['Oyun gönderildi. Onay biraz daha uzun sürüyor.', 'İlerlemeni kontrol edemedik.', 'Tekrar kontrol et'],
  ar: ['تم إرسال صوتك. يستغرق التأكيد وقتًا أطول قليلًا.', 'تعذّر التحقق من تقدّمك.', 'تحقّق مرة أخرى'],
  arz: ['صوتك اتبعت. التأكيد بياخد وقت أطول شوية.', 'مقدرناش نراجع تقدّمك.', 'راجع تاني'],
  ur: ['آپ کا ووٹ بھیج دیا گیا ہے۔ تصدیق میں کچھ زیادہ وقت لگ رہا ہے۔', 'آپ کی پیش رفت چیک نہیں ہو سکی۔', 'دوبارہ چیک کریں'],
  id: ['Suaramu sudah dikirim. Konfirmasi butuh waktu sedikit lebih lama.', 'Kami tidak dapat memeriksa progresmu.', 'Periksa lagi'],
  vi: ['Phiếu của bạn đã được gửi. Việc xác nhận đang chậm hơn một chút.', 'Chưa kiểm tra được tiến độ của bạn.', 'Kiểm tra lại'],
  pcm: ['Your vote don go. Confirmation dey take small extra time.', 'We no fit check your progress.', 'Check am again'],
  sw: ['Kura yako imetumwa. Uthibitisho unachukua muda mrefu kidogo.', 'Hatukuweza kuangalia maendeleo yako.', 'Angalia tena'],
  ha: ['An aika ƙuri’arka. Tabbatarwa na ɗaukar ɗan ƙarin lokaci.', 'Ba mu iya duba ci gabanka ba.', 'Duba kuma'],
};

export function memberRecoveryCopy(locale: Locale) {
  const [voteDelayed, progressFailed, recheck] = COPY[locale as SupportedLocale] ?? COPY.en;
  return { voteDelayed, progressFailed, recheck };
}
