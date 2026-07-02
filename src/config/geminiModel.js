const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

function getGeminiModel() {
  return process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
}

module.exports = {
  DEFAULT_GEMINI_MODEL,
  getGeminiModel,
};
