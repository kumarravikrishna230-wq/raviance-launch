const axios = require('axios');

async function answer({ query, sources, systemPrompt, isChat, onDelta, history, apiKey, finalPrompt }) {
  const XAI_API_KEY = apiKey || process.env.XAI_API_KEY;
  if (!XAI_API_KEY) throw new Error("XAI_API_KEY missing");

  let prompt;

  if (finalPrompt) {
    // Use the pre-assembled 5-section prompt from responseBuilder (preferred path)
    prompt = finalPrompt;
  } else {
    // Legacy fallback: construct prompt locally
    const currentDate = new Date().toLocaleDateString();
    const context = (sources || []).map((s, i) => `[${i + 1}] ${s.title}: ${s.snippet}`).join('\n\n');
    
    const historyText = history && history.length > 0 
      ? `\nConversation History:\n${history.map(m => `User: ${m.q}\nAssistant: ${m.text}`).join('\n')}\n`
      : '';

    prompt = `System: You are Raviance, a research assistant. TODAY IS ${currentDate}.

Writing rules:
- Output clean Markdown with proper paragraph spacing.
- Use headings and bullet lists only when helpful.
- Use **bold** sparingly for truly important terms.
- Do not add filler, emojis, or forced stylistic quirks.
${!isChat ? '- If sources are provided, synthesize from them and add inline citations like [1], [2] only where relevant.' : '- If this is chat mode, answer directly and concisely.'}

${historyText}
${systemPrompt || ''}

Sources:
${context}

User question: ${query}`;
  }

  try {
    const response = await axios.post('https://api.x.ai/v1/chat/completions', {
      model: "grok-4.1",
      messages: [{ role: "user", content: prompt }],
      stream: true,
      temperature: 0.7
    }, {
      headers: {
        'Authorization': `Bearer ${XAI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      responseType: 'stream'
    });

    return new Promise((resolve, reject) => {
      let lineBuffer = '';
      response.data.on('data', (chunk) => {
        const lines = (lineBuffer + chunk.toString()).split('\n');
        lineBuffer = lines.pop();

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const dataStr = line.slice(6);
            if (dataStr === '[DONE]') continue;
            try {
              const data = JSON.parse(dataStr);
              const delta = data.choices[0]?.delta?.content;
              if (delta) onDelta(delta);
            } catch (e) {}
          }
        }
      });
      response.data.on('end', () => resolve());
      response.data.on('error', (err) => reject(err));
    });
  } catch (err) {
    throw new Error(err.response?.data?.error?.message || err.message);
  }
}

module.exports = { answer };
