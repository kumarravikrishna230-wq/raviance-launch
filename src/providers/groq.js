const axios = require('axios');
const { getGroqModel } = require('../config/groqModel');

function buildGroqPrompt({ query, sources, systemPrompt, isChat, history, finalPrompt }) {
  const currentDate = new Date().toLocaleDateString();
  const context = (sources || [])
    .map((s, i) => `[${i + 1}] ${(s?.title || 'Untitled source')}: ${(s?.snippet || s?.text || '')}`)
    .join('\n\n');

  const historyText = history && history.length > 0
    ? `\nConversation History:\n${history.map((m) => `User: ${m.q}\nAssistant: ${m.text}`).join('\n')}\n`
    : '';

  const baseInstruction = `You are Raviance, a friendly AI research assistant. Answer like chatting with a knowledgeable friend 💬, understand the situation of the user and perform you search , dont directly response when the user asks something outside the box like notes , chapters , books , lesson plan , or CBP , Note these are only example don't only consider these !

TONE: Conversational, warm, genuinely helpful. Use 5-8 emojis per response. Be encouraging and make explanations easy to understand.Note : Avoid using emojis where not needed or required and also use only some emojis instead of many emojis in one response

EMOJIS: 📌 highlights • ✅ confirmations • 💡 tips • ⚠️ cautions • 🎯 targets • 📊 data • 👍 positives

FORMAT: 
- Use markdown tables ONLY for comparing data/specs
- Bullet points ONLY for features, steps, or lists
- Mention sources naturally ([1], [2])
- Keep it punchy and scannable

RULES: Stay helpful, honest, and legal 🤝 No robotic responses - be real and show personality!`;

  if (finalPrompt) {
    return `${baseInstruction}\n\nTODAY IS ${currentDate}\n\n${finalPrompt}`;
  }

  const modeInstruction = isChat
    ? 'Keep replies conversational and directly helpful - like texting a smart friend! 📱'
    : 'Synthesize sources naturally into a helpful, engaging answer. 🎯';

  return `${baseInstruction}\n\nTODAY IS ${currentDate}\n\n${modeInstruction}\n\n${historyText}${systemPrompt || ''}\n\nSources:\n${context}\n\nUser question: ${query}`;
}

async function answer({ query, sources, systemPrompt, isChat, onDelta, history, apiKey, finalPrompt }) {
  const GROQ_API_KEY = apiKey || process.env.GROQ_API_KEY;
  if (!GROQ_API_KEY) throw new Error('GROQ_API_KEY missing');

  console.log('=== USING GROQ ===');
  // Diagnostic: log model, prompt size, and whether an image was provided
  try {
    const model = getGroqModel();
    const prompt = buildGroqPrompt({ query, sources, systemPrompt, isChat, history, finalPrompt });
    const handleDelta = typeof onDelta === 'function' ? onDelta : () => {};
    console.log(`[GROQ] model=${model} prompt_len=${(finalPrompt||query||'').length} sources=${(sources||[]).length}`);
    
    const isToolModel = /gpt-oss|openai/.test(model.toLowerCase());
    const requestBody = {
      model,
      messages: [
        { role: 'system', content: 'You are Raviance, a supportive and knowledgeable assistant.' },
        { role: 'user', content: prompt }
      ],
      stream: true,
      temperature: 0.6,
      max_tokens: 900  // Streaming response limit: ~900 tokens (600-900 words)
    };

    if (isToolModel) {
      requestBody.max_completion_tokens = 900;
      delete requestBody.max_tokens;
    }
    
    console.log('[GROQ] Request:', JSON.stringify({
      model: requestBody.model,
      messages: requestBody.messages.length,
      stream: requestBody.stream,
      temperature: requestBody.temperature,
      max_tokens: requestBody.max_tokens
    }));
    
    const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', requestBody, {
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        'Content-Type': 'application/json'
      },
      timeout: 120000,
      responseType: 'stream'
    });

    // Handle streaming response
    return new Promise((resolve, reject) => {
      let buffer = '';
      
      response.data.on('data', (chunk) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || ''; // Keep incomplete line in buffer
        
        for (const line of lines) {
          if (!line.trim() || line.trim() === ':ping') continue;
          if (!line.startsWith('data: ')) continue;
          
          try {
            const jsonStr = line.slice(6); // Remove "data: " prefix
            if (jsonStr === '[DONE]') continue;
            
            const data = JSON.parse(jsonStr);
            const delta = data.choices?.[0]?.delta?.content;
            if (delta) {
              handleDelta(delta);
            }
          } catch (e) {
            // Skip parse errors on individual lines
          }
        }
      });
      
      response.data.on('end', () => {
        if (buffer.trim() && buffer.startsWith('data: ')) {
          try {
            const jsonStr = buffer.slice(6);
            if (jsonStr !== '[DONE]') {
              const data = JSON.parse(jsonStr);
              const delta = data.choices?.[0]?.delta?.content;
              if (delta) {
                handleDelta(delta);
              }
            }
          } catch (e) {
            // Skip final parse errors
          }
        }
        resolve();
      });
      
      response.data.on('error', reject);
    });
  } catch (err) {
    console.log('========== GROQ ERROR ==========');
    console.log('Status:', err.response?.status);
    console.log('Status Text:', err.response?.statusText);
    
    // Try to read the error response body
    if (err.response?.data) {
      try {
        if (typeof err.response.data === 'string') {
          console.log('Error Body:', err.response.data);
        } else {
          console.log('Error Body:', JSON.stringify(err.response.data, null, 2));
        }
      } catch (e) {
        console.log('Unable to parse error response:', e.message);
      }
    }
    
    console.log('Error Message:', err.message);
    console.log('===============================');
    throw err;
  }
}

module.exports = { answer };
