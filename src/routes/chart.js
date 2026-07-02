const express = require('express')
const axios = require('axios')
const router = express.Router()

function detectIntent(query) {
  const text = (query || '').toLowerCase()
  if (text.includes('why')) return 'explain'
  if (text.includes('entry') || text.includes('buy') || text.includes('long')) return 'entry'
  if (text.includes('compare')) return 'compare'
  return 'general'
}

function extractKeyData(data) {
  const prices = Array.isArray(data.prices) ? data.prices : []
  const timestamps = Array.isArray(data.timestamps) ? data.timestamps : []
  const indicators = data.indicators || {}
  const events = Array.isArray(data.events) ? data.events : []

  return {
    currentPrice: prices.length ? prices[prices.length - 1] : null,
    previousPrice: prices.length > 1 ? prices[prices.length - 2] : null,
    change: prices.length > 1 ? prices[prices.length - 1] - prices[prices.length - 2] : null,
    latestRSI: Array.isArray(indicators.rsi) ? indicators.rsi.slice(-1)[0] : null,
    latestMACD: Array.isArray(indicators.macd) ? indicators.macd.slice(-1)[0] : null,
    latestVolume: Array.isArray(indicators.volume) ? indicators.volume.slice(-1)[0] : null,
    prices,
    timestamps,
    indicators,
    events
  }
}

function buildPrompt(intent, query, d, symbol) {
  const base = 'You are a professional trading analyst.'
  const assetLabel = symbol ? `Asset: ${symbol}` : 'Asset: unknown'
  const summary = `Data summary:\n- Current price: ${d.currentPrice}\n- Previous price: ${d.previousPrice}\n- Change: ${d.change}\n- RSI: ${d.latestRSI}\n- MACD: ${d.latestMACD}\n- Volume: ${d.latestVolume}`
  const details = `\n\nChart data:\n${JSON.stringify({
    prices: d.prices,
    timestamps: d.timestamps,
    indicators: d.indicators,
    events: d.events
  }, null, 2)}`

  if (intent === 'explain') {
    return `${base}\n${assetLabel}\n\n${summary}${details}\n\nQuestion: ${query}\n\nExplain clearly in 2-3 lines.`
  }

  if (intent === 'entry') {
    return `${base}\n${assetLabel}\n\n${summary}\n\nQuestion: ${query}\n\nIs this a good entry? Answer briefly with reasoning.`
  }

  if (intent === 'compare') {
    return `${base}\n${assetLabel}\n\n${summary}${details}\n\nQuestion: ${query}\n\nCompare the recent price action and indicator setup.`
  }

  return `${base}\n${assetLabel}\n\n${summary}${details}\n\nQuestion: ${query}`
}

router.post('/', async (req, res) => {
  try {
    const { query, data, symbol } = req.body

    if (!query || !data) {
      return res.status(400).json({ error: 'query and data are required' })
    }

    const keyData = extractKeyData(data)
    const prompt = buildPrompt(detectIntent(query), query, keyData, symbol)
    const GROQ_API_KEY = process.env.GROQ_API_KEY

    if (!GROQ_API_KEY) {
      return res.status(500).json({ error: 'GROQ_API_KEY is not configured on the backend' })
    }

    const response = await axios.post(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        model: 'llama3-70b-8192',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.25,
        max_tokens: 400
      },
      {
        headers: {
          Authorization: `Bearer ${GROQ_API_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    )

    const answer = response.data?.choices?.[0]?.message?.content || 'No response from the AI model.'
    res.json({ answer })
  } catch (err) {
    console.error('Ask chart error:', err.message || err)
    res.status(500).json({ error: err.message || 'Ask chart failed' })
  }
})

module.exports = router
