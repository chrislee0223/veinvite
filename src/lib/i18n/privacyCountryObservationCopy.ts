import type { SupportedLocale } from './locales';

export type PrivacyCountryObservationCopy = {
  updated: string;
  heading: string;
  body: string;
};

export const PRIVACY_COUNTRY_OBSERVATION_COPY: Record<
  SupportedLocale,
  PrivacyCountryObservationCopy
> = {
  en: {
    updated: 'Last updated: December 30, 2026',
    heading: 'Coarse country observation',
    body: 'When a verified wallet session is active, VeInvite may record a two-letter country code supplied by trusted edge infrastructure. This coarse network-location signal can be preserved with the wallet that signed in, even if it has not invited anyone yet, and with referral activation. It is used only for aggregate country statistics and rankings. While no location is known, the app language a person chose may count as an estimate where it points to one country, such as Turkish for Türkiye, until a location is confirmed. VeInvite does not store raw IP addresses for this feature, and does not publish wallet-to-country mappings. A country code is not treated as nationality or precise location.',
  },
  ko: {
    updated: '최종 업데이트: 2026년 12월 30일',
    heading: '대략적인 국가 정보 확인',
    body: '검증된 지갑 세션이 활성화된 동안 VeInvite는 신뢰할 수 있는 엣지 인프라가 제공하는 두 글자 국가 코드를 기록할 수 있습니다. 이 대략적인 네트워크 위치 정보는 아직 아무도 초대하지 않은 경우를 포함해 로그인한 지갑의 국가 정보로, 그리고 초대 활성화 시점의 국가 정보로 보존될 수 있으며, 국가별 합계와 순위를 집계하는 용도로만 사용합니다. 접속 위치를 알 수 없는 동안에는 직접 선택한 앱 언어가 한 나라를 가리키는 경우(예: 튀르키예어는 튀르키예) 위치가 확인될 때까지 추정값으로 쓸 수 있습니다. 이 기능을 위해 원본 IP 주소를 저장하지 않으며, 지갑과 국가를 연결한 개별 정보도 공개하지 않습니다. 국가 코드는 국적이나 정확한 위치를 의미하지 않습니다.',
  },
  zh: {
    updated: '最后更新：2026年12月30日',
    heading: '粗略国家信息',
    body: '在已验证的钱包会话有效期间，VeInvite 可能记录由可信边缘基础设施提供的两位国家代码。该粗略网络位置信号可与已登录的钱包一起保存（即使该钱包尚未邀请任何人），也可与邀请激活记录一起保存，并仅用于国家汇总统计和排名。在位置未知期间，如果用户选择的应用语言指向某一个国家（例如土耳其语对应土耳其），该语言可作为估计值使用，直到位置得到确认。VeInvite 不会为此功能保存原始 IP 地址，也不会公开钱包与国家之间的对应关系。国家代码不代表国籍或精确位置。',
  },
  hi: {
    updated: 'अंतिम अपडेट: 30 दिसंबर 2026',
    heading: 'मोटे स्तर की देश जानकारी',
    body: 'सत्यापित वॉलेट सेशन सक्रिय होने पर VeInvite विश्वसनीय एज इन्फ्रास्ट्रक्चर से मिला दो-अक्षरी देश कोड दर्ज कर सकता है। यह मोटा नेटवर्क-लोकेशन संकेत साइन इन करने वाले वॉलेट के साथ (भले ही उसने अभी किसी को आमंत्रित न किया हो) और रेफ़रल सक्रियण के साथ सुरक्षित रखा जा सकता है और केवल देशवार समेकित आँकड़ों व रैंकिंग के लिए उपयोग होता है। जब तक स्थान ज्ञात न हो, व्यक्ति की चुनी हुई ऐप भाषा, यदि वह एक ही देश की ओर संकेत करती हो (जैसे तुर्की भाषा तुर्किये के लिए), स्थान की पुष्टि होने तक अनुमान के रूप में गिनी जा सकती है। VeInvite इस सुविधा के लिए कच्चे IP पते नहीं रखता और वॉलेट-से-देश मैपिंग सार्वजनिक नहीं करता। देश कोड राष्ट्रीयता या सटीक स्थान नहीं माना जाता।',
  },
  es: {
    updated: 'Última actualización: 30 de diciembre de 2026',
    heading: 'Observación aproximada del país',
    body: 'Cuando hay una sesión de cartera verificada activa, VeInvite puede registrar un código de país de dos letras proporcionado por infraestructura perimetral de confianza. Esta señal aproximada de ubicación de red puede conservarse con la cartera que inició sesión, aunque todavía no haya invitado a nadie, y con la activación de la invitación, y se utiliza únicamente para estadísticas y clasificaciones agregadas por país. Mientras no se conozca la ubicación, el idioma de la app elegido por la persona puede contar como estimación si apunta a un solo país, como el turco para Turquía, hasta que se confirme una ubicación. VeInvite no almacena direcciones IP sin procesar para esta función y no publica relaciones entre carteras y países. El código de país no se considera nacionalidad ni ubicación precisa.',
  },
  ja: {
    updated: '最終更新日：2026年12月30日',
    heading: '大まかな国情報',
    body: '認証済みウォレットのセッション中、VeInvite は信頼できるエッジ基盤から提供される2文字の国コードを記録する場合があります。この大まかなネットワーク位置情報は、まだ誰も招待していない場合も含めてログインしたウォレットとともに、また招待の有効化時点とともに保存されることがあり、国別の集計やランキングにのみ使用されます。位置情報が不明な間は、本人が選択したアプリ言語が1つの国を示す場合（例：トルコ語ならトルコ）、位置が確認されるまで推定値として扱うことがあります。この機能のために生のIPアドレスを保存せず、ウォレットと国を結び付けた個別情報も公開しません。国コードは国籍や正確な所在地を意味しません。',
  },
  it: {
    updated: 'Ultimo aggiornamento: 30 dicembre 2026',
    heading: 'Rilevazione approssimativa del paese',
    body: 'Quando è attiva una sessione wallet verificata, VeInvite può registrare un codice paese di due lettere fornito da infrastruttura edge affidabile. Questo segnale approssimativo della posizione di rete può essere conservato con il wallet che ha effettuato l’accesso, anche se non ha ancora invitato nessuno, e con l’attivazione dell’invito, ed è usato solo per statistiche e classifiche aggregate per paese. Finché la posizione non è nota, la lingua dell’app scelta dalla persona può valere come stima se indica un solo paese, come il turco per la Turchia, fino alla conferma di una posizione. VeInvite non conserva indirizzi IP grezzi per questa funzione e non pubblica associazioni tra wallet e paese. Il codice paese non è considerato nazionalità né posizione precisa.',
  },
  tr: {
    updated: 'Son güncelleme: 30 Aralık 2026',
    heading: 'Yaklaşık ülke gözlemi',
    body: 'Doğrulanmış bir cüzdan oturumu açıkken VeInvite, güvenilir uç altyapısının sağladığı iki harfli ülke kodunu kaydedebilir. Bu yaklaşık ağ konumu sinyali, henüz kimseyi davet etmemiş olsa bile giriş yapan cüzdanla ve davet etkinleştirmesiyle birlikte saklanabilir ve yalnızca ülke bazlı toplu istatistikler ve sıralamalar için kullanılır. Konum bilinmediği sürece, kişinin seçtiği uygulama dili tek bir ülkeyi gösteriyorsa (örneğin Türkçe için Türkiye), konum doğrulanana kadar tahmin olarak sayılabilir. VeInvite bu özellik için ham IP adresi saklamaz ve cüzdan-ülke eşleştirmelerini yayımlamaz. Ülke kodu vatandaşlık veya kesin konum olarak değerlendirilmez.',
  },
  nl: {
    updated: 'Laatst bijgewerkt: 30 december 2026',
    heading: 'Globale landwaarneming',
    body: 'Wanneer een geverifieerde walletsessie actief is, kan VeInvite een landcode van twee letters vastleggen die door vertrouwde edge-infrastructuur wordt geleverd. Dit globale netwerklocatiesignaal kan worden bewaard bij de wallet die is ingelogd, ook als die nog niemand heeft uitgenodigd, en bij de activering van een uitnodiging. Het wordt uitsluitend gebruikt voor geaggregeerde landenstatistieken en ranglijsten. Zolang geen locatie bekend is, kan de app-taal die iemand heeft gekozen als schatting gelden als die op één land wijst, zoals Turks voor Turkije, totdat een locatie is bevestigd. VeInvite bewaart voor deze functie geen ruwe IP-adressen en publiceert geen koppelingen tussen wallets en landen. Een landcode geldt niet als nationaliteit of exacte locatie.',
  },
  de: {
    updated: 'Zuletzt aktualisiert: 30. Dezember 2026',
    heading: 'Grobe Ländererkennung',
    body: 'Während einer verifizierten Wallet-Sitzung kann VeInvite einen zweistelligen Ländercode speichern, der von vertrauenswürdiger Edge-Infrastruktur bereitgestellt wird. Dieses grobe Netzwerksignal kann zusammen mit der angemeldeten Wallet, auch wenn sie noch niemanden eingeladen hat, und mit der Aktivierung einer Einladung gespeichert werden. Es wird ausschließlich für aggregierte Länderstatistiken und Ranglisten verwendet. Solange kein Standort bekannt ist, kann die selbst gewählte App-Sprache als Schätzung gelten, wenn sie auf ein einzelnes Land hinweist, etwa Türkisch für die Türkei, bis ein Standort bestätigt ist. VeInvite speichert für diese Funktion keine rohen IP-Adressen und veröffentlicht keine Zuordnung zwischen Wallets und Ländern. Der Ländercode gilt weder als Staatsangehörigkeit noch als genauer Standort.',
  },
  fr: {
    updated: 'Dernière mise à jour : 30 décembre 2026',
    heading: 'Observation approximative du pays',
    body: 'Lorsqu’une session de portefeuille vérifiée est active, VeInvite peut enregistrer un code pays à deux lettres fourni par une infrastructure edge de confiance. Ce signal approximatif de localisation réseau peut être conservé avec le portefeuille qui s’est connecté, même s’il n’a encore invité personne, et avec l’activation d’une invitation. Il est utilisé uniquement pour des statistiques et classements agrégés par pays. Tant qu’aucune localisation n’est connue, la langue choisie dans l’application peut servir d’estimation si elle désigne un seul pays, comme le turc pour la Turquie, jusqu’à ce qu’une localisation soit confirmée. VeInvite ne conserve pas les adresses IP brutes pour cette fonction et ne publie pas de correspondance entre portefeuilles et pays. Le code pays n’est pas considéré comme une nationalité ni comme une localisation précise.',
  },
  ar: {
    updated: 'آخر تحديث: 30 ديسمبر 2026',
    heading: 'رصد تقريبي للبلد',
    body: 'عند تفعيل جلسة محفظة موثقة، قد يسجل VeInvite رمز بلد مكوّنًا من حرفين توفره بنية طرفية موثوقة. يمكن حفظ إشارة موقع الشبكة التقريبية هذه مع المحفظة التي سجّلت الدخول، حتى لو لم تدعُ أحدًا بعد، ومع تفعيل الإحالة، وتُستخدم فقط في الإحصاءات والترتيبات المجمعة حسب البلد. ما دام الموقع غير معروف، يمكن أن تُحتسب لغة التطبيق التي اختارها الشخص تقديرًا إذا كانت تشير إلى بلد واحد، مثل التركية لتركيا، إلى أن يتأكد الموقع. لا يخزن VeInvite عناوين IP الخام لهذه الميزة، ولا ينشر ربطًا بين المحافظ والبلدان. ولا يُعامل رمز البلد على أنه جنسية أو موقع دقيق.',
  },
  bn: {
    updated: 'সর্বশেষ হালনাগাদ: ৩০ ডিসেম্বর ২০২৬',
    heading: 'আনুমানিক দেশ পর্যবেক্ষণ',
    body: 'যাচাইকৃত ওয়ালেট সেশন সক্রিয় থাকলে VeInvite বিশ্বস্ত এজ অবকাঠামো থেকে পাওয়া দুই অক্ষরের দেশের কোড রেকর্ড করতে পারে। এই আনুমানিক নেটওয়ার্ক-অবস্থান সংকেতটি সাইন ইন করা ওয়ালেটের সঙ্গে (সেটি এখনও কাউকে আমন্ত্রণ না জানালেও) এবং রেফারেল সক্রিয়করণের সঙ্গে সংরক্ষণ করা যেতে পারে এবং শুধু দেশভিত্তিক সমষ্টিগত পরিসংখ্যান ও র‍্যাঙ্কিংয়ে ব্যবহার করা হয়। অবস্থান জানা না থাকলে, ব্যক্তির বেছে নেওয়া অ্যাপের ভাষা একটি মাত্র দেশ নির্দেশ করলে (যেমন তুর্কি ভাষার জন্য তুরস্ক) অবস্থান নিশ্চিত না হওয়া পর্যন্ত তা আনুমানিক হিসেবে ধরা হতে পারে। VeInvite এই সুবিধার জন্য কাঁচা IP ঠিকানা সংরক্ষণ করে না এবং ওয়ালেট-দেশ ম্যাপিং প্রকাশ করে না। দেশের কোডকে জাতীয়তা বা নির্ভুল অবস্থান হিসেবে ধরা হয় না।',
  },
  pt: {
    updated: 'Última atualização: 30 de dezembro de 2026',
    heading: 'Observação aproximada do país',
    body: 'Quando há uma sessão de carteira verificada ativa, o VeInvite pode registrar um código de país de duas letras fornecido por uma infraestrutura de borda confiável. Esse sinal aproximado de localização de rede pode ser preservado com a carteira que entrou no app, mesmo que ela ainda não tenha convidado ninguém, e com a ativação do convite. Ele é usado somente para estatísticas e rankings agregados por país. Enquanto nenhuma localização for conhecida, o idioma do app escolhido pela pessoa pode contar como estimativa se apontar para um único país, como o turco para a Turquia, até que uma localização seja confirmada. O VeInvite não armazena endereços IP brutos para esse recurso e não publica vínculos entre carteiras e países. O código do país não é tratado como nacionalidade nem como localização precisa.',
  },
  ru: {
    updated: 'Последнее обновление: 30 декабря 2026 г.',
    heading: 'Приблизительное определение страны',
    body: 'Во время подтверждённой сессии кошелька VeInvite может записывать двухбуквенный код страны, предоставленный доверенной edge-инфраструктурой. Этот приблизительный сигнал сетевого местоположения может сохраняться вместе с кошельком, с которого выполнен вход, даже если с него ещё никого не приглашали, и вместе с активацией приглашения. Он используется только для агрегированной статистики и рейтингов по странам. Пока местоположение неизвестно, выбранный человеком язык приложения может учитываться как оценка, если он указывает на одну страну, например турецкий на Турцию, до подтверждения местоположения. VeInvite не хранит необработанные IP-адреса для этой функции и не публикует соответствия между кошельками и странами. Код страны не считается гражданством или точным местоположением.',
  },
  id: {
    updated: 'Terakhir diperbarui: 30 Desember 2026',
    heading: 'Pengamatan negara secara kasar',
    body: 'Saat sesi dompet terverifikasi aktif, VeInvite dapat mencatat kode negara dua huruf yang diberikan oleh infrastruktur edge tepercaya. Sinyal lokasi jaringan yang bersifat kasar ini dapat disimpan bersama dompet yang masuk, meskipun dompet itu belum mengundang siapa pun, dan bersama aktivasi undangan. Sinyal ini hanya digunakan untuk statistik serta peringkat negara secara agregat. Selama lokasi belum diketahui, bahasa aplikasi yang dipilih seseorang dapat dihitung sebagai perkiraan jika menunjuk ke satu negara, misalnya bahasa Turki untuk Turki, sampai lokasi terkonfirmasi. VeInvite tidak menyimpan alamat IP mentah untuk fitur ini, dan tidak memublikasikan pemetaan dompet ke negara. Kode negara tidak dianggap sebagai kewarganegaraan atau lokasi yang presisi.',
  },
  vi: {
    updated: 'Cập nhật lần cuối: 30 tháng 12, 2026',
    heading: 'Ghi nhận quốc gia ở mức khái quát',
    body: 'Khi một phiên ví đã xác minh đang hoạt động, VeInvite có thể ghi lại mã quốc gia gồm hai chữ cái do hạ tầng biên đáng tin cậy cung cấp. Tín hiệu vị trí mạng ở mức khái quát này có thể được lưu cùng ví đã đăng nhập, kể cả khi ví đó chưa mời ai, và cùng thời điểm kích hoạt lời mời. Tín hiệu này chỉ dùng cho số liệu tổng hợp và bảng xếp hạng theo quốc gia. Khi chưa biết vị trí, ngôn ngữ ứng dụng mà người dùng đã chọn có thể được tính là ước đoán nếu chỉ đến một quốc gia, ví dụ tiếng Thổ Nhĩ Kỳ cho Thổ Nhĩ Kỳ, cho đến khi vị trí được xác nhận. VeInvite không lưu địa chỉ IP thô cho tính năng này và không công khai ánh xạ giữa ví và quốc gia. Mã quốc gia không được coi là quốc tịch hoặc vị trí chính xác.',
  },
  'zh-tw': {
    updated: '最後更新：2026年12月30日',
    heading: '概略國家資訊',
    body: '在已驗證的錢包工作階段有效期間，VeInvite 可能記錄由可信任邊緣基礎設施提供的兩碼國家代碼。這項概略網路位置訊號可與已登入的錢包一起保存（即使該錢包尚未邀請任何人），也可與邀請啟用資料一起保存，且只用於國家彙總統計與排名。在位置未知期間，如果使用者選擇的應用程式語言指向某一個國家（例如土耳其語對應土耳其），該語言可作為估計值使用，直到位置獲得確認。VeInvite 不會為此功能儲存原始 IP 位址，也不會公開錢包與國家的對應關係。國家代碼不代表國籍或精確位置。',
  },
  sv: {
    updated: 'Senast uppdaterad: 30 december 2026',
    heading: 'Grov landsobservation',
    body: 'När en verifierad plånbokssession är aktiv kan VeInvite registrera en landskod med två bokstäver från betrodd edge-infrastruktur. Denna grova nätverkspositionssignal kan sparas tillsammans med plånboken som loggade in, även om den ännu inte har bjudit in någon, och tillsammans med aktiveringen av en inbjudan. Den används endast för aggregerad landsstatistik och rankning. Så länge ingen plats är känd kan det appspråk som personen har valt räknas som en uppskattning om det pekar på ett enda land, till exempel turkiska för Turkiet, tills en plats har bekräftats. VeInvite lagrar inte råa IP-adresser för den här funktionen och publicerar inte kopplingar mellan plånböcker och länder. Landskoden betraktas inte som nationalitet eller exakt plats.',
  },
  ro: {
    updated: 'Ultima actualizare: 30 decembrie 2026',
    heading: 'Observarea aproximativă a țării',
    body: 'Când este activă o sesiune de portofel verificată, VeInvite poate înregistra un cod de țară din două litere furnizat de o infrastructură edge de încredere. Acest semnal aproximativ de locație a rețelei poate fi păstrat împreună cu portofelul care s-a conectat, chiar dacă nu a invitat încă pe nimeni, și împreună cu activarea invitației. Este folosit numai pentru statistici și clasamente agregate pe țări. Cât timp nu se cunoaște nicio locație, limba aleasă în aplicație poate conta ca estimare dacă indică o singură țară, de exemplu turca pentru Turcia, până când o locație este confirmată. VeInvite nu stochează adrese IP brute pentru această funcție și nu publică asocieri între portofele și țări. Codul țării nu este tratat ca naționalitate sau locație exactă.',
  },
  ur: {
    updated: 'آخری تازہ کاری: 30 دسمبر 2026',
    heading: 'ملک کی عمومی سطح پر شناخت',
    body: 'تصدیق شدہ والٹ سیشن فعال ہونے پر VeInvite قابلِ اعتماد ایج انفراسٹرکچر سے ملنے والا دو حرفی ملکی کوڈ ریکارڈ کر سکتا ہے۔ نیٹ ورک مقام کا یہ عمومی اشارہ سائن اِن کرنے والے والٹ کے ساتھ، چاہے اس نے ابھی کسی کو دعوت نہ دی ہو، اور دعوت کی فعالی کے ساتھ محفوظ کیا جا سکتا ہے اور صرف ملک وار مجموعی اعداد و شمار اور درجہ بندی کے لیے استعمال ہوتا ہے۔ جب تک مقام معلوم نہ ہو، صارف کی منتخب کردہ ایپ زبان اگر ایک ہی ملک کی طرف اشارہ کرے، جیسے ترکی زبان ترکیہ کے لیے، تو مقام کی تصدیق ہونے تک اسے اندازے کے طور پر گنا جا سکتا ہے۔ VeInvite اس خصوصیت کے لیے خام IP پتے محفوظ نہیں کرتا اور والٹ سے ملک کی میپنگ شائع نہیں کرتا۔ ملکی کوڈ کو شہریت یا درست مقام نہیں سمجھا جاتا۔',
  },
  pcm: {
    updated: 'Last updated: 30 December 2026',
    heading: 'Country info for general level',
    body: 'When verified wallet session dey active, VeInvite fit record two-letter country code wey trusted edge infrastructure provide. This general network-location signal fit stay with the wallet wey sign in, even if e never invite anybody yet, and with referral activation. Na only aggregate country statistics and ranking e dey serve. As long as we never know the location, the app language wey person choose fit count as estimate if e point to one country, like Turkish for Türkiye, until location confirm. VeInvite no dey store raw IP address for this feature, and no dey publish wallet-to-country mapping. Country code no mean nationality or exact location.',
  },
  arz: {
    updated: 'آخر تحديث: 30 ديسمبر 2026',
    heading: 'تحديد تقريبي للبلد',
    body: 'لما جلسة المحفظة الموثقة تكون شغالة، VeInvite ممكن يسجل كود بلد من حرفين جاي من بنية edge موثوقة. الإشارة التقريبية لمكان الشبكة دي ممكن تتحفظ مع المحفظة اللي سجلت الدخول، حتى لو لسه ما دعتش حد، ومع تفعيل الدعوة، وبتتستخدم بس في إحصائيات وترتيبات مجمعة حسب البلد. طول ما المكان مش معروف، لغة التطبيق اللي الشخص اختارها ممكن تتحسب تقدير لو بتشاور على بلد واحد، زي التركي لتركيا، لحد ما المكان يتأكد. VeInvite ما بيخزنش عناوين IP الخام للميزة دي، وما بينشرش ربط بين المحافظ والبلدان. كود البلد مش معناه الجنسية ولا المكان الدقيق.',
  },
  mr: {
    updated: 'शेवटचे अद्यतन: 30 डिसेंबर 2026',
    heading: 'देशाची साधारण नोंद',
    body: 'सत्यापित वॉलेट सत्र सक्रिय असताना VeInvite विश्वासार्ह एज पायाभूत सुविधेकडून मिळालेला दोन-अक्षरी देश कोड नोंदवू शकते. हा साधारण नेटवर्क-स्थान संकेत साइन इन केलेल्या वॉलेटसोबत (त्याने अजून कोणालाही आमंत्रित केले नसले तरी) आणि रेफरल सक्रियतेसोबत जतन केला जाऊ शकतो आणि फक्त देशनिहाय एकत्रित आकडेवारी व क्रमवारीसाठी वापरला जातो. स्थान माहीत नसताना, व्यक्तीने निवडलेली अॅप भाषा एकाच देशाकडे निर्देश करत असेल (उदा. तुर्की भाषेसाठी तुर्किये), तर स्थानाची पुष्टी होईपर्यंत ती अंदाज म्हणून धरली जाऊ शकते. VeInvite या सुविधेसाठी कच्चे IP पत्ते साठवत नाही आणि वॉलेट-देश जोडणी सार्वजनिक करत नाही. देश कोड म्हणजे राष्ट्रीयत्व किंवा अचूक स्थान नाही.',
  },
  te: {
    updated: 'చివరిగా నవీకరించబడింది: 30 డిసెంబర్ 2026',
    heading: 'సుమారు దేశ సమాచారం',
    body: 'ధృవీకరించిన వాలెట్ సెషన్ సక్రియంగా ఉన్నప్పుడు VeInvite నమ్మదగిన ఎడ్జ్ మౌలిక సదుపాయం అందించే రెండు అక్షరాల దేశ కోడ్‌ను నమోదు చేయవచ్చు. ఈ సుమారు నెట్‌వర్క్-స్థాన సంకేతాన్ని సైన్ ఇన్ చేసిన వాలెట్‌తో (అది ఇంకా ఎవరినీ ఆహ్వానించకపోయినా) మరియు రిఫరల్ యాక్టివేషన్‌తో భద్రపరచవచ్చు. దీన్ని దేశవారీ సమగ్ర గణాంకాలు మరియు ర్యాంకింగ్‌ల కోసం మాత్రమే ఉపయోగిస్తారు. స్థానం తెలియనప్పుడు, వ్యక్తి ఎంచుకున్న యాప్ భాష ఒకే దేశాన్ని సూచిస్తే (ఉదాహరణకు టర్కిష్ భాషకు తుర్కియే), స్థానం నిర్ధారణ అయ్యే వరకు దాన్ని అంచనాగా లెక్కించవచ్చు. VeInvite ఈ ఫీచర్ కోసం ముడి IP చిరునామాలను నిల్వ చేయదు మరియు వాలెట్-దేశ మ్యాపింగ్‌లను ప్రచురించదు. దేశ కోడ్‌ను జాతీయతగా లేదా ఖచ్చితమైన స్థానంగా పరిగణించరు.',
  },
  sw: {
    updated: 'Ilisasishwa mwisho: 30 Desemba 2026',
    heading: 'Utambuzi wa nchi kwa kiwango cha jumla',
    body: 'Kipindi cha pochi kilichothibitishwa kinapokuwa hai, VeInvite inaweza kurekodi msimbo wa nchi wa herufi mbili unaotolewa na miundombinu ya edge inayoaminika. Ishara hii ya jumla ya eneo la mtandao inaweza kuhifadhiwa pamoja na pochi iliyoingia, hata kama bado haijamwalika mtu yeyote, na pamoja na uanzishaji wa mwaliko. Inatumika tu kwa takwimu na viwango vya jumla vya nchi. Wakati eneo halijulikani, lugha ya programu ambayo mtu amechagua inaweza kuhesabiwa kama makadirio ikiwa inaelekeza kwenye nchi moja, kama Kituruki kwa Uturuki, hadi eneo lithibitishwe. VeInvite haihifadhi anwani ghafi za IP kwa kipengele hiki, na haichapishi uhusiano wa pochi na nchi. Msimbo wa nchi hauchukuliwi kuwa uraia au eneo sahihi.',
  },
  ha: {
    updated: 'An sabunta: 30 Disamba 2026',
    heading: 'Bayanan ƙasa a matakin gaba ɗaya',
    body: 'Lokacin da zaman walat da aka tabbatar yake aiki, VeInvite na iya rubuta lambar ƙasa mai haruffa biyu daga amintaccen tsarin edge. Ana iya adana wannan alamar wurin cibiyar sadarwa ta gaba ɗaya tare da walat ɗin da ya shiga, ko da bai gayyaci kowa ba tukuna, da kuma tare da kunna gayyata. Ana amfani da ita kawai don ƙididdiga da matsayi na ƙasashe a dunkule. Muddin ba a san wuri ba, harshen manhajar da mutum ya zaɓa zai iya zama kiyasi idan yana nuna ƙasa ɗaya, kamar Turkanci ga Turkiyya, har sai an tabbatar da wuri. VeInvite ba ya adana ainihin adireshin IP don wannan fasalin, kuma ba ya wallafa haɗin walat da ƙasa. Ba a ɗaukar lambar ƙasa a matsayin ɗan ƙasa ko takamaiman wuri.',
  },
  el: {
    updated: 'Τελευταία ενημέρωση: 30 Δεκεμβρίου 2026',
    heading: 'Κατά προσέγγιση αναγνώριση χώρας',
    body: 'Όταν είναι ενεργή μια επαληθευμένη συνεδρία πορτοφολιού, το VeInvite μπορεί να καταγράφει έναν κωδικό χώρας δύο γραμμάτων που παρέχεται από αξιόπιστη υποδομή edge. Αυτό το κατά προσέγγιση σήμα τοποθεσίας δικτύου μπορεί να διατηρείται μαζί με το πορτοφόλι που συνδέθηκε, ακόμη και αν δεν έχει προσκαλέσει ακόμη κανέναν, και μαζί με την ενεργοποίηση της πρόσκλησης. Χρησιμοποιείται μόνο για συγκεντρωτικά στατιστικά και κατατάξεις ανά χώρα. Όσο η τοποθεσία είναι άγνωστη, η γλώσσα εφαρμογής που επέλεξε το άτομο μπορεί να μετρήσει ως εκτίμηση αν δείχνει μία μόνο χώρα, όπως τα τουρκικά για την Τουρκία, μέχρι να επιβεβαιωθεί τοποθεσία. Το VeInvite δεν αποθηκεύει ακατέργαστες διευθύνσεις IP για αυτή τη λειτουργία και δεν δημοσιεύει αντιστοιχίσεις πορτοφολιού με χώρα. Ο κωδικός χώρας δεν θεωρείται εθνικότητα ή ακριβής τοποθεσία.',
  },
  cs: {
    updated: 'Poslední aktualizace: 30. prosince 2026',
    heading: 'Přibližné určení země',
    body: 'Když je aktivní ověřená relace peněženky, VeInvite může zaznamenat dvoupísmenný kód země poskytnutý důvěryhodnou edge infrastrukturou. Tento hrubý signál síťové polohy může být uložen spolu s peněženkou, která se přihlásila, i když zatím nikoho nepozvala, a spolu s aktivací doporučení. Používá se pouze pro souhrnné statistiky a žebříčky podle zemí. Dokud není poloha známa, může se jazyk aplikace, který si člověk zvolil, počítat jako odhad, pokud ukazuje na jedinou zemi, například turečtina na Turecko, dokud se poloha nepotvrdí. VeInvite pro tuto funkci neukládá nezpracované IP adresy a nezveřejňuje vazby mezi peněženkami a zeměmi. Kód země není považován za údaj o státní příslušnosti ani přesné poloze.',
  },
};
