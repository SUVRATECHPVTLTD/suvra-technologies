import type { AssistantLanguage } from '../../types/api';

const HINGLISH_HINTS = new Set([
  'kya',
  'kaise',
  'kitna',
  'kitne',
  'chahiye',
  'banwana',
  'banani',
  'bana',
  'batao',
  'bataiye',
  'paisa',
  'paise',
  'kharcha',
  'karna',
  'karwana',
  'aap',
  'hum',
  'mera',
  'meri',
  'hamara',
  'madad',
  'sampark',
  'baat',
  'namaste',
  'bhai',
  'ji',
  'hai',
  'hain',
  'milega',
  'sakte',
  'sakta',
  'kahan',
  'kaun',
  'kyun',
  'dukaan',
  'rupaye',
  'kaam',
  'samjhao',
]);

export function detectVisitorLanguage(
  input: string,
  preferredLanguage?: AssistantLanguage
): AssistantLanguage {
  if (/[\u0900-\u097F]/.test(input)) {
    return 'hi';
  }

  const tokens = input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const hinglishHits = tokens.filter((t) => HINGLISH_HINTS.has(t)).length;
  if (hinglishHits >= 1) {
    return 'hinglish';
  }

  return preferredLanguage ?? 'en';
}

export function getLocalizedGreetingPrefix(language: AssistantLanguage): string {
  switch (language) {
    case 'hi':
      return 'नमस्ते!';
    case 'hinglish':
      return 'Namaste!';
    case 'en':
    default:
      return 'Hello!';
  }
}

export function getLocalizedCustomPricingNote(language: AssistantLanguage): string {
  switch (language) {
    case 'hi':
      return 'सार्वजनिक मूल्य अभी कस्टम कोटेशन (Custom Pricing — INR ₹) के रूप में उपलब्ध हैं। सटीक कोटेशन के लिए /start-a-project पर अपनी आवश्यकता साझा करें।';
    case 'hinglish':
      return 'Public pricing abhi Custom Pricing (INR ₹) ke roop mein available hai. Apne project ke hisaab se exact quote ke liye /start-a-project par details share karein.';
    case 'en':
    default:
      return 'Pricing is provided as Custom Pricing / Request a Quote in Indian Rupees (INR / ₹) based on scope and requirements. Share your requirements on /start-a-project for a tailored estimate.';
  }
}

export function getLocalizedFallbackGuidance(
  language: AssistantLanguage,
  defaultEnFallback: string
): string {
  switch (language) {
    case 'hi':
      return 'मैं Suvra Technologies और हमारी सेवाओं, इंजीनियरिंग प्रक्रिया तथा संपर्क विकल्पों से जुड़ी सत्यापित जानकारी में आपकी सहायता कर सकता हूँ। अपने प्रोजेक्ट के लिए कृपया /start-a-project या WhatsApp (+91 7281921311) के माध्यम से टीम से संपर्क करें।';
    case 'hinglish':
      return 'Main Suvra Technologies ki verified services, engineering process aur contact details ke baare mein aapki madad kar sakta hoon. Project discussion ke liye kripya /start-a-project ya WhatsApp (+91 7281921311) par sampark karein.';
    case 'en':
    default:
      return defaultEnFallback;
  }
}

export function getLocalizedInjectionDeflection(language: AssistantLanguage): string {
  switch (language) {
    case 'hi':
      return 'मैं केवल Suvra Technologies की सत्यापित सेवाओं, कार्यप्रणाली, प्रकाशित जानकारी और संपर्क विकल्पों से जुड़े प्रश्नों का उत्तर दे सकता हूँ। यदि आप कोई प्रोजेक्ट शुरू करना चाहते हैं तो कृपया /start-a-project का उपयोग करें।';
    case 'hinglish':
      return 'Main sirf Suvra Technologies ki verified services, process aur official contact details se jude sawaalon ka jawab de sakta hoon. Project discussion ke liye kripya /start-a-project ya WhatsApp (+91 7281921311) use karein.';
    case 'en':
    default:
      return 'I can only help with verified information about Suvra Technologies, our engineering services, published pricing, and official contact channels. If you would like to discuss a project, please use Start a Project or reach out on WhatsApp (+91 7281921311).';
  }
}

export function getLocalizedSensitiveDataDeflection(language: AssistantLanguage): string {
  switch (language) {
    case 'hi':
      return 'कृपया इस चैट में पासवर्ड, OTP, API कुंजी, बैंक/कार्ड/UPI पिन, आधार या पैन जैसी संवेदनशील व्यक्तिगत या वित्तीय जानकारी साझा न करें। मैं इन्हें प्रोसेस या सेव नहीं कर सकता। सुरक्षित प्रोजेक्ट चर्चा के लिए कृपया /start-a-project या ofclsuvratech@gmail.com का उपयोग करें।';
    case 'hinglish':
      return 'Kripya is chat mein password, OTP, API key, card/bank/UPI PIN, Aadhaar ya PAN jaisi sensitive personal ya financial details share na karein. Surakshit project discussion ke liye kripya /start-a-project ya ofclsuvratech@gmail.com use karein.';
    case 'en':
    default:
      return 'For your privacy and security, please never share passwords, OTPs, API keys, payment card numbers, UPI/bank credentials, or identity numbers in this chat. We do not collect or process sensitive credentials here — please share project requirements through /start-a-project or ofclsuvratech@gmail.com.';
  }
}
