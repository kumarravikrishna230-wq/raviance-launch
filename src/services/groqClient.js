const axios = require('axios');
const keyManager = require('./keyManager');
const { getGroqModel, getGroqFastModel } = require('../config/groqModel');

function getGroqKey() {
  return keyManager.getNextKey('groq') || process.env.GROQ_API_KEY || null;
}

async function groqChat({
  systemPrompt = '',
  userPrompt = '',
  model,
  temperature = 0,
  maxTokens = 256,
  jsonMode = false,
  timeout = 8000,
} = {}) {
  const apiKey = getGroqKey();
  if (!apiKey) return null;

  const resolvedModel = model || getGroqFastModel();
  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  messages.push({ role: 'user', content: userPrompt });

  try {
    const body = {
      model: resolvedModel,
      messages,
      temperature,
      max_tokens: maxTokens,
    };
    if (jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const response = await axios.post(
      'https://api.groq.com/openai/v1/chat/completions',
      body,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        timeout,
      }
    );

    return response.data?.choices?.[0]?.message?.content?.trim() || null;
  } catch (err) {
    console.warn('[GroqClient]', err.response?.status || 'error', err.response?.data?.error?.message || err.message);
    return null;
  }
}

async function groqCompleteText({
  prompt,
  model,
  temperature = 0,
  maxTokens = 256,
  timeout = 8000,
} = {}) {
  return groqChat({
    userPrompt: prompt,
    model,
    temperature,
    maxTokens,
    timeout,
  });
}

async function groqCompleteJson({
  systemPrompt,
  userPrompt,
  model,
  temperature = 0,
  maxTokens = 300,
  timeout = 8000,
} = {}) {
  const text = await groqChat({
    systemPrompt,
    userPrompt,
    model,
    temperature,
    maxTokens,
    timeout,
    jsonMode: true,
  });
  if (!text) return null;

  try {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    return JSON.parse(jsonMatch ? jsonMatch[0] : text);
  } catch {
    return null;
  }
}

module.exports = {
  getGroqKey,
  groqChat,
  groqCompleteText,
  groqCompleteJson,
  getGroqModel,
  getGroqFastModel,
};
