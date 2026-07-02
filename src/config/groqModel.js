const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';
const DEFAULT_GROQ_FAST_MODEL = 'llama-3.1-8b-instant';
const SUPPORTED_GROQ_MODELS = new Set([
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'gpt-oss-120b'
]);
const UNSUPPORTED_GROQ_MODELS = new Set(['mixtral-8x7b-32768']);

function getGroqModel() {
  const configuredModel = process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL;
  if (UNSUPPORTED_GROQ_MODELS.has(configuredModel)) {
    return DEFAULT_GROQ_MODEL;
  }

  if (SUPPORTED_GROQ_MODELS.has(configuredModel.toLowerCase())) {
    return configuredModel;
  }

  return DEFAULT_GROQ_MODEL;
}

function getGroqFastModel() {
  return process.env.GROQ_FAST_MODEL || DEFAULT_GROQ_FAST_MODEL;
}

module.exports = {
  DEFAULT_GROQ_MODEL,
  DEFAULT_GROQ_FAST_MODEL,
  getGroqModel,
  getGroqFastModel,
};
