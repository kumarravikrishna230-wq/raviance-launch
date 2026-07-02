const axios = require('axios');
const { getGroqFastModel } = require('../config/groqModel');

async function generate(query) {
  const keyManager = require('./keyManager');
  const apiKey = keyManager.getNextKey('groq') || process.env.GROQ_API_KEY;
  const cleanTopic = query.replace(/^(what is|how to|who is|where is|future of|latest news on)\s+/i, '').substring(0, 30);
  
  if (!apiKey) return [`More about ${cleanTopic}`, `Related facts and data`, `Latest news on ${cleanTopic}`];

  try {
    const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
      model: getGroqFastModel(),
      messages: [
        { 
          role: "system", 
          content: "You are a search engine question generator. Generate exactly 4 natural, relevant questions people search for about the given topic. Rules:\n1. Output ONLY questions, one per line\n2. NO numbering (no 1., 2., 3., 4.)\n3. NO prefixes like 'Q:', 'Question:', or 'How about'\n4. Each question should be 5-15 words\n5. Questions should be different from each other\n6. NO empty lines or special characters" 
        },
        { role: "user", content: `Generate questions about: ${query}` }
      ],
      temperature: 0.7,
      max_tokens: 150
    }, {
      headers: { 'Authorization': `Bearer ${apiKey.trim()}` },
      timeout: 3000
    });

    const text = response.data.choices[0]?.message?.content?.trim();
    if (text) {
      // Parse and clean questions more strictly
      const questions = text
        .split('\n')
        .map(q => {
          // Remove numbering and prefixes
          q = q.replace(/^[\d]+[\.\):\-\s]+/, '').trim(); // Remove 1., 1), 1:, 1- etc
          q = q.replace(/^(Q|Question|How about|What about)[\s:]*-?\s*/i, '').trim();
          q = q.replace(/^[\*\-\•]\s*/, '').trim(); // Remove bullet points
          return q;
        })
        .filter(q => {
          // Validate: must be 6-100 chars, look like a real question, not garbage
          if (q.length < 6 || q.length > 100) return false;
          // Should have question mark, or end with common words
          if (!q.includes('?') && !/(when|where|what|how|why|which|who|does|did|can|will|should)\b/i.test(q)) return false;
          // Reject if too many numbers or special chars
          if ((q.match(/\d/g) || []).length > 3) return false;
          if ((q.match(/[^a-zA-Z0-9\s\?\'\-]/g) || []).length > 2) return false;
          return true;
        })
        .slice(0, 4);

      // Return questions if we got enough, otherwise use defaults
      if (questions.length >= 2) {
        return questions;
      }
    }
    
    return [`Explore similar topics`, `In-depth research on this topic`, `Related research and facts`];
  } catch (err) {
    console.error('[relatedGenerator] Error:', err.message);
    // Fallback questions
    const cleanTopic = query.replace(/^(what is|how to|who is|where is|future of|latest news on)\s+/i, '').substring(0, 30);
    return [
      `More about ${cleanTopic}`,
      `Related research and facts`,
      `Latest updates and news`
    ];
  }
}

module.exports = { generate };
