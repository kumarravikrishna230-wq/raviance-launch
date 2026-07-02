const express = require('express');
const router = express.Router();
const agentService = require('../services/agentService');

router.get('/chat', async (req, res) => {
  const { q: query, systemPrompt, history: historyRaw } = req.query;
  if (!query) return res.status(400).send('query required');

  let history = [];
  try {
    if (historyRaw) history = JSON.parse(historyRaw);
  } catch (e) {}

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    await agentService.run({
      query,
      history,
      systemPrompt,
      onDelta: (text) => send({ type: 'delta', text }),
      onStep: (message) => send({ type: 'step', message })
    });
  } catch (err) {
    console.error('Agent route error:', err);
    send({ type: 'delta', text: `Sorry, I encountered an error: ${err.message}` });
  } finally {
    send({ type: 'done' });
    res.end();
  }
});

module.exports = router;
