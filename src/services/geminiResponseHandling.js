const { groqCompleteJson } = require('./groqClient');

function normalizeText(value = '') {
  return (value || '').toString().trim().toLowerCase();
}

function collectRequestTexts(query = '', history = []) {
  const texts = [];

  if (query) {
    texts.push(normalizeText(query));
  }

  if (Array.isArray(history)) {
    history.forEach((entry) => {
      const parts = [entry?.q, entry?.text, entry?.content, entry?.message].filter(Boolean);
      parts.forEach((part) => texts.push(normalizeText(part)));
    });
  }

  return texts.filter(Boolean);
}

function shouldSkipGeminiRouter(query = '', history = []) {
  const texts = collectRequestTexts(query, history);
  if (texts.length === 0) return true;

  const simplePatterns = [
    /(^|\s)(hi|hello|hey|yo|thanks|thank you|thankyou|bye|goodbye|good morning|good afternoon|good evening|good night|ok|okay|sure|fine|np|no problem|sounds good)(\s|$)/i,
    /^([\W_\d\s]+)$/i,
  ];

  const obviousTranslationPatterns = [
    /\btranslate\b/i,
    /\btranslation\b/i,
    /\btranslating\b/i,
  ];

  const jokePatterns = [
    /\btell me a joke\b/i,
    /\bmake me laugh\b/i,
    /\bjoke\b/i,
  ];

  return texts.some((text) => {
    if (obviousTranslationPatterns.some((pattern) => pattern.test(text))) return true;
    if (jokePatterns.some((pattern) => pattern.test(text))) return true;
    return simplePatterns.some((pattern) => pattern.test(text));
  });
}

function truncateRouterText(value = '', maxChars = 1500) {
  const text = (value || '').toString();
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 3).trimEnd()}...`;
}

function buildGeminiRouterPrompt(query = '', history = [], maxChars = 1500) {
  const historyText = Array.isArray(history) && history.length > 0
    ? truncateRouterText(history.slice(-4).map((entry) => `User: ${entry?.q || ''}\nAssistant: ${entry?.text || ''}`).join('\n\n'), maxChars)
    : '';

  const promptParts = [
    "You are Raviance's routing engine.",
    "You never answer user questions.",
    "Your only job is to decide whether the next request requires Google Search grounding, tool calling, or neither.",
    "Grounding should ONLY be true if answering correctly requires current, changing, or live information.",
    "Tool calling should ONLY be true if Raviance must interact with an external capability such as calendar, files, notes, apps, browser, music, reminders, or similar tools.",
    "If neither is required, return false for both.",
    "Return ONLY valid JSON.",
    "{\"grounding\": false, \"tools\": false}",
    historyText ? `History:\n${historyText}` : '',
    `User:\n${query}`,
  ].filter(Boolean);

  return promptParts.join('\n\n');
}

function parseGeminiRouterDecision(rawText = '') {
  if (!rawText) {
    return { routerFailed: false, grounding: false, tools: false };
  }

  const cleanedText = rawText.trim();
  const jsonMatch = cleanedText.match(/\{[\s\S]*\}/);
  const payload = jsonMatch ? jsonMatch[0] : cleanedText;

  try {
    const parsed = JSON.parse(payload);
    return {
      grounding: Boolean(parsed.grounding),
      tools: Boolean(parsed.tools),
      routerFailed: false,
    };
  } catch (error) {
    return { routerFailed: true, grounding: false, tools: false };
  }
}

async function resolveGeminiRequestPlan({ query = '', history = [] } = {}) {
  // Groq-first pipeline: always use Serper/web search + Groq synthesis.
  // Do not route through Gemini grounding (removed from primary path).
  if (shouldSkipGeminiRouter(query, history)) {
    return { routerFailed: false, grounding: false, tools: false };
  }

  const historyText = Array.isArray(history) && history.length > 0
    ? history.slice(-2).map((entry) => `User: ${entry?.q || ''}\nAssistant: ${entry?.text || ''}`).join('\n\n')
    : '';

  const parsed = await groqCompleteJson({
    systemPrompt: `You are a routing engine. Never answer the user. Return ONLY JSON: {"grounding": false, "tools": false}. Set grounding true ONLY if live/current web facts are required. Set tools true ONLY if external app/tool actions are required.`,
    userPrompt: `${historyText ? `History:\n${historyText}\n\n` : ''}User query: ${query}`,
    maxTokens: 40,
    timeout: 3000,
  });

  if (!parsed) {
    return { routerFailed: false, grounding: false, tools: false };
  }

  return {
    routerFailed: false,
    grounding: Boolean(parsed.grounding),
    tools: Boolean(parsed.tools),
  };
}

function buildGeminiToolConfig({ useGrounding = false, useTools = false, tools = [] } = {}) {
  if (!useGrounding && !useTools) return {};

  const resolvedTools = [];
  if (useGrounding) {
    resolvedTools.push({ googleSearch: {} });
  }

  if (useTools && Array.isArray(tools)) {
    resolvedTools.push(...tools);
  }

  return resolvedTools.length > 0 ? { tools: resolvedTools } : {};
}

function extractGeminiText(payload) {
  if (!payload) return '';

  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  const parts = candidates.flatMap((candidate) => Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []);
  const texts = parts.map((part) => part?.text).filter(Boolean);

  return texts.join('\n').trim();
}

function getGeminiFallbackMessage() {
  return "I'm having trouble completing that request right now. Please try again in a moment.";
}

function getStreamFallbackMessage() {
  return getGeminiFallbackMessage();
}

module.exports = {
  shouldSkipGeminiRouter,
  buildGeminiRouterPrompt,
  parseGeminiRouterDecision,
  resolveGeminiRequestPlan,
  buildGeminiToolConfig,
  extractGeminiText,
  getGeminiFallbackMessage,
  getStreamFallbackMessage,
};
