const googleTranslate = require('@vitalets/google-translate-api');

class GoogleProvider {
  static async translate({ text, target }) {
    const result = await googleTranslate(text, {
      to: target,
      from: 'auto'
    });
    return result.text;
  }
}

class MyMemoryProvider {
  static async translate({ text, target }) {
    const result = await googleTranslate(text, {
      to: target,
      from: 'auto'
    });
    return result.text;
  }
}

async function translateText({ text, target }) {
  try {
    return await GoogleProvider.translate({ text, target });
  } catch (error) {
    console.warn('[TranslationProvider] GoogleProvider failed:', error.message);
    return await MyMemoryProvider.translate({ text, target });
  }
}

module.exports = {
  translateText
};
