const { normalizeLanguageCode } = require('./languageProfiles');

const DEFAULT_PREFERENCE = {
  language: 'hi',
  script: 'native',
  nativeConfidence: 0.6,
  romanizedConfidence: 0.4,
  confidence: 0.6,
  lastUpdated: new Date().toISOString(),
  locked: false,
  lockInteractionsLeft: 0
};

const sessionStore = new Map();

function createPreference(language = 'hi') {
  const normalizedLanguage = typeof normalizeLanguageCode === 'function'
    ? normalizeLanguageCode(language)
    : null;

  return {
    ...DEFAULT_PREFERENCE,
    language: normalizedLanguage || DEFAULT_PREFERENCE.language,
    lastUpdated: new Date().toISOString()
  };
}

function getSessionPreference(sessionId = 'guest') {
  if (!sessionStore.has(sessionId)) {
    sessionStore.set(sessionId, createPreference());
  }
  return sessionStore.get(sessionId);
}

function lockPreference(sessionId = 'guest', script) {
  const preference = getSessionPreference(sessionId);
  preference.script = script;
  preference.nativeConfidence = script === 'native' ? 1 : 0;
  preference.romanizedConfidence = script === 'romanized' ? 1 : 0;
  preference.confidence = 1;
  preference.locked = true;
  preference.lockInteractionsLeft = 10;
  preference.lastUpdated = new Date().toISOString();
  return preference;
}

function updatePreference(sessionId = 'guest', { language, explicitScript, signals = {} } = {}) {
  const preference = getSessionPreference(sessionId);

  if (language) {
    const normalized = typeof normalizeLanguageCode === 'function'
      ? normalizeLanguageCode(language)
      : null;
    if (normalized) {
      preference.language = normalized;
    }
  }

  if (explicitScript) {
    return lockPreference(sessionId, explicitScript);
  }

  if (preference.locked && preference.lockInteractionsLeft > 0) {
    preference.lockInteractionsLeft -= 1;
    if (preference.lockInteractionsLeft <= 0) {
      preference.locked = false;
      preference.lockInteractionsLeft = 0;
    }
    preference.lastUpdated = new Date().toISOString();
    return preference;
  }

  preference.nativeConfidence = Math.max(0, preference.nativeConfidence + (signals.native || 0));
  preference.romanizedConfidence = Math.max(0, preference.romanizedConfidence + (signals.romanized || 0));

  const total = preference.nativeConfidence + preference.romanizedConfidence;
  if (total > 0) {
    preference.nativeConfidence = preference.nativeConfidence / total;
    preference.romanizedConfidence = preference.romanizedConfidence / total;
  }

  preference.script = preference.romanizedConfidence > preference.nativeConfidence ? 'romanized' : 'native';
  preference.confidence = Math.max(preference.nativeConfidence, preference.romanizedConfidence);
  preference.lastUpdated = new Date().toISOString();

  return preference;
}

function getPreference(sessionId = 'guest') {
  return getSessionPreference(sessionId);
}

module.exports = {
  getPreference,
  updatePreference,
  lockPreference
};
