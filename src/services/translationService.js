const translationProvider = require('./translationProvider');
const scriptPreferenceDetector = require('./scriptPreferenceDetector');
const preferenceManager = require('./translationPreferenceManager');
const { normalizeLanguageCode, findLanguageByName } = require('./languageProfiles');
const transliterationService = require('./transliterationService');

async function translate({ text, targetLanguage, sessionId = 'guest', userQuery = '', conversationHistory = [] }) {
  if (!text || typeof text !== 'string') {
    throw new Error('Text to translate is required');
  }

  const normalizedTarget = targetLanguage ? normalizeLanguageCode(targetLanguage) : null;
  const detector = scriptPreferenceDetector.analyze({ query: userQuery || '', history: conversationHistory });

  let language = normalizedTarget || detector.language || findLanguageByName(userQuery) || 'hi';
  if (!language) {
    language = 'hi';
  }

  const preference = preferenceManager.updatePreference(sessionId, {
    language,
    explicitScript: detector.explicitScript,
    signals: detector.signals
  });

  const translatedText = await translationProvider.translateText({
    text,
    target: language
  });

  let output = translatedText;
  if (preference.script === 'romanized') {
    output = transliterationService.transliterateText(translatedText);
  }

  return {
    output,
    language,
    script: preference.script,
    preference
  };
}

module.exports = {
  translate
};
