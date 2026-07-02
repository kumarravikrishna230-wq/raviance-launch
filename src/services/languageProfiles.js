const LANGUAGE_PROFILES = {
  en: {
    aliases: ['english', 'en', 'eng', 'us', 'usa', 'united states', 'american'],
    romanizedAliases: []
  },
  hi: {
    aliases: ['hindi', 'hin', 'hi', 'devanagari'],
    romanizedAliases: ['roman hindi', 'hinglish', 'romanized hindi']
  },
  ur: {
    aliases: ['urdu', 'ur'],
    romanizedAliases: ['roman urdu']
  },
  ta: {
    aliases: ['tamil', 'ta', 'tam'],
    romanizedAliases: []
  },
  te: {
    aliases: ['telugu', 'te', 'tel'],
    romanizedAliases: []
  },
  kn: {
    aliases: ['kannada', 'kn', 'kan'],
    romanizedAliases: []
  },
  ml: {
    aliases: ['malayalam', 'ml', 'mal'],
    romanizedAliases: []
  },
  bn: {
    aliases: ['bengali', 'bn', 'ben'],
    romanizedAliases: []
  },
  gu: {
    aliases: ['gujarati', 'gu', 'guj'],
    romanizedAliases: []
  },
  pa: {
    aliases: ['punjabi', 'pa', 'pan'],
    romanizedAliases: []
  },
  mr: {
    aliases: ['marathi', 'mr', 'mar'],
    romanizedAliases: []
  },
  es: {
    aliases: ['spanish', 'es', 'espanol'],
    romanizedAliases: []
  },
  fr: {
    aliases: ['french', 'fr', 'français'],
    romanizedAliases: []
  },
  de: {
    aliases: ['german', 'de', 'deutsch'],
    romanizedAliases: []
  },
  pt: {
    aliases: ['portuguese', 'pt', 'português'],
    romanizedAliases: []
  },
  it: {
    aliases: ['italian', 'it', 'italiano'],
    romanizedAliases: []
  },
  ja: {
    aliases: ['japanese', 'ja', 'nihongo'],
    romanizedAliases: []
  },
  ko: {
    aliases: ['korean', 'ko', 'hangugeo'],
    romanizedAliases: []
  },
  zh: {
    aliases: ['chinese', 'zh', 'mandarin', '中文'],
    romanizedAliases: []
  },
  ar: {
    aliases: ['arabic', 'ar', 'العربية'],
    romanizedAliases: []
  },
  ru: {
    aliases: ['russian', 'ru', 'русский'],
    romanizedAliases: []
  },
  tr: {
    aliases: ['turkish', 'tr', 'türkçe'],
    romanizedAliases: []
  }
};

const LANGUAGE_ALIASES = new Map();

for (const [code, profile] of Object.entries(LANGUAGE_PROFILES)) {
  for (const alias of profile.aliases) {
    LANGUAGE_ALIASES.set(alias.toLowerCase(), code);
  }
  for (const alias of profile.romanizedAliases) {
    LANGUAGE_ALIASES.set(alias.toLowerCase(), code);
  }
}

function normalizeLanguageCode(input) {
  if (typeof input !== 'string') {
    return null;
  }

  const trimmed = input.toString().trim();
  if (!trimmed) {
    return null;
  }

  const lower = trimmed.toLowerCase();
  if (LANGUAGE_ALIASES.has(lower)) {
    return LANGUAGE_ALIASES.get(lower);
  }

  const compact = lower.replace(/[_\s-]+/g, '');
  if (LANGUAGE_ALIASES.has(compact)) {
    return LANGUAGE_ALIASES.get(compact);
  }

  const baseCode = compact.slice(0, 2);
  if (LANGUAGE_PROFILES[baseCode]) {
    return baseCode;
  }

  return null;
}

function findLanguageByName(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return null;
  }

  const normalized = text.toLowerCase().trim();
  const profileMatch = Object.entries(LANGUAGE_PROFILES).find(([, profile]) => {
    return profile.aliases.some((alias) => normalized.includes(alias.toLowerCase()))
      || profile.romanizedAliases.some((alias) => normalized.includes(alias.toLowerCase()));
  });

  return profileMatch ? profileMatch[0] : null;
}

module.exports = {
  LANGUAGE_PROFILES,
  normalizeLanguageCode,
  findLanguageByName
};
