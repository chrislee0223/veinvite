import type { SupportedLocale } from './locales';

type ReferralInvalidatedCopy = {
  title: string;
  body: string;
};

export const REFERRAL_INVALIDATED_COPY: Record<
  SupportedLocale,
  ReferralInvalidatedCopy
> = {
  en: {
    title: 'Referral removed',
    body: 'A referred wallet was confirmed as Sybil. This referral has been removed from your recognized referral count, leaderboard reward total, and Network. Rewards already paid for them are taken from your next rewards.',
  },
  ko: {
    title: '초대 기록이 무효 처리됐어요',
    body: '초대한 지갑이 Sybil로 확인되어 해당 초대가 인정 초대 수, 리더보드 보상 실적, Network에서 제외됐어요. 이미 받은 보상은 앞으로 받을 보상에서 빠져요.',
  },
  zh: {
    title: '邀请记录已移除',
    body: '你邀请的钱包已被确认属于 Sybil。该邀请已从有效邀请数、排行榜奖励统计和 Network 中移除。已发放的奖励会从你之后的奖励中扣除。',
  },
  hi: {
    title: 'रेफ़रल रिकॉर्ड हटाया गया',
    body: 'आपके द्वारा आमंत्रित वॉलेट को Sybil के रूप में पुष्टि की गई। यह रेफ़रल मान्य रेफ़रल संख्या, लीडरबोर्ड रिवॉर्ड और Network से हटा दिया गया है। पहले मिले रिवॉर्ड आपके अगले रिवॉर्ड से काटे जाते हैं।',
  },
  es: {
    title: 'Invitación anulada',
    body: 'Una cartera invitada fue confirmada como Sybil. Esta referencia se eliminó del recuento válido, de las recompensas del ranking y de Network. Lo ya pagado por ellas se descuenta de tus próximas recompensas.',
  },
  ja: {
    title: '招待記録が無効になりました',
    body: '招待したウォレットが Sybil と確認されたため、この招待は有効招待数、ランキング報酬実績、Network から除外されました。受け取り済みの報酬は、今後の報酬から差し引かれます。',
  },
  it: {
    title: 'Invito annullato',
    body: 'Un wallet invitato è stato confermato come Sybil. Il referral è stato rimosso dal conteggio valido, dalle ricompense in classifica e dal Network. Quanto già pagato viene tolto dalle tue prossime ricompense.',
  },
  tr: {
    title: 'Davet kaydı kaldırıldı',
    body: 'Davet ettiğin bir cüzdanın Sybil olduğu doğrulandı. Bu davet geçerli davet sayından, liderlik tablosu ödül toplamından ve Network’ten çıkarıldı. Ödenmiş ödüller sonraki ödüllerinden düşülür.',
  },
  nl: {
    title: 'Referral verwijderd',
    body: 'Een uitgenodigde wallet is als Sybil bevestigd. Deze referral is verwijderd uit je geldige referral-aantal, leaderboardbeloningen en Network. Al betaalde beloningen gaan van je volgende beloningen af.',
  },
  de: {
    title: 'Empfehlung entfernt',
    body: 'Eine eingeladene Wallet wurde als Sybil bestätigt. Diese Empfehlung wurde aus der anerkannten Empfehlungszahl, den Leaderboard-Belohnungen und dem Network entfernt. Bereits gezahlte Belohnungen werden von deinen nächsten abgezogen.',
  },
  fr: {
    title: 'Parrainage supprimé',
    body: 'Un portefeuille invité a été confirmé comme Sybil. Ce parrainage a été retiré du nombre de parrainages reconnus, des récompenses du classement et du Network. Les récompenses déjà versées sont déduites des prochaines.',
  },
  ar: {
    title: 'تم إلغاء الإحالة',
    body: 'تم تأكيد أن إحدى المحافظ المدعوة من نوع Sybil. أزيلت هذه الإحالة من عدد الإحالات المعترف بها ومكافآت لوحة الصدارة وNetwork. المكافآت المدفوعة سابقًا تُخصم من مكافآتك القادمة.',
  },
  bn: {
    title: 'রেফারেল রেকর্ড বাতিল হয়েছে',
    body: 'আপনার আমন্ত্রিত একটি ওয়ালেট Sybil হিসেবে নিশ্চিত হয়েছে। এই রেফারেলটি স্বীকৃত রেফারেল সংখ্যা, লিডারবোর্ড রিওয়ার্ড এবং Network থেকে বাদ দেওয়া হয়েছে। আগে দেওয়া রিওয়ার্ড আপনার পরের রিওয়ার্ড থেকে কাটা হয়।',
  },
  pt: {
    title: 'Indicação removida',
    body: 'Uma carteira convidada foi confirmada como Sybil. Essa indicação foi removida da contagem válida, das recompensas do ranking e do Network. O que já foi pago é descontado das suas próximas recompensas.',
  },
  ru: {
    title: 'Реферал удалён',
    body: 'Приглашённый кошелёк был подтверждён как Sybil. Этот реферал исключён из подтверждённого счётчика, наград рейтинга и Network. Уже выплаченное вычитается из ваших следующих наград.',
  },
  id: {
    title: 'Referral dihapus',
    body: 'Wallet yang kamu undang telah dikonfirmasi sebagai Sybil. Referral ini dihapus dari jumlah referral yang diakui, total reward leaderboard, dan Network. Reward yang sudah dibayar dipotong dari reward berikutnya.',
  },
  vi: {
    title: 'Đã loại bỏ lượt giới thiệu',
    body: 'Một ví được bạn mời đã được xác nhận là Sybil. Lượt giới thiệu này đã bị loại khỏi số lượt giới thiệu hợp lệ, tổng thưởng trên bảng xếp hạng và Network. Phần thưởng đã trả sẽ được trừ vào phần thưởng tiếp theo.',
  },
  'zh-tw': {
    title: '邀請紀錄已移除',
    body: '你邀請的錢包已確認為 Sybil。此邀請已從有效邀請數、排行榜獎勵統計與 Network 中移除。已發放的獎勵會從你之後的獎勵中扣除。',
  },
  sv: {
    title: 'Inbjudan borttagen',
    body: 'En inbjuden plånbok har bekräftats som Sybil. Referral-posten har tagits bort från giltiga referrals, leaderboard-belöningar och Network. Redan betalda belöningar dras från dina nästa belöningar.',
  },
  ro: {
    title: 'Recomandare eliminată',
    body: 'Un portofel invitat a fost confirmat ca Sybil. Recomandarea a fost eliminată din numărul recunoscut, recompensele din clasament și Network. Ce s-a plătit deja se scade din următoarele tale recompense.',
  },
  ur: {
    title: 'ریفرل ریکارڈ ہٹا دیا گیا',
    body: 'آپ کے مدعو کردہ ایک والیٹ کو Sybil کے طور پر تصدیق کیا گیا ہے۔ یہ ریفرل تسلیم شدہ ریفرل گنتی، لیڈر بورڈ انعامات اور Network سے ہٹا دیا گیا ہے۔ پہلے ادا کیے گئے انعام آپ کے اگلے انعامات سے کاٹے جاتے ہیں۔',
  },
  pcm: {
    title: 'Referral don remove',
    body: 'One wallet wey you invite don confirm as Sybil. We don remove the referral from your valid referral count, leaderboard reward total and Network. Reward wey don pay before go comot from your next rewards.',
  },
  arz: {
    title: 'تم إلغاء الإحالة',
    body: 'اتأكد إن محفظة من اللي دعوتها Sybil. الإحالة دي اتشالت من عدد الإحالات المعترف بيها ومكافآت الترتيب وNetwork. المكافآت اللي اتدفعت بتتخصم من مكافآتك الجاية.',
  },
  mr: {
    title: 'रेफरल नोंद काढली',
    body: 'तुम्ही आमंत्रित केलेले एक वॉलेट Sybil असल्याचे निश्चित झाले. हा रेफरल मान्य रेफरल संख्या, लीडरबोर्ड रिवॉर्ड आणि Network मधून काढला आहे. आधी दिलेले रिवॉर्ड तुमच्या पुढील रिवॉर्डमधून वजा होतात.',
  },
  te: {
    title: 'రిఫరల్ రికార్డు తొలగించబడింది',
    body: 'మీరు ఆహ్వానించిన ఒక వాలెట్ Sybil అని నిర్ధారించబడింది. ఈ రిఫరల్ గుర్తింపు పొందిన రిఫరల్ సంఖ్య, లీడర్‌బోర్డ్ రివార్డ్ మొత్తం మరియు Network నుండి తొలగించబడింది. ఇప్పటికే ఇచ్చిన రివార్డులు మీ తదుపరి రివార్డుల నుంచి తగ్గుతాయి.',
  },
  sw: {
    title: 'Mwaliko umeondolewa',
    body: 'Wallet uliyoalika imethibitishwa kuwa Sybil. Rufaa hii imeondolewa kwenye idadi ya rufaa zinazotambuliwa, zawadi za leaderboard na Network. Zawadi zilizokwisha lipwa hukatwa kwenye zawadi zako zijazo.',
  },
  ha: {
    title: 'An cire gayyata',
    body: 'An tabbatar da cewa wani walat da ka gayyata Sybil ne. An cire gayyatar daga ƙididdigar gayyatar da ake amincewa da ita, ladan jadawali da Network. Ladan da aka riga aka biya ana cire shi daga ladanka na gaba.',
  },
  el: {
    title: 'Η παραπομπή αφαιρέθηκε',
    body: 'Ένα πορτοφόλι που προσκάλεσες επιβεβαιώθηκε ως Sybil. Η παραπομπή αφαιρέθηκε από τις αναγνωρισμένες προσκλήσεις, τις ανταμοιβές του leaderboard και το Network. Όσα πληρώθηκαν ήδη αφαιρούνται από τις επόμενες ανταμοιβές σου.',
  },
  cs: {
    title: 'Doporučení bylo odstraněno',
    body: 'Pozvaná peněženka byla potvrzena jako Sybil. Toto doporučení bylo odebráno z uznaného počtu doporučení, odměn v žebříčku a Network. Už vyplacené odměny se odečtou z tvých dalších odměn.',
  },
};
