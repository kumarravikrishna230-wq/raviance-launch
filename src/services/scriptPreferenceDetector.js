const { normalizeLanguageCode, LANGUAGE_PROFILES } = require('./languageProfiles');

const ROMANIZED_OVERRIDE_PHRASES = [
  'hinglish',
  'tanglish',
  'kanglish',
  'manglish',
  'roman urdu',
  'roman hindi',
  'english letters',
  'write in english',
  'transliterate',
  'romanized',
  'roman urdu',
  'roman hindi',
  'roman tamil',
  'roman telugu',
  'roman kannada',
  'roman malayalam',
  'roman bengali',
  'roman gujarati',
  'roman punjabi',
  'roman marathi'
];

const NATIVE_OVERRIDE_PHRASES = [
  'proper hindi',
  'hindi script',
  'native script',
  'देवनागरी',
  'தமிழ்',
  'తెలుగు',
  'ಕನ್ನಡ',
  'മലയാളം',
  'বাংলা',
  'ગુજરાતી',
  'ਪੰਜਾਬੀ',
  'मराठी',
  'write in hindi',
  'write in urdu',
  'write in tamil',
  'write in telugu',
  'write in kannada',
  'write in malayalam',
  'write in bengali',
  'write in gujarati',
  'write in punjabi',
  'write in marathi'
];

const LANGUAGE_ROMANIZED_SIGNATURES = {
  hi: ['bhai', 'ise', 'hindi', 'do', 'karo', 'jaldi', 'batao', 'ye', 'vo', 'hai', 'nahi'],
  ur: ['ye', 'urdu', 'karo', 'bhai', 'hai', 'nahi', 'kya', 'kaise', 'karo'],
  ta: ['enna', 'pannra', 'solunga', 'inga', 'anna', 'pannunga', 'enna pannra'],
  te: ['emi', 'chelani', 'cheppandi', 'akkada', 'mī', 'ravali', 'chudandi', 'cheyyandi'],
  kn: ['enna', 'pannodu', 'sari', 'illa', 'nīnu', 'hēḷi', 'heLiri', 'keḷri'],
  ml: ['entha', 'pannu', 'thanne', 'cheyyu', 'ningal', 'ennu', 'dayavu'],
  bn: ['bhai', 'kore', 'eto', 'bol', 'ami', 'tomar', 'tumi', 'kintu'],
  gu: ['bhai', 'kem', 'kaho', 'mane', 'tame', 'chalo', 'aapne', 'sach'],
  pa: ['ve', 'ki', 'karo', 'kiven', 'sanu', 'tusi', 'mainu'],
  mr: ['bhau', 'kela', 'ahe', 'kar', 'sang', 'kaay', 'kay', 'tujha']
};

function containsAny(text, phrases) {
  return phrases.some((phrase) => text.includes(phrase));
}

function detectExplicitScript(text) {
  if (containsAny(text, ROMANIZED_OVERRIDE_PHRASES)) {
    return 'romanized';
  }
  if (containsAny(text, NATIVE_OVERRIDE_PHRASES)) {
    return 'native';
  }
  return null;
}

function detectLanguage(text) {
  const profileMatch = Object.entries(LANGUAGE_PROFILES).find(([, profile]) => {
    return profile.aliases.some((alias) => text.includes(alias))
      || profile.romanizedAliases.some((alias) => text.includes(alias));
  });

  if (profileMatch) {
    return profileMatch[0];
  }

  return normalizeLanguageCode(text);
}

function containsIndicScript(text) {
  return /[\u0900-\u097F\u0A00-\u0A7F\u0A80-\u0AFF\u0980-\u09FF\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F]/.test(text);
}

function analyze({ query = '', history = [] }) {
  const normalized = (query || '').toString().trim().toLowerCase();
  const explicitScript = detectExplicitScript(normalized);
  const explicitLanguage = detectLanguage(normalized);

  const signals = {
    native: 0,
    romanized: 0
  };

  if (explicitScript) {
    return {
      explicitScript,
      language: explicitLanguage,
      signals
    };
  }

  if (containsIndicScript(normalized)) {
    signals.native += 2;
  }

  const languageKeys = Object.keys(LANGUAGE_ROMANIZED_SIGNATURES);
  for (const languageKey of languageKeys) {
    const signatureWords = LANGUAGE_ROMANIZED_SIGNATURES[languageKey];
    if (signatureWords.some((word) => normalized.includes(word))) {
      signals.romanized += 1;
    }
  }

  if (normalized.includes('translate to')) {
    signals.native += 1;
  }

  return {
    explicitScript,
    language: explicitLanguage,
    signals
  };
}

module.exports = {
  analyze
};
