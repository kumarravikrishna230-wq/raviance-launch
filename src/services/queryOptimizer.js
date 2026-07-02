const axios = require('axios');

async function optimize(userQuery) {
  const keyManager = require('./keyManager');
  const apiKey = keyManager.getNextKey('groq') || process.env.GROQ_API_KEY;
  if (!apiKey) return userQuery;

  const currentYear = new Date().getFullYear();
  const currentDate = new Date().toLocaleDateString();

  try {
    const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
      model: "llama3-70b-8192",
      messages: [
        { 
          role: "system", 
          content: `You are a Search Query Optimizer. Today is ${currentDate}.
          Your goal is to refine the user query for a 2026 web search.
          - If the query is already specific (e.g., "niches in Ballari"), DO NOT change it significantly.
          - Just ensure it will return 2026 data.
          - Output ONLY the final search string. NO explanations.` 
        },
        { role: "user", content: userQuery }
      ],
      temperature: 0,
      max_tokens: 30
    }, {
      headers: { 'Authorization': `Bearer ${apiKey.trim()}` },
      timeout: 2000
    });

    let optimized = response.data.choices[0]?.message?.content?.trim();
    if (optimized) {
      optimized = optimized.replace(/^["']|["']$/g, '');
      return optimized;
    }
    return userQuery;
  } catch (err) {
    return `${userQuery} ${currentYear}`;
  }
}

async function classifyIntent(userQuery) {
  const q = userQuery.toLowerCase().trim();
  
  // Hardcoded CHAT triggers (Fast path)
  const chatTriggers = [
    'who made you', 'who created you', 'who is your creator',
    'play a game', 'lets play', 'number guessing game',
    'hello', 'hi', 'hey', 'how are you', 'tell me a joke',
    'what can you do', 'help me'
  ];
  
  if (chatTriggers.some(trigger => q.includes(trigger))) {
    return false; // Strictly CHAT
  }

  const keyManager = require('./keyManager');
  const apiKey = keyManager.getNextKey('groq') || process.env.GROQ_API_KEY;
  if (!apiKey) return true;

  try {
    const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
      model: "llama3-8b-8192",
      messages: [
        { 
          role: "system", 
          content: `Analyze the query. 
          If it's a greeting, a question about YOUR identity, a request to play a game, or just casual talk, return "CHAT".
          If it's asking for real-world information, facts, current events, or data synthesis, return "SEARCH".
          Output EXACTLY "SEARCH" or "CHAT".`
        },
        { role: "user", content: userQuery }
      ],
      temperature: 0,
      max_tokens: 10
    }, {
      headers: { 'Authorization': `Bearer ${apiKey.trim()}` },
      timeout: 1500
    });

    const intent = response.data.choices[0]?.message?.content?.trim().toUpperCase();
    return !intent.includes("CHAT"); // If it contains "CHAT", return false (skip search)
  } catch (err) {
    return true; // Fallback to search
  }
}

module.exports = { optimize, classifyIntent };
