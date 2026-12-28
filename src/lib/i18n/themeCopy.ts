import type { Locale } from './locales';

/** Title and the three choices of the screen brightness setting. */
type ThemeCopy = readonly [title: string, auto: string, light: string, dark: string];

export const THEME_COPY: Record<Locale, ThemeCopy> = {
  en: ['Appearance', 'Auto', 'Light', 'Dark'],
  ko: ['화면 밝기', '자동', '밝게', '어둡게'],
  zh: ['外观', '自动', '浅色', '深色'],
  'zh-tw': ['外觀', '自動', '淺色', '深色'],
  hi: ['दिखावट', 'ऑटो', 'हल्का', 'गहरा'],
  es: ['Apariencia', 'Auto', 'Claro', 'Oscuro'],
  ja: ['画面の明るさ', '自動', 'ライト', 'ダーク'],
  it: ['Aspetto', 'Auto', 'Chiaro', 'Scuro'],
  tr: ['Görünüm', 'Otomatik', 'Açık', 'Koyu'],
  nl: ['Weergave', 'Auto', 'Licht', 'Donker'],
  de: ['Darstellung', 'Auto', 'Hell', 'Dunkel'],
  fr: ['Apparence', 'Auto', 'Clair', 'Sombre'],
  ar: ['المظهر', 'تلقائي', 'فاتح', 'داكن'],
  arz: ['شكل الشاشة', 'تلقائي', 'فاتح', 'غامق'],
  ur: ['ظاہری شکل', 'خودکار', 'روشن', 'گہرا'],
  bn: ['চেহারা', 'অটো', 'হালকা', 'গাঢ়'],
  pt: ['Aparência', 'Auto', 'Claro', 'Escuro'],
  ru: ['Оформление', 'Авто', 'Светлое', 'Тёмное'],
  id: ['Tampilan', 'Otomatis', 'Terang', 'Gelap'],
  vi: ['Giao diện', 'Tự động', 'Sáng', 'Tối'],
  sv: ['Utseende', 'Auto', 'Ljust', 'Mörkt'],
  ro: ['Aspect', 'Auto', 'Luminos', 'Întunecat'],
  pcm: ['Screen look', 'Auto', 'Light', 'Dark'],
  mr: ['स्वरूप', 'ऑटो', 'फिकट', 'गडद'],
  te: ['రూపం', 'ఆటో', 'లేత', 'ముదురు'],
  sw: ['Mwonekano', 'Otomatiki', 'Mwangaza', 'Giza'],
  ha: ['Kamannin allo', 'Kai tsaye', 'Haske', 'Duhu'],
  el: ['Εμφάνιση', 'Αυτόματη', 'Φωτεινή', 'Σκούρα'],
  cs: ['Vzhled', 'Auto', 'Světlý', 'Tmavý'],
};
