const axios = require('axios');
const { getGeminiModel } = require('../config/geminiModel');
const { extractGeminiText, resolveGeminiRequestPlan, buildGeminiToolConfig } = require('../services/geminiResponseHandling');

const GEMINI_MODEL = getGeminiModel();

function logGeminiError(label, err) {
  console.error('===== GEMINI ERROR =====');
  console.error(label);
  console.error({
    status: err?.response?.status || err?.statusCode || 'unknown',
    statusText: err?.response?.statusText,
    code: err?.code,
    message: err?.message || 'Unknown Gemini error',
    model: GEMINI_MODEL,
    responseData: err?.response?.data,
    stack: err?.stack,
  });
  console.error('========================');
}

async function answer({ query, sources, systemPrompt, isChat, onDelta, history, apiKey, finalPrompt, image = null, mimeType = 'image/jpeg', useGrounding }) {
  const GEMINI_API_KEY = apiKey || process.env.GEMINI_API_KEY;
  if (!GEMINI_API_KEY) throw new Error('GEMINI_API_KEY missing');

  let prompt;

  if (finalPrompt) {
    prompt = finalPrompt;
  } else {
    const context = (sources || []).map((s, i) => `[${i + 1}] ${s.title}: ${s.snippet}`).join('\n\n');

    const historyText = history && history.length > 0
      ? `Conversation History:\n${history.map(m => `User: ${m.q}\nAssistant: ${m.text}`).join('\n')}`
      : '';

    const promptParts = [];
    if (systemPrompt && systemPrompt.trim()) {
      promptParts.push(systemPrompt.trim());
    }
    if (context) {
      promptParts.push(`[SOURCES]\n${context}`);
    }
    if (historyText) {
      promptParts.push(historyText);
    }
    promptParts.push(`User question: ${query}`);

    prompt = promptParts.join('\n\n');
  }

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:streamGenerateContent?key=${GEMINI_API_KEY}&alt=sse`;

    const resolvedPlan = typeof useGrounding === 'boolean'
      ? { grounding: useGrounding, tools: false }
      : await resolveGeminiRequestPlan({ query, history, apiKey: GEMINI_API_KEY });
    const toolConfig = buildGeminiToolConfig({ useGrounding: resolvedPlan.grounding, useTools: resolvedPlan.tools });

    const parts = [{ text: prompt }];
    if (image) {
      parts.push({ inlineData: { data: image, mimeType } });
    }

    const response = await axios.post(url, {
      contents: [{ parts }],
      ...toolConfig
    }, {
      responseType: 'stream'
    });

    return new Promise((resolve, reject) => {
      let lineBuffer = '';

      response.data.on('data', (chunk) => {
        const lines = (lineBuffer + chunk.toString()).split('\n');
        lineBuffer = lines.pop(); // Keep partial line

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const dataStr = line.slice(6).trim();
            if (!dataStr || dataStr === '[DONE]') continue;
            try {
              const data = JSON.parse(dataStr);
              const text = extractGeminiText(data);
              if (text) onDelta(text);
            } catch (e) {
              // Ignore partial JSON
            }
          }
        }
      });

      response.data.on('end', () => resolve());
      response.data.on('error', (err) => reject(err));
    });
  } catch (err) {
    const errorMsg = err.response?.data?.error?.message || err.message;
    logGeminiError('GEMINI_STREAM_ERROR:', err);
    throw new Error(errorMsg);
  }
}

async function detectToolCall({ query, tools, systemPrompt, history, apiKey, useGrounding, useTools }) {
  const GEMINI_API_KEY = apiKey || process.env.GEMINI_API_KEY;
  if (!GEMINI_API_KEY) throw new Error('GEMINI_API_KEY missing');

  const historyParts = (history || []).flatMap(m => [
    { role: "user", parts: [{ text: m.q }] },
    { role: "model", parts: [{ text: m.text }] }
  ]);

  const contents = [
    ...historyParts,
    { role: "user", parts: [{ text: [systemPrompt?.trim(), `User question: ${query}`].filter(Boolean).join('\n\n') }] }
  ];

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`;
    const resolvedPlan = typeof useGrounding === 'boolean' && typeof useTools === 'boolean'
      ? { grounding: useGrounding, tools: useTools }
      : await resolveGeminiRequestPlan({ query, history, apiKey: GEMINI_API_KEY });
    const toolConfig = buildGeminiToolConfig({ useGrounding: resolvedPlan.grounding, useTools: resolvedPlan.tools, tools });
    const response = await axios.post(url, {
      contents,
      ...toolConfig
    });

    const candidate = response.data.candidates?.[0];
    const part = candidate?.content?.parts?.[0];

    if (part?.functionCall) {
      return {
        role: "assistant",
        tool_calls: [{
          id: `gen-${Math.random().toString(36).slice(2, 9)}`,
          type: 'function',
          function: {
            name: part.functionCall.name,
            arguments: JSON.stringify(part.functionCall.args || {})
          }
        }]
      };
    }

    return { content: part?.text || '' };
  } catch (err) {
    const errorMsg = err.response?.data?.error?.message || err.message;
    logGeminiError('GEMINI_TOOL_DETECT_ERROR:', err);
    throw new Error(errorMsg);
  }
}

async function completeWithToolResult({ originalMessages, toolCallMessage, toolCallId, toolResult, onDelta, apiKey, useGrounding }) {
  const GEMINI_API_KEY = apiKey || process.env.GEMINI_API_KEY;

  // Convert OpenAI-style originalMessages to Gemini contents
  const contents = originalMessages.map(m => {
    if (m.role === 'system') return { role: 'user', parts: [{ text: m.content }] };
    return {
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }]
    };
  });

  // Add the tool call and the result
  contents.push({
    role: 'model',
    parts: [{
      functionCall: {
        name: toolCallMessage.tool_calls[0].function.name,
        args: JSON.parse(toolCallMessage.tool_calls[0].function.arguments)
      }
    }]
  });

  contents.push({
    role: 'function', // Correct role for Gemini tool results
    parts: [{
      functionResponse: {
        name: toolCallMessage.tool_calls[0].function.name,
        response: { content: toolResult }
      }
    }]
  });

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:streamGenerateContent?key=${GEMINI_API_KEY}&alt=sse`;
    const resolvedPlan = typeof useGrounding === 'boolean'
      ? { grounding: useGrounding, tools: false }
      : await resolveGeminiRequestPlan({ query: originalMessages?.map((message) => message?.content || '').filter(Boolean).join('\n'), history: originalMessages, apiKey: GEMINI_API_KEY });
    const toolConfig = buildGeminiToolConfig({ useGrounding: resolvedPlan.grounding, useTools: resolvedPlan.tools });
    const response = await axios.post(url, {
      contents,
      ...toolConfig
    }, { responseType: 'stream' });

    return new Promise((resolve, reject) => {
      let lineBuffer = '';
      response.data.on('data', (chunk) => {
        const lines = (lineBuffer + chunk.toString()).split('\n');
        lineBuffer = lines.pop();
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const dataStr = line.slice(6).trim();
            if (!dataStr || dataStr === '[DONE]') continue;
            try {
              const data = JSON.parse(dataStr);
              const text = extractGeminiText(data);
              if (text) onDelta(text);
            } catch (e) { }
          }
        }
      });
      response.data.on('end', () => resolve());
      response.data.on('error', (err) => reject(err));
    });
  } catch (err) {
    logGeminiError('GEMINI_COMPLETE_WITH_TOOL_RESULT_ERROR:', err);
    throw new Error(err.response?.data?.error?.message || err.message);
  }
}

async function chat({ messages, tools, apiKey, useGrounding, useTools }) {
  const GEMINI_API_KEY = apiKey || process.env.GEMINI_API_KEY;
  if (!GEMINI_API_KEY) throw new Error('GEMINI_API_KEY missing');

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`;
    const resolvedPlan = typeof useGrounding === 'boolean' && typeof useTools === 'boolean'
      ? { grounding: useGrounding, tools: useTools }
      : await resolveGeminiRequestPlan({ query: messages?.map((message) => message?.parts?.map((part) => part?.text || '').filter(Boolean).join('\n') || '').filter(Boolean).join('\n'), history: messages, apiKey: GEMINI_API_KEY });
    const toolConfig = buildGeminiToolConfig({ useGrounding: resolvedPlan.grounding, useTools: resolvedPlan.tools, tools });
    const response = await axios.post(url, {
      contents: messages,
      ...toolConfig
    });

    return response.data;
  } catch (err) {
    const errorMsg = err.response?.data?.error?.message || err.message;
    logGeminiError('GEMINI_CHAT_ERROR:', err);
    throw new Error(errorMsg);
  }
}

module.exports = { answer, detectToolCall, completeWithToolResult, chat };
