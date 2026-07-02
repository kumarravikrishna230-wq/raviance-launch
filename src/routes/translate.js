const express = require('express');
const router = express.Router();
const translationService = require('../services/translationService');

router.post('/', async (req, res) => {
  try {
    const { text, targetLanguage, sessionId = 'guest', userQuery, history } = req.body;

    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'text is required' });
    }

    const result = await translationService.translate({
      text,
      targetLanguage,
      sessionId,
      userQuery,
      conversationHistory: Array.isArray(history) ? history : []
    });

    return res.json(result);
  } catch (error) {
    console.error('[TranslateRoute] Error:', error.message);
    return res.status(500).json({ error: 'Unable to translate', message: error.message });
  }
});

module.exports = router;
