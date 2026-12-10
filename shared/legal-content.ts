import type { AppLocale } from "../lib/localization/core";

export const LEGAL_CONTACT_EMAIL = "kamfocus880@gmail.com";
export const LEGAL_UPDATED_ON: Record<AppLocale, string> = {
  fr: "10 décembre 2026",
  en: "10 December 2026",
  ar: "10 ديسمبر 2026",
  bn: "১০ ডিসেম্বর ২০২৬",
};

export type LegalSection = { heading: string; paragraphs: string[] };
export type LegalDocument = { title: string; updatedLabel: string; intro: string; sections: LegalSection[] };
type LocalizedDocument = Record<AppLocale, LegalDocument>;

export const PRIVACY_POLICY: LocalizedDocument = {
  fr: {
    title: "Politique de confidentialité",
    updatedLabel: "Dernière mise à jour",
    intro: "Cette politique explique quelles données Kam Focus (Tchad) collecte, pourquoi, et comment les faire supprimer.",
    sections: [
      {
        heading: "Qui nous sommes",
        paragraphs: ["Kam Focus est un service en ligne, exploité depuis le Tchad, qui permet de créer des photos, des vidéos et de la musique à l’aide de l’intelligence artificielle. Contact : " + LEGAL_CONTACT_EMAIL + "."],
      },
      {
        heading: "Données de compte",
        paragraphs: [
          "Vous pouvez créer un compte ou vous connecter avec votre adresse courriel (code de vérification et mot de passe) ou avec Google. L’authentification est assurée par Supabase.",
          "Lors d’une connexion avec Google, nous recevons votre nom, votre adresse courriel et votre photo de profil Google. Ces informations servent à identifier votre compte.",
        ],
      },
      {
        heading: "Contenus et générations",
        paragraphs: [
          "Les photos, textes et descriptions que vous fournissez, ainsi que les photos, vidéos et musiques générées, sont enregistrés dans un stockage sécurisé hébergé par Supabase afin que vous puissiez les retrouver dans vos projets.",
          "Pour produire vos créations, vos demandes (texte, images) sont transmises à des fournisseurs d’intelligence artificielle : Google (Gemini/Omni pour la vidéo, Lyria pour la musique) et Hugging Face, qui peut s’appuyer sur fal.ai (pour les photos).",
        ],
      },
      {
        heading: "Paiements et crédits",
        paragraphs: [
          "Pour les paiements Mobile Money (Moov Money et Airtel Money Tchad), nous enregistrons le montant, la référence de transaction et, si vous l’importez, la capture du reçu.",
          "Pour les paiements en USDT (réseau BEP20), nous enregistrons le montant et l’identifiant de transaction (TxID).",
          "Ces informations servent uniquement à vérifier votre paiement et à créditer votre compte. Nous ne stockons jamais votre code PIN Mobile Money.",
        ],
      },
      {
        heading: "Notifications",
        paragraphs: ["Si vous autorisez les notifications sur votre téléphone, nous enregistrons le jeton de notification Expo de votre appareil afin de vous prévenir (paiement, crédits, génération terminée, nouvelle publication)."],
      },
      {
        heading: "Statistiques de visite",
        paragraphs: [
          "Pour mesurer la fréquentation du site, nous enregistrons chaque page vue : la page, la date et l’heure, le type d’appareil, le navigateur, la langue, le site d’origine et, si vous êtes connecté, votre numéro de compte. Aucun cookie publicitaire n’est utilisé.",
          "Le pays et la ville sont estimés à partir de votre adresse IP au moment de la visite (base « IP to City Lite » de DB-IP). L’adresse IP elle-même n’est pas conservée : nous gardons seulement une empreinte chiffrée qui change chaque jour. Ces statistiques sont visibles uniquement par l’administrateur et sont supprimées après 400 jours.",
        ],
      },
      {
        heading: "Utilisation et partage",
        paragraphs: [
          "Vos données servent à faire fonctionner le service, à vérifier les paiements, à assurer la sécurité et à vous assister. Nous ne vendons pas vos données.",
          "Elles sont traitées par nos prestataires techniques : Supabase (comptes, base de données, stockage), Render (hébergement), Google, Hugging Face et fal.ai (génération), Expo (notifications).",
        ],
      },
      {
        heading: "Conservation et suppression",
        paragraphs: [
          "Nous conservons vos données tant que votre compte existe. Vous pouvez demander la suppression de votre compte et de vos données en écrivant à " + LEGAL_CONTACT_EMAIL + " depuis l’adresse courriel de votre compte.",
        ],
      },
      {
        heading: "Vos choix",
        paragraphs: ["Vous pouvez demander l’accès, la correction ou la suppression de vos données, et désactiver les notifications dans les réglages de votre téléphone. Pour toute question : " + LEGAL_CONTACT_EMAIL + "."],
      },
    ],
  },
  en: {
    title: "Privacy Policy",
    updatedLabel: "Last updated",
    intro: "This policy explains what data Kam Focus (Chad) collects, why, and how to have it deleted.",
    sections: [
      {
        heading: "Who we are",
        paragraphs: ["Kam Focus is an online service, operated from Chad, for creating photos, videos and music with artificial intelligence. Contact: " + LEGAL_CONTACT_EMAIL + "."],
      },
      {
        heading: "Account data",
        paragraphs: [
          "You can create an account or sign in with your email address (verification code and password) or with Google. Authentication is provided by Supabase.",
          "When you sign in with Google, we receive your name, email address and Google profile picture. This information is used to identify your account.",
        ],
      },
      {
        heading: "Content and generations",
        paragraphs: [
          "The photos, text and descriptions you provide, and the photos, videos and music you generate, are stored in secure storage hosted by Supabase so you can find them again in your projects.",
          "To produce your creations, your requests (text, images) are sent to artificial intelligence providers: Google (Gemini/Omni for video, Lyria for music) and Hugging Face, which may use fal.ai (for photos).",
        ],
      },
      {
        heading: "Payments and credits",
        paragraphs: [
          "For Mobile Money payments (Moov Money and Airtel Money Chad), we store the amount, the transaction reference and, if you upload it, the receipt screenshot.",
          "For USDT payments (BEP20 network), we store the amount and the transaction ID (TxID).",
          "This information is used only to verify your payment and credit your account. We never store your Mobile Money PIN.",
        ],
      },
      {
        heading: "Notifications",
        paragraphs: ["If you allow notifications on your phone, we store your device’s Expo push token to notify you (payment, credits, finished generation, new post)."],
      },
      {
        heading: "Visit statistics",
        paragraphs: [
          "To measure site traffic, we record each page view: the page, the date and time, the device type, the browser, the language, the referring site and, if you are signed in, your account number. No advertising cookies are used.",
          "Country and city are estimated from your IP address at the time of the visit (DB-IP “IP to City Lite” database). The IP address itself is not kept: we only store an encrypted fingerprint that changes every day. These statistics are visible only to the administrator and are deleted after 400 days.",
        ],
      },
      {
        heading: "Use and sharing",
        paragraphs: [
          "Your data is used to run the service, verify payments, keep the service secure and support you. We do not sell your data.",
          "It is processed by our technical providers: Supabase (accounts, database, storage), Render (hosting), Google, Hugging Face and fal.ai (generation), Expo (notifications).",
        ],
      },
      {
        heading: "Retention and deletion",
        paragraphs: ["We keep your data as long as your account exists. You can request deletion of your account and data by writing to " + LEGAL_CONTACT_EMAIL + " from the email address of your account."],
      },
      {
        heading: "Your choices",
        paragraphs: ["You can request access to, correction or deletion of your data, and turn off notifications in your phone settings. For any question: " + LEGAL_CONTACT_EMAIL + "."],
      },
    ],
  },
  ar: {
    title: "سياسة الخصوصية",
    updatedLabel: "آخر تحديث",
    intro: "توضح هذه السياسة البيانات التي يجمعها Kam Focus (تشاد)، ولماذا، وكيفية طلب حذفها.",
    sections: [
      {
        heading: "من نحن",
        paragraphs: ["Kam Focus خدمة عبر الإنترنت تُدار من تشاد، تتيح إنشاء صور وفيديوهات وموسيقى باستخدام الذكاء الاصطناعي. للتواصل: " + LEGAL_CONTACT_EMAIL + "."],
      },
      {
        heading: "بيانات الحساب",
        paragraphs: [
          "يمكنك إنشاء حساب أو تسجيل الدخول بعنوان بريدك الإلكتروني (رمز تحقق وكلمة مرور) أو عبر Google. تتولى Supabase المصادقة.",
          "عند تسجيل الدخول عبر Google، نتلقى اسمك وعنوان بريدك الإلكتروني وصورة ملفك الشخصي على Google. تُستخدم هذه المعلومات للتعرف على حسابك.",
        ],
      },
      {
        heading: "المحتوى والإنشاءات",
        paragraphs: [
          "تُحفظ الصور والنصوص والأوصاف التي تقدمها، وكذلك الصور والفيديوهات والموسيقى التي يتم إنشاؤها، في مساحة تخزين آمنة تستضيفها Supabase حتى تتمكن من العثور عليها في مشاريعك.",
          "لإنتاج إبداعاتك، تُرسل طلباتك (نصوص وصور) إلى مزودي الذكاء الاصطناعي: Google (‏Gemini/Omni للفيديو وLyria للموسيقى) وHugging Face الذي قد يعتمد على fal.ai (للصور).",
        ],
      },
      {
        heading: "المدفوعات والأرصدة",
        paragraphs: [
          "بالنسبة لمدفوعات الأموال عبر الهاتف (Moov Money وAirtel Money تشاد)، نسجل المبلغ ومرجع المعاملة، ولقطة الإيصال إذا قمت برفعها.",
          "بالنسبة لمدفوعات USDT (شبكة BEP20)، نسجل المبلغ ومعرّف المعاملة (TxID).",
          "تُستخدم هذه المعلومات فقط للتحقق من دفعتك وإضافة الرصيد إلى حسابك. لا نخزن أبدًا رمز PIN الخاص بأموالك عبر الهاتف.",
        ],
      },
      {
        heading: "الإشعارات",
        paragraphs: ["إذا سمحت بالإشعارات على هاتفك، نسجل رمز إشعارات Expo الخاص بجهازك لإبلاغك (الدفع، الأرصدة، اكتمال الإنشاء، منشور جديد)."],
      },
      {
        heading: "إحصاءات الزيارات",
        paragraphs: [
          "لقياس عدد زوار الموقع، نسجّل كل صفحة تتم زيارتها: الصفحة والتاريخ والوقت ونوع الجهاز والمتصفح واللغة والموقع الذي أتيت منه، ورقم حسابك إذا كنت مسجّل الدخول. لا نستخدم أي ملفات تعريف ارتباط إعلانية.",
          "يُقدَّر البلد والمدينة من عنوان IP الخاص بك وقت الزيارة (قاعدة بيانات «IP to City Lite» من DB-IP). لا نحتفظ بعنوان IP نفسه، بل ببصمة مشفّرة تتغيّر كل يوم فقط. هذه الإحصاءات لا يراها إلا المسؤول، وتُحذف بعد 400 يوم.",
        ],
      },
      {
        heading: "الاستخدام والمشاركة",
        paragraphs: [
          "تُستخدم بياناتك لتشغيل الخدمة والتحقق من المدفوعات وضمان الأمان ومساعدتك. نحن لا نبيع بياناتك.",
          "يعالجها مزودونا التقنيون: Supabase (الحسابات وقاعدة البيانات والتخزين)، وRender (الاستضافة)، وGoogle وHugging Face وfal.ai (الإنشاء)، وExpo (الإشعارات).",
        ],
      },
      {
        heading: "الاحتفاظ والحذف",
        paragraphs: ["نحتفظ ببياناتك طالما كان حسابك موجودًا. يمكنك طلب حذف حسابك وبياناتك بالكتابة إلى " + LEGAL_CONTACT_EMAIL + " من عنوان البريد الإلكتروني الخاص بحسابك."],
      },
      {
        heading: "خياراتك",
        paragraphs: ["يمكنك طلب الوصول إلى بياناتك أو تصحيحها أو حذفها، وإيقاف الإشعارات من إعدادات هاتفك. لأي سؤال: " + LEGAL_CONTACT_EMAIL + "."],
      },
    ],
  },
  bn: {
    title: "গোপনীয়তা নীতি",
    updatedLabel: "সর্বশেষ হালনাগাদ",
    intro: "এই নীতিতে ব্যাখ্যা করা হয়েছে Kam Focus (চাদ) কোন তথ্য সংগ্রহ করে, কেন করে এবং কীভাবে তা মুছে ফেলার অনুরোধ করবেন।",
    sections: [
      {
        heading: "আমরা কারা",
        paragraphs: ["Kam Focus একটি অনলাইন সেবা, যা চাদ থেকে পরিচালিত হয় এবং কৃত্রিম বুদ্ধিমত্তার সাহায্যে ছবি, ভিডিও ও সঙ্গীত তৈরি করতে দেয়। যোগাযোগ: " + LEGAL_CONTACT_EMAIL + "।"],
      },
      {
        heading: "অ্যাকাউন্টের তথ্য",
        paragraphs: [
          "আপনি আপনার ইমেইল ঠিকানা (যাচাইকরণ কোড ও পাসওয়ার্ড) অথবা Google দিয়ে অ্যাকাউন্ট তৈরি বা সাইন ইন করতে পারেন। প্রমাণীকরণের দায়িত্বে Supabase।",
          "Google দিয়ে সাইন ইন করলে আমরা আপনার নাম, ইমেইল ঠিকানা ও Google প্রোফাইল ছবি পাই। এই তথ্য আপনার অ্যাকাউন্ট শনাক্ত করতে ব্যবহৃত হয়।",
        ],
      },
      {
        heading: "কনটেন্ট ও তৈরি করা মিডিয়া",
        paragraphs: [
          "আপনার দেওয়া ছবি, লেখা ও বর্ণনা এবং তৈরি হওয়া ছবি, ভিডিও ও সঙ্গীত Supabase-এর নিরাপদ স্টোরেজে রাখা হয়, যাতে আপনি সেগুলো আপনার প্রজেক্টে খুঁজে পান।",
          "আপনার সৃষ্টি তৈরি করতে আপনার অনুরোধ (লেখা, ছবি) কৃত্রিম বুদ্ধিমত্তা প্রদানকারীদের কাছে পাঠানো হয়: Google (ভিডিওর জন্য Gemini/Omni, সঙ্গীতের জন্য Lyria) এবং Hugging Face, যা fal.ai ব্যবহার করতে পারে (ছবির জন্য)।",
        ],
      },
      {
        heading: "পেমেন্ট ও ক্রেডিট",
        paragraphs: [
          "মোবাইল মানি পেমেন্টের (Moov Money ও Airtel Money চাদ) ক্ষেত্রে আমরা পরিমাণ, লেনদেনের রেফারেন্স এবং আপনি আপলোড করলে রসিদের স্ক্রিনশট সংরক্ষণ করি।",
          "USDT পেমেন্টের (BEP20 নেটওয়ার্ক) ক্ষেত্রে আমরা পরিমাণ ও লেনদেন আইডি (TxID) সংরক্ষণ করি।",
          "এই তথ্য শুধু আপনার পেমেন্ট যাচাই ও আপনার অ্যাকাউন্টে ক্রেডিট যোগ করতে ব্যবহৃত হয়। আমরা কখনো আপনার মোবাইল মানির PIN সংরক্ষণ করি না।",
        ],
      },
      {
        heading: "নোটিফিকেশন",
        paragraphs: ["আপনি ফোনে নোটিফিকেশনের অনুমতি দিলে আমরা আপনার ডিভাইসের Expo পুশ টোকেন সংরক্ষণ করি, যাতে আপনাকে জানানো যায় (পেমেন্ট, ক্রেডিট, তৈরি সম্পন্ন, নতুন পোস্ট)।"],
      },
      {
        heading: "ভিজিটের পরিসংখ্যান",
        paragraphs: [
          "সাইটে কত মানুষ আসে তা মাপতে আমরা প্রতিটি পেজ ভিউ রেকর্ড করি: পেজ, তারিখ ও সময়, ডিভাইসের ধরন, ব্রাউজার, ভাষা, কোন সাইট থেকে এসেছেন এবং লগ ইন থাকলে আপনার অ্যাকাউন্ট নম্বর। কোনো বিজ্ঞাপনী কুকি ব্যবহার করা হয় না।",
          "ভিজিটের সময় আপনার IP ঠিকানা থেকে দেশ ও শহর অনুমান করা হয় (DB-IP-এর “IP to City Lite” ডেটাবেস)। IP ঠিকানাটি নিজে সংরক্ষণ করা হয় না: আমরা শুধু একটি এনক্রিপ্ট করা ছাপ রাখি, যা প্রতিদিন বদলে যায়। এই পরিসংখ্যান শুধু অ্যাডমিন দেখতে পান এবং ৪০০ দিন পরে মুছে ফেলা হয়।",
        ],
      },
      {
        heading: "ব্যবহার ও শেয়ারিং",
        paragraphs: [
          "আপনার তথ্য সেবা চালাতে, পেমেন্ট যাচাই করতে, নিরাপত্তা নিশ্চিত করতে ও আপনাকে সহায়তা করতে ব্যবহৃত হয়। আমরা আপনার তথ্য বিক্রি করি না।",
          "এটি আমাদের প্রযুক্তিগত প্রদানকারীরা প্রক্রিয়া করে: Supabase (অ্যাকাউন্ট, ডেটাবেস, স্টোরেজ), Render (হোস্টিং), Google, Hugging Face ও fal.ai (তৈরি), Expo (নোটিফিকেশন)।",
        ],
      },
      {
        heading: "সংরক্ষণ ও মুছে ফেলা",
        paragraphs: ["আপনার অ্যাকাউন্ট থাকা পর্যন্ত আমরা আপনার তথ্য রাখি। আপনার অ্যাকাউন্টের ইমেইল ঠিকানা থেকে " + LEGAL_CONTACT_EMAIL + "-এ লিখে আপনি আপনার অ্যাকাউন্ট ও তথ্য মুছে ফেলার অনুরোধ করতে পারেন।"],
      },
      {
        heading: "আপনার পছন্দ",
        paragraphs: ["আপনি আপনার তথ্য দেখা, সংশোধন বা মুছে ফেলার অনুরোধ করতে পারেন এবং ফোনের সেটিংসে নোটিফিকেশন বন্ধ করতে পারেন। যেকোনো প্রশ্নের জন্য: " + LEGAL_CONTACT_EMAIL + "।"],
      },
    ],
  },
};

export const TERMS_OF_SERVICE: LocalizedDocument = {
  fr: {
    title: "Conditions d’utilisation",
    updatedLabel: "Dernière mise à jour",
    intro: "Ces conditions régissent l’utilisation de Kam Focus (Tchad). En créant un compte ou en utilisant le service, vous les acceptez.",
    sections: [
      {
        heading: "Le service",
        paragraphs: ["Kam Focus permet de créer des photos, des vidéos et de la musique à l’aide de l’intelligence artificielle, et de les conserver dans vos projets. Certaines créations peuvent être publiées sur le fil de la communauté."],
      },
      {
        heading: "Compte",
        paragraphs: ["Vous devez fournir une adresse courriel valide ou utiliser votre compte Google. Vous êtes responsable de la confidentialité de votre mot de passe et de l’activité de votre compte."],
      },
      {
        heading: "Crédits et paiements",
        paragraphs: [
          "Les générations consomment des crédits. Les crédits s’achètent par Mobile Money (Moov Money ou Airtel Money Tchad) ou en USDT (réseau BEP20), selon les tarifs affichés dans l’application.",
          "Les crédits sont ajoutés après vérification du paiement par Kam Focus. Vérifiez le destinataire et le montant avant de confirmer un transfert, et ne partagez jamais votre code PIN.",
          "Les crédits ne sont pas remboursables en argent, sauf en cas de génération échouée : dans ce cas, les crédits utilisés sont recrédités automatiquement sur votre compte.",
        ],
      },
      {
        heading: "Utilisation acceptable",
        paragraphs: ["Vous vous engagez à ne pas utiliser Kam Focus pour créer ou diffuser des contenus illégaux, trompeurs, haineux, violents, sexuels impliquant des mineurs, ou portant atteinte aux droits d’autrui (image, droits d’auteur). Nous pouvons suspendre un compte qui ne respecte pas ces règles."],
      },
      {
        heading: "Vos contenus",
        paragraphs: ["Vous conservez vos droits sur les contenus que vous fournissez et sur les créations obtenues, dans le respect des conditions des fournisseurs d’intelligence artificielle. Vous garantissez avoir le droit d’utiliser les photos et textes que vous envoyez."],
      },
      {
        heading: "Disponibilité",
        paragraphs: ["Le service dépend de prestataires tiers et peut être interrompu ou modifié. Les résultats de l’intelligence artificielle peuvent varier et ne sont pas garantis."],
      },
      {
        heading: "Suppression du compte",
        paragraphs: ["Vous pouvez demander la suppression de votre compte à tout moment en écrivant à " + LEGAL_CONTACT_EMAIL + "."],
      },
      {
        heading: "Modifications et contact",
        paragraphs: ["Nous pouvons modifier ces conditions ; la date de mise à jour figure en haut de cette page. Pour toute question : " + LEGAL_CONTACT_EMAIL + "."],
      },
    ],
  },
  en: {
    title: "Terms of Service",
    updatedLabel: "Last updated",
    intro: "These terms govern the use of Kam Focus (Chad). By creating an account or using the service, you accept them.",
    sections: [
      {
        heading: "The service",
        paragraphs: ["Kam Focus lets you create photos, videos and music with artificial intelligence and keep them in your projects. Some creations can be published on the community feed."],
      },
      {
        heading: "Account",
        paragraphs: ["You must provide a valid email address or use your Google account. You are responsible for keeping your password confidential and for the activity on your account."],
      },
      {
        heading: "Credits and payments",
        paragraphs: [
          "Generations use credits. Credits can be bought with Mobile Money (Moov Money or Airtel Money Chad) or with USDT (BEP20 network), at the prices shown in the app.",
          "Credits are added after Kam Focus verifies the payment. Check the recipient and the amount before confirming a transfer, and never share your PIN.",
          "Credits cannot be refunded as money, except for failed generations: in that case, the credits used are automatically credited back to your account.",
        ],
      },
      {
        heading: "Acceptable use",
        paragraphs: ["You agree not to use Kam Focus to create or share content that is illegal, misleading, hateful, violent, sexual involving minors, or that infringes the rights of others (likeness, copyright). We may suspend an account that breaks these rules."],
      },
      {
        heading: "Your content",
        paragraphs: ["You keep your rights to the content you provide and to the creations you obtain, subject to the terms of the artificial intelligence providers. You confirm that you have the right to use the photos and text you send."],
      },
      {
        heading: "Availability",
        paragraphs: ["The service depends on third-party providers and may be interrupted or changed. Artificial intelligence results may vary and are not guaranteed."],
      },
      {
        heading: "Account deletion",
        paragraphs: ["You can request deletion of your account at any time by writing to " + LEGAL_CONTACT_EMAIL + "."],
      },
      {
        heading: "Changes and contact",
        paragraphs: ["We may change these terms; the update date is shown at the top of this page. For any question: " + LEGAL_CONTACT_EMAIL + "."],
      },
    ],
  },
  ar: {
    title: "شروط الاستخدام",
    updatedLabel: "آخر تحديث",
    intro: "تحكم هذه الشروط استخدام Kam Focus (تشاد). بإنشاء حساب أو استخدام الخدمة، فإنك توافق عليها.",
    sections: [
      {
        heading: "الخدمة",
        paragraphs: ["يتيح Kam Focus إنشاء صور وفيديوهات وموسيقى باستخدام الذكاء الاصطناعي والاحتفاظ بها في مشاريعك. يمكن نشر بعض الإبداعات في موجز المجتمع."],
      },
      {
        heading: "الحساب",
        paragraphs: ["يجب تقديم عنوان بريد إلكتروني صالح أو استخدام حساب Google الخاص بك. أنت مسؤول عن الحفاظ على سرية كلمة مرورك وعن النشاط على حسابك."],
      },
      {
        heading: "الأرصدة والمدفوعات",
        paragraphs: [
          "تستهلك عمليات الإنشاء أرصدة. يمكن شراء الأرصدة عبر الأموال عبر الهاتف (Moov Money أو Airtel Money تشاد) أو عبر USDT (شبكة BEP20)، وفق الأسعار المعروضة في التطبيق.",
          "تُضاف الأرصدة بعد تحقق Kam Focus من الدفع. تحقق من المستلم والمبلغ قبل تأكيد التحويل، ولا تشارك رمز PIN الخاص بك أبدًا.",
          "لا تُسترد الأرصدة نقدًا، إلا في حالة فشل الإنشاء: في هذه الحالة تُعاد الأرصدة المستخدمة تلقائيًا إلى حسابك.",
        ],
      },
      {
        heading: "الاستخدام المقبول",
        paragraphs: ["تلتزم بعدم استخدام Kam Focus لإنشاء أو نشر محتوى غير قانوني أو مضلل أو يحض على الكراهية أو عنيف أو جنسي يتضمن قاصرين، أو ينتهك حقوق الآخرين (الصورة، حقوق النشر). يمكننا تعليق الحساب الذي يخالف هذه القواعد."],
      },
      {
        heading: "محتواك",
        paragraphs: ["تحتفظ بحقوقك على المحتوى الذي تقدمه وعلى الإبداعات التي تحصل عليها، مع مراعاة شروط مزودي الذكاء الاصطناعي. وتؤكد أن لديك الحق في استخدام الصور والنصوص التي ترسلها."],
      },
      {
        heading: "التوفر",
        paragraphs: ["تعتمد الخدمة على مزودين خارجيين وقد تتوقف أو تتغير. قد تختلف نتائج الذكاء الاصطناعي وهي غير مضمونة."],
      },
      {
        heading: "حذف الحساب",
        paragraphs: ["يمكنك طلب حذف حسابك في أي وقت بالكتابة إلى " + LEGAL_CONTACT_EMAIL + "."],
      },
      {
        heading: "التعديلات والتواصل",
        paragraphs: ["قد نعدّل هذه الشروط؛ يظهر تاريخ التحديث في أعلى هذه الصفحة. لأي سؤال: " + LEGAL_CONTACT_EMAIL + "."],
      },
    ],
  },
  bn: {
    title: "ব্যবহারের শর্তাবলি",
    updatedLabel: "সর্বশেষ হালনাগাদ",
    intro: "এই শর্তাবলি Kam Focus (চাদ) ব্যবহার নিয়ন্ত্রণ করে। অ্যাকাউন্ট তৈরি বা সেবা ব্যবহার করলে আপনি এগুলো মেনে নিচ্ছেন।",
    sections: [
      {
        heading: "সেবা",
        paragraphs: ["Kam Focus কৃত্রিম বুদ্ধিমত্তার সাহায্যে ছবি, ভিডিও ও সঙ্গীত তৈরি করতে এবং সেগুলো আপনার প্রজেক্টে রাখতে দেয়। কিছু সৃষ্টি কমিউনিটি ফিডে প্রকাশ করা যায়।"],
      },
      {
        heading: "অ্যাকাউন্ট",
        paragraphs: ["আপনাকে একটি বৈধ ইমেইল ঠিকানা দিতে হবে অথবা আপনার Google অ্যাকাউন্ট ব্যবহার করতে হবে। আপনার পাসওয়ার্ড গোপন রাখা এবং আপনার অ্যাকাউন্টের কার্যকলাপের দায়িত্ব আপনার।"],
      },
      {
        heading: "ক্রেডিট ও পেমেন্ট",
        paragraphs: [
          "তৈরির কাজে ক্রেডিট খরচ হয়। অ্যাপে দেখানো মূল্যে মোবাইল মানি (Moov Money বা Airtel Money চাদ) অথবা USDT (BEP20 নেটওয়ার্ক) দিয়ে ক্রেডিট কেনা যায়।",
          "Kam Focus পেমেন্ট যাচাই করার পর ক্রেডিট যোগ হয়। স্থানান্তর নিশ্চিত করার আগে প্রাপক ও পরিমাণ যাচাই করুন এবং কখনো আপনার PIN শেয়ার করবেন না।",
          "ক্রেডিট টাকায় ফেরত দেওয়া হয় না, তবে তৈরি ব্যর্থ হলে ব্যবহৃত ক্রেডিট স্বয়ংক্রিয়ভাবে আপনার অ্যাকাউন্টে ফেরত দেওয়া হয়।",
        ],
      },
      {
        heading: "গ্রহণযোগ্য ব্যবহার",
        paragraphs: ["আপনি অবৈধ, বিভ্রান্তিকর, ঘৃণামূলক, সহিংস, নাবালক জড়িত যৌন, বা অন্যের অধিকার (ছবি, কপিরাইট) লঙ্ঘনকারী কনটেন্ট তৈরি বা প্রচারে Kam Focus ব্যবহার না করতে সম্মত হচ্ছেন। এই নিয়ম ভঙ্গকারী অ্যাকাউন্ট আমরা স্থগিত করতে পারি।"],
      },
      {
        heading: "আপনার কনটেন্ট",
        paragraphs: ["আপনার দেওয়া কনটেন্ট ও প্রাপ্ত সৃষ্টির অধিকার আপনারই থাকে, কৃত্রিম বুদ্ধিমত্তা প্রদানকারীদের শর্ত সাপেক্ষে। আপনি নিশ্চিত করছেন যে আপনার পাঠানো ছবি ও লেখা ব্যবহারের অধিকার আপনার আছে।"],
      },
      {
        heading: "প্রাপ্যতা",
        paragraphs: ["সেবাটি তৃতীয় পক্ষের প্রদানকারীদের উপর নির্ভরশীল এবং বন্ধ বা পরিবর্তিত হতে পারে। কৃত্রিম বুদ্ধিমত্তার ফলাফল ভিন্ন হতে পারে এবং নিশ্চিত নয়।"],
      },
      {
        heading: "অ্যাকাউন্ট মুছে ফেলা",
        paragraphs: ["আপনি যেকোনো সময় " + LEGAL_CONTACT_EMAIL + "-এ লিখে আপনার অ্যাকাউন্ট মুছে ফেলার অনুরোধ করতে পারেন।"],
      },
      {
        heading: "পরিবর্তন ও যোগাযোগ",
        paragraphs: ["আমরা এই শর্তাবলি পরিবর্তন করতে পারি; হালনাগাদের তারিখ এই পাতার উপরে দেখানো হয়। যেকোনো প্রশ্নের জন্য: " + LEGAL_CONTACT_EMAIL + "।"],
      },
    ],
  },
};

/** Page publique de suppression des données (exigée par Meta pour Facebook Login). */
export const DATA_DELETION: LocalizedDocument = {
  fr: {
    title: "Suppression de vos données",
    updatedLabel: "Dernière mise à jour",
    intro: "Cette page explique comment supprimer votre compte Kam Focus et les données qui y sont liées, y compris si vous vous connectez avec Facebook.",
    sections: [
      {
        heading: "Depuis l’application",
        paragraphs: [
          "Connectez-vous à Kam Focus, ouvrez l’onglet Profil, puis touchez « Supprimer mon compte ». Confirmez en écrivant SUPPRIMER. La suppression est immédiate.",
        ],
      },
      {
        heading: "Par courriel",
        paragraphs: [
          "Si vous ne pouvez plus vous connecter, écrivez à " + LEGAL_CONTACT_EMAIL + " depuis l’adresse courriel de votre compte, ou en indiquant le compte Facebook ou Google utilisé pour vous connecter. Nous traitons la demande sous 30 jours.",
        ],
      },
      {
        heading: "Ce qui est supprimé",
        paragraphs: [
          "Votre nom, votre adresse courriel, votre photo de profil, vos projets, vos créations (photos, vidéos, musiques), vos Passkeys et votre identité de connexion (courriel, Google ou Facebook) sont supprimés.",
          "Seules les écritures de paiement et de crédits nécessaires à la comptabilité sont conservées, rattachées à un numéro de compte anonyme, sans nom ni adresse courriel.",
        ],
      },
      {
        heading: "Connexion avec Facebook",
        paragraphs: [
          "Lors d’une connexion avec Facebook, nous recevons votre identifiant Facebook, votre nom et, si Facebook le fournit, votre adresse courriel. Supprimer votre compte Kam Focus supprime ces informations chez nous.",
          "Vous pouvez aussi retirer l’accès de Kam Focus dans Facebook : Paramètres et confidentialité → Paramètres → Applications et sites web → Kam Focus → Supprimer.",
        ],
      },
    ],
  },
  en: {
    title: "Deleting your data",
    updatedLabel: "Last updated",
    intro: "This page explains how to delete your Kam Focus account and the data linked to it, including if you sign in with Facebook.",
    sections: [
      {
        heading: "From the app",
        paragraphs: [
          "Sign in to Kam Focus, open the Profile tab, then tap “Delete my account”. Confirm by typing SUPPRIMER. Deletion is immediate.",
        ],
      },
      {
        heading: "By email",
        paragraphs: [
          "If you can no longer sign in, write to " + LEGAL_CONTACT_EMAIL + " from your account’s email address, or stating the Facebook or Google account you use to sign in. We handle the request within 30 days.",
        ],
      },
      {
        heading: "What is deleted",
        paragraphs: [
          "Your name, email address, profile picture, projects, creations (photos, videos, music), passkeys and sign-in identity (email, Google or Facebook) are deleted.",
          "Only the payment and credit records needed for accounting are kept, linked to an anonymous account number, without a name or email address.",
        ],
      },
      {
        heading: "Signing in with Facebook",
        paragraphs: [
          "When you sign in with Facebook, we receive your Facebook ID, your name and, if Facebook provides it, your email address. Deleting your Kam Focus account deletes this information on our side.",
          "You can also remove Kam Focus access in Facebook: Settings & privacy → Settings → Apps and websites → Kam Focus → Remove.",
        ],
      },
    ],
  },
  ar: {
    title: "حذف بياناتك",
    updatedLabel: "آخر تحديث",
    intro: "تشرح هذه الصفحة كيفية حذف حسابك في Kam Focus والبيانات المرتبطة به، بما في ذلك إذا كنت تسجّل الدخول عبر Facebook.",
    sections: [
      {
        heading: "من التطبيق",
        paragraphs: [
          "سجّل الدخول إلى Kam Focus، وافتح تبويب الملف الشخصي، ثم اضغط «حذف حسابي». أكّد بكتابة SUPPRIMER. يتم الحذف فورًا.",
        ],
      },
      {
        heading: "عبر البريد الإلكتروني",
        paragraphs: [
          "إذا لم يعد بإمكانك تسجيل الدخول، راسلنا على " + LEGAL_CONTACT_EMAIL + " من عنوان البريد الإلكتروني لحسابك، أو مع ذكر حساب Facebook أو Google الذي تستخدمه لتسجيل الدخول. نعالج الطلب خلال 30 يومًا.",
        ],
      },
      {
        heading: "ما الذي يُحذف",
        paragraphs: [
          "يُحذف اسمك وعنوان بريدك الإلكتروني وصورة ملفك الشخصي ومشاريعك وإبداعاتك (الصور والفيديوهات والموسيقى) ومفاتيح المرور (Passkeys) وهوية تسجيل الدخول (البريد الإلكتروني أو Google أو Facebook).",
          "لا نحتفظ إلا بسجلات الدفع والأرصدة اللازمة للمحاسبة، مرتبطة برقم حساب مجهول، دون اسم أو عنوان بريد إلكتروني.",
        ],
      },
      {
        heading: "تسجيل الدخول عبر Facebook",
        paragraphs: [
          "عند تسجيل الدخول عبر Facebook، نتلقى معرّف Facebook الخاص بك واسمك، وعنوان بريدك الإلكتروني إذا وفّره Facebook. حذف حسابك في Kam Focus يحذف هذه المعلومات لدينا.",
          "يمكنك أيضًا إزالة وصول Kam Focus من Facebook: الإعدادات والخصوصية ← الإعدادات ← التطبيقات ومواقع الويب ← Kam Focus ← إزالة.",
        ],
      },
    ],
  },
  bn: {
    title: "আপনার ডেটা মুছে ফেলা",
    updatedLabel: "সর্বশেষ হালনাগাদ",
    intro: "এই পাতায় ব্যাখ্যা করা হয়েছে কীভাবে আপনার Kam Focus অ্যাকাউন্ট এবং এর সঙ্গে যুক্ত ডেটা মুছবেন, Facebook দিয়ে সাইন ইন করলেও।",
    sections: [
      {
        heading: "অ্যাপ থেকে",
        paragraphs: [
          "Kam Focus-এ সাইন ইন করুন, প্রোফাইল ট্যাব খুলুন, তারপর «আমার অ্যাকাউন্ট মুছুন»-এ চাপুন। SUPPRIMER লিখে নিশ্চিত করুন। মুছে ফেলা সঙ্গে সঙ্গেই হয়।",
        ],
      },
      {
        heading: "ইমেইলের মাধ্যমে",
        paragraphs: [
          "আপনি আর সাইন ইন করতে না পারলে, আপনার অ্যাকাউন্টের ইমেইল ঠিকানা থেকে " + LEGAL_CONTACT_EMAIL + "-এ লিখুন, অথবা সাইন ইন করতে যে Facebook বা Google অ্যাকাউন্ট ব্যবহার করেন তা জানান। আমরা ৩০ দিনের মধ্যে অনুরোধটি সম্পন্ন করি।",
        ],
      },
      {
        heading: "কী মুছে যায়",
        paragraphs: [
          "আপনার নাম, ইমেইল ঠিকানা, প্রোফাইল ছবি, প্রকল্প, সৃষ্টি (ছবি, ভিডিও, সঙ্গীত), Passkey এবং সাইন-ইন পরিচয় (ইমেইল, Google বা Facebook) মুছে ফেলা হয়।",
          "শুধু হিসাবরক্ষণের জন্য প্রয়োজনীয় পেমেন্ট ও ক্রেডিটের রেকর্ড রাখা হয়, একটি বেনামি অ্যাকাউন্ট নম্বরের সঙ্গে যুক্ত, নাম বা ইমেইল ঠিকানা ছাড়াই।",
        ],
      },
      {
        heading: "Facebook দিয়ে সাইন ইন",
        paragraphs: [
          "Facebook দিয়ে সাইন ইন করলে আমরা আপনার Facebook আইডি, নাম এবং Facebook দিলে আপনার ইমেইল ঠিকানা পাই। আপনার Kam Focus অ্যাকাউন্ট মুছলে আমাদের কাছে থাকা এই তথ্য মুছে যায়।",
          "আপনি Facebook-এও Kam Focus-এর অ্যাক্সেস সরাতে পারেন: সেটিংস ও গোপনীয়তা → সেটিংস → অ্যাপ ও ওয়েবসাইট → Kam Focus → সরান।",
        ],
      },
    ],
  },
};
