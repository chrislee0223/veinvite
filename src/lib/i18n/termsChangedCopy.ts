import type { Locale, SupportedLocale } from './locales';

/** Consent card while the five-level rewards are on: why wallets that agreed before are asked again. */
const COPY: Record<SupportedLocale, string> = {
  en: 'The new rewards come with updated Terms.',
  ko: '새 보상에 맞춰 이용약관이 바뀌었어요.',
  zh: '为配合新奖励，使用条款已更新。',
  hi: 'नए रिवॉर्ड के साथ उपयोग की शर्तें भी बदली हैं।',
  es: 'Las nuevas recompensas traen Términos de uso actualizados.',
  ja: '新しい報酬に合わせて利用規約が変わりました。',
  it: 'Con le nuove ricompense cambiano i Termini di utilizzo.',
  tr: 'Yeni ödüllerle birlikte Kullanım Koşulları da güncellendi.',
  nl: 'Bij de nieuwe beloningen horen bijgewerkte Gebruiksvoorwaarden.',
  de: 'Mit den neuen Belohnungen wurden die Nutzungsbedingungen aktualisiert.',
  fr: 'Les Conditions d’utilisation changent avec les nouvelles récompenses.',
  ar: 'تم تحديث شروط الاستخدام مع المكافآت الجديدة.',
  bn: 'নতুন রিওয়ার্ডের সঙ্গে ব্যবহারের শর্তাবলিও বদলেছে।',
  pt: 'Os Termos de Uso mudaram com as novas recompensas.',
  ru: 'С новыми наградами обновились Условия использования.',
  id: 'Ketentuan Penggunaan diperbarui seiring reward baru.',
  vi: 'Điều khoản sử dụng được cập nhật cùng phần thưởng mới.',
  'zh-tw': '為配合新獎勵，使用條款已更新。',
  sv: 'Användarvillkoren har uppdaterats i samband med de nya belöningarna.',
  ro: 'Termenii de utilizare s-au actualizat odată cu noile recompense.',
  ur: 'نئے انعامات کے ساتھ استعمال کی شرائط بھی بدل گئی ہیں۔',
  pcm: 'We don update the Terms because of the new rewards.',
  arz: 'شروط الاستخدام اتحدّثت مع المكافآت الجديدة.',
  mr: 'नवीन रिवॉर्डसोबत वापराच्या अटीही बदलल्या आहेत.',
  te: 'కొత్త రివార్డులతో వినియోగ నిబంధనలు కూడా మారాయి.',
  sw: 'Masharti ya Matumizi yamesasishwa pamoja na zawadi mpya.',
  ha: 'An sabunta Sharuɗɗan Amfani tare da sabbin lada.',
  el: 'Οι Όροι Χρήσης ενημερώθηκαν μαζί με τις νέες ανταμοιβές.',
  cs: 'S novými odměnami se změnily i Podmínky používání.',
};

export const termsChangedCopy = (locale: Locale): string => COPY[locale as SupportedLocale] ?? COPY.en;
