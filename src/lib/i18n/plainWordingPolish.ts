import { GUIDE_FLOW_COPY } from './guideFlowCopy';
import { INVITEE_COPY } from './inviteeCopy';
import { SUPPORTED_LOCALES, type SupportedLocale } from './locales';
import { REFERRAL_INVALIDATED_COPY } from './referralInvalidatedCopy';

type PlainWording = {
  /** Guide, step 1. */
  guideInvite: string;
  /** Banner once every mission is done. */
  missionsDone: string;
  /** Shown after a wallet passes the eligibility check, for new and returning users alike. */
  canStart: string;
  /** Notice that an invite no longer counts. */
  invalidated: string;
};

// Short, everyday sentences for the places that members found wordy. This runs after every
// other copy patch, so it is the final wording.
const PLAIN_WORDING: Record<SupportedLocale, PlainWording> = {
  en: {
    guideInvite: 'Invite friends with one permanent link. You have two reusable friend slots, so two friends can take part at a time.',
    missionsDone: 'All missions complete! Now invite your own friends with your link.',
    canStart: 'You can start the VeInvite missions now.',
    invalidated: 'This invite was found to break the fair-play rules, so it no longer counts. B3TR you already received stays yours.',
  },
  ko: {
    guideInvite: '초대 링크 하나로 계속 초대할 수 있어요. 친구 슬롯 2개로 동시에 2명까지 참여하고, 끝난 자리는 다시 쓸 수 있어요.',
    missionsDone: '모든 미션 완료! 이제 내 링크로 친구를 초대해 보세요.',
    canStart: '이제 VeInvite 미션을 시작할 수 있어요.',
    invalidated: '부정 참여로 확인된 초대라서 초대 기록에서 빠졌어요. 이미 받은 B3TR은 그대로예요.',
  },
  zh: {
    guideInvite: '用一个永久链接就能一直邀请好友。你有两个可重复使用的好友名额，最多两位好友可同时参与。',
    missionsDone: '全部任务完成！现在用你的链接邀请好友吧。',
    canStart: '现在可以开始 VeInvite 任务了。',
    invalidated: '这次邀请被确认为违规参与，已不再计入。你已收到的 B3TR 不受影响。',
  },
  'zh-tw': {
    guideInvite: '用一個永久連結就能一直邀請好友。你有兩個可重複使用的好友名額，最多兩位好友可同時參與。',
    missionsDone: '全部任務完成！現在用你的連結邀請好友吧。',
    canStart: '現在可以開始 VeInvite 任務了。',
    invalidated: '這次邀請被確認為違規參與，已不再計入。你已收到的 B3TR 不受影響。',
  },
  ja: {
    guideInvite: '1つの招待リンクをずっと使えます。友だち枠は2つあり、同時に2人まで参加できます。空いた枠はまた使えます。',
    missionsDone: 'すべてのミッション完了！次は自分のリンクで友だちを招待しましょう。',
    canStart: 'VeInviteのミッションを始められます。',
    invalidated: '不正な参加と確認されたため、この招待は記録から除外されました。受け取り済みのB3TRはそのままです。',
  },
  es: {
    guideInvite: 'Invita con un único enlace permanente. Tienes dos cupos reutilizables, así que pueden participar dos amigos a la vez.',
    missionsDone: '¡Todas las misiones completadas! Ahora invita a tus amigos con tu enlace.',
    canStart: 'Ya puedes empezar las misiones de VeInvite.',
    invalidated: 'Se confirmó que esta invitación no cumplía las normas, así que ya no cuenta. El B3TR que ya recibiste sigue siendo tuyo.',
  },
  pt: {
    guideInvite: 'Convide com um único link permanente. Você tem duas vagas reutilizáveis, então dois amigos podem participar ao mesmo tempo.',
    missionsDone: 'Todas as missões concluídas! Agora convide amigos com o seu link.',
    canStart: 'Você já pode começar as missões do VeInvite.',
    invalidated: 'Foi confirmado que este convite não seguiu as regras, por isso ele não conta mais. O B3TR que você já recebeu continua seu.',
  },
  it: {
    guideInvite: 'Invita con un unico link permanente. Hai due posti riutilizzabili, quindi possono partecipare due amici alla volta.',
    missionsDone: 'Tutte le missioni completate! Ora invita i tuoi amici con il tuo link.',
    canStart: 'Ora puoi iniziare le missioni VeInvite.',
    invalidated: 'È stato confermato che questo invito non rispettava le regole, quindi non conta più. I B3TR già ricevuti restano tuoi.',
  },
  fr: {
    guideInvite: 'Invitez avec un seul lien permanent. Vous avez deux places réutilisables : deux amis peuvent participer en même temps.',
    missionsDone: 'Toutes les missions sont terminées ! Invitez maintenant vos amis avec votre lien.',
    canStart: 'Vous pouvez commencer les missions VeInvite.',
    invalidated: 'Cette invitation ne respectait pas les règles et ne compte plus. Les B3TR déjà reçus restent à vous.',
  },
  ro: {
    guideInvite: 'Invită prieteni cu un singur link permanent. Ai două locuri reutilizabile, deci pot participa doi prieteni odată.',
    missionsDone: 'Toate misiunile sunt finalizate! Acum invită-ți prietenii cu linkul tău.',
    canStart: 'Poți începe misiunile VeInvite.',
    invalidated: 'S-a confirmat că această invitație nu a respectat regulile, așa că nu mai contează. B3TR primit deja rămâne al tău.',
  },
  de: {
    guideInvite: 'Lade mit einem einzigen permanenten Link ein. Du hast zwei wiederverwendbare Plätze, also können zwei Freunde gleichzeitig teilnehmen.',
    missionsDone: 'Alle Missionen geschafft! Lade jetzt Freunde mit deinem Link ein.',
    canStart: 'Du kannst jetzt mit den VeInvite-Missionen starten.',
    invalidated: 'Diese Einladung hat gegen die Regeln verstoßen und zählt nicht mehr. Bereits erhaltene B3TR gehören weiter dir.',
  },
  nl: {
    guideInvite: 'Nodig uit met één permanente link. Je hebt twee herbruikbare plekken, dus twee vrienden kunnen tegelijk meedoen.',
    missionsDone: 'Alle missies voltooid! Nodig nu vrienden uit met jouw link.',
    canStart: 'Je kunt nu beginnen met de VeInvite-missies.',
    invalidated: 'Deze uitnodiging voldeed niet aan de regels en telt niet meer mee. B3TR die je al hebt ontvangen, blijft van jou.',
  },
  sv: {
    guideInvite: 'Bjud in med en enda permanent länk. Du har två återanvändbara platser, så två vänner kan vara med samtidigt.',
    missionsDone: 'Alla uppdrag klara! Bjud nu in dina vänner med din länk.',
    canStart: 'Du kan börja med VeInvite-uppdragen nu.',
    invalidated: 'Den här inbjudan bröt mot reglerna och räknas inte längre. B3TR som du redan har fått är fortfarande din.',
  },
  cs: {
    guideInvite: 'Zvi přátele jediným trvalým odkazem. Máš dvě místa, která jdou použít znovu, takže se mohou účastnit dva přátelé najednou.',
    missionsDone: 'Všechny mise dokončeny! Teď pozvi přátele svým odkazem.',
    canStart: 'Můžeš začít s misemi VeInvite.',
    invalidated: 'Tato pozvánka porušila pravidla, a proto se už nepočítá. B3TR, které už máš, ti zůstávají.',
  },
  ru: {
    guideInvite: 'Приглашайте по одной постоянной ссылке. У вас два многоразовых места, поэтому одновременно могут участвовать два друга.',
    missionsDone: 'Все задания выполнены! Теперь приглашайте друзей по своей ссылке.',
    canStart: 'Теперь можно начать задания VeInvite.',
    invalidated: 'Это приглашение нарушило правила и больше не учитывается. Уже полученные B3TR остаются у вас.',
  },
  id: {
    guideInvite: 'Undang teman dengan satu tautan permanen. Kamu punya dua slot yang bisa dipakai ulang, jadi dua teman bisa ikut bersamaan.',
    missionsDone: 'Semua misi selesai! Sekarang undang temanmu dengan tautanmu.',
    canStart: 'Kamu bisa mulai misi VeInvite sekarang.',
    invalidated: 'Undangan ini terbukti melanggar aturan, jadi tidak dihitung lagi. B3TR yang sudah kamu terima tetap milikmu.',
  },
  vi: {
    guideInvite: 'Mời bạn bè bằng một liên kết vĩnh viễn. Bạn có hai suất dùng lại được, nên hai người bạn có thể tham gia cùng lúc.',
    missionsDone: 'Đã xong mọi nhiệm vụ! Giờ hãy mời bạn bè bằng liên kết của bạn.',
    canStart: 'Bạn có thể bắt đầu nhiệm vụ VeInvite ngay.',
    invalidated: 'Lời mời này được xác nhận là vi phạm quy định nên không còn được tính. B3TR bạn đã nhận vẫn là của bạn.',
  },
  tr: {
    guideInvite: 'Tek bir kalıcı bağlantıyla davet et. Yeniden kullanılabilen iki yerin var; aynı anda iki arkadaş katılabilir.',
    missionsDone: 'Tüm görevler tamamlandı! Şimdi bağlantınla arkadaşlarını davet et.',
    canStart: 'VeInvite görevlerine başlayabilirsin.',
    invalidated: 'Bu davetin kurallara uymadığı doğrulandı, bu yüzden artık sayılmıyor. Aldığın B3TR sende kalır.',
  },
  el: {
    guideInvite: 'Προσκάλεσε με έναν μόνιμο σύνδεσμο. Έχεις δύο θέσεις που ξαναχρησιμοποιούνται, άρα συμμετέχουν δύο φίλοι ταυτόχρονα.',
    missionsDone: 'Όλες οι αποστολές ολοκληρώθηκαν! Τώρα προσκάλεσε φίλους με τον σύνδεσμό σου.',
    canStart: 'Μπορείς να ξεκινήσεις τις αποστολές του VeInvite.',
    invalidated: 'Η πρόσκληση αυτή παραβίασε τους κανόνες και δεν μετράει πια. Τα B3TR που έχεις ήδη λάβει παραμένουν δικά σου.',
  },
  sw: {
    guideInvite: 'Alika marafiki kwa kiungo kimoja cha kudumu. Una nafasi mbili zinazotumika tena, hivyo marafiki wawili wanaweza kushiriki kwa wakati mmoja.',
    missionsDone: 'Majukumu yote yamekamilika! Sasa alika marafiki kwa kiungo chako.',
    canStart: 'Sasa unaweza kuanza majukumu ya VeInvite.',
    invalidated: 'Mwaliko huu ulithibitishwa kuvunja kanuni, hivyo hauhesabiwi tena. B3TR uliyokwisha pokea inabaki yako.',
  },
  ha: {
    guideInvite: 'Gayyaci abokai da mahaɗi ɗaya na dindindin. Kana da wurare biyu da ake sake amfani da su, don haka abokai biyu za su iya shiga lokaci guda.',
    missionsDone: 'An kammala dukkan ayyuka! Yanzu gayyaci abokanka da mahaɗinka.',
    canStart: 'Yanzu za ka iya fara ayyukan VeInvite.',
    invalidated: 'An tabbatar wannan gayyata ta saɓa wa ƙa’idoji, don haka ba a ƙirga ta. B3TR da ka riga ka karɓa naka ne.',
  },
  pcm: {
    guideInvite: 'Use one permanent link invite your friends. You get two friend slots wey you fit reuse, so two friends fit join at the same time.',
    missionsDone: 'All missions don complete! Now use your link invite your friends.',
    canStart: 'You fit start VeInvite missions now.',
    invalidated: 'Dem confirm say this invite break the rules, so e no dey count again. B3TR wey you don collect still be your own.',
  },
  ar: {
    guideInvite: 'ادعُ أصدقاءك برابط دائم واحد. لديك مكانان يمكن استخدامهما من جديد، فيشارك صديقان في الوقت نفسه.',
    missionsDone: 'اكتملت كل المهام! ادعُ أصدقاءك الآن برابطك.',
    canStart: 'يمكنك الآن بدء مهام VeInvite.',
    invalidated: 'تأكد أن هذه الدعوة خالفت القواعد، لذلك لم تعد محسوبة. ما استلمته من B3TR يبقى لك.',
  },
  arz: {
    guideInvite: 'اعزم صحابك بلينك دايم واحد. عندك مكانين بيتستخدموا تاني، فممكن صاحبين يشاركوا في نفس الوقت.',
    missionsDone: 'كل المهام خلصت! دلوقتي اعزم صحابك باللينك بتاعك.',
    canStart: 'تقدر تبدأ مهام VeInvite دلوقتي.',
    invalidated: 'اتأكد إن الدعوة دي خالفت القواعد، فمبقتش محسوبة. الـ B3TR اللي استلمته فاضل بتاعك.',
  },
  ur: {
    guideInvite: 'ایک ہی مستقل لنک سے دوستوں کو دعوت دیں۔ آپ کے پاس دو دوبارہ قابلِ استعمال سلاٹس ہیں، اس لیے دو دوست ایک ساتھ حصہ لے سکتے ہیں۔',
    missionsDone: 'تمام مشن مکمل! اب اپنے لنک سے دوستوں کو دعوت دیں۔',
    canStart: 'اب آپ VeInvite کے مشن شروع کر سکتے ہیں۔',
    invalidated: 'تصدیق ہوئی کہ یہ دعوت قواعد کے خلاف تھی، اس لیے اب شمار نہیں ہوتی۔ جو B3TR آپ کو مل چکا ہے وہ آپ ہی کا ہے۔',
  },
  hi: {
    guideInvite: 'एक ही स्थायी लिंक से दोस्तों को आमंत्रित करें। आपके पास दो दोबारा इस्तेमाल होने वाले स्लॉट हैं, इसलिए दो दोस्त एक साथ भाग ले सकते हैं।',
    missionsDone: 'सभी मिशन पूरे! अब अपने लिंक से दोस्तों को आमंत्रित करें।',
    canStart: 'अब आप VeInvite के मिशन शुरू कर सकते हैं।',
    invalidated: 'पुष्टि हुई कि यह आमंत्रण नियमों के ख़िलाफ़ था, इसलिए अब गिना नहीं जाता। आपको मिल चुका B3TR आपका ही रहेगा।',
  },
  mr: {
    guideInvite: 'एकाच कायमच्या लिंकने मित्रांना आमंत्रित करा. तुमच्याकडे पुन्हा वापरता येणारे दोन स्लॉट आहेत, त्यामुळे दोन मित्र एकाच वेळी सहभागी होऊ शकतात.',
    missionsDone: 'सर्व मिशन्स पूर्ण! आता तुमच्या लिंकने मित्रांना आमंत्रित करा.',
    canStart: 'आता तुम्ही VeInvite मिशन्स सुरू करू शकता.',
    invalidated: 'हे आमंत्रण नियमांविरुद्ध असल्याचे निश्चित झाले, म्हणून ते आता मोजले जात नाही. तुम्हाला मिळालेले B3TR तुमचेच राहतील.',
  },
  bn: {
    guideInvite: 'একটি স্থায়ী লিংক দিয়েই বন্ধুদের আমন্ত্রণ করুন। আপনার দুটি পুনর্ব্যবহারযোগ্য স্লট আছে, তাই একসঙ্গে দুজন বন্ধু অংশ নিতে পারেন।',
    missionsDone: 'সব মিশন সম্পন্ন! এবার আপনার লিংক দিয়ে বন্ধুদের আমন্ত্রণ করুন।',
    canStart: 'এখন আপনি VeInvite মিশন শুরু করতে পারেন।',
    invalidated: 'নিশ্চিত হয়েছে যে এই আমন্ত্রণ নিয়ম ভেঙেছে, তাই এটি আর গণনা হয় না। আপনি যে B3TR আগে পেয়েছেন, তা আপনারই থাকবে।',
  },
  te: {
    guideInvite: 'ఒకే శాశ్వత లింక్‌తో స్నేహితులను ఆహ్వానించండి. మీకు మళ్లీ వాడగలిగే రెండు స్లాట్‌లు ఉన్నాయి, కాబట్టి ఇద్దరు స్నేహితులు ఒకేసారి పాల్గొనవచ్చు.',
    missionsDone: 'అన్ని మిషన్లు పూర్తయ్యాయి! ఇప్పుడు మీ లింక్‌తో స్నేహితులను ఆహ్వానించండి.',
    canStart: 'ఇప్పుడు మీరు VeInvite మిషన్లను ప్రారంభించవచ్చు.',
    invalidated: 'ఈ ఆహ్వానం నియమాలను ఉల్లంఘించిందని నిర్ధారణ అయింది, కాబట్టి ఇకపై లెక్కించబడదు. మీకు ఇప్పటికే అందిన B3TR మీదే.',
  },
};

for (const locale of SUPPORTED_LOCALES) {
  const wording = PLAIN_WORDING[locale];
  GUIDE_FLOW_COPY[locale].inviteDescription = wording.guideInvite;
  INVITEE_COPY[locale].activationConfirmed = wording.missionsDone;
  INVITEE_COPY[locale].newSuccessDescription = wording.canStart;
  INVITEE_COPY[locale].returningSuccessDescription = wording.canStart;
  REFERRAL_INVALIDATED_COPY[locale].body = wording.invalidated;
}
