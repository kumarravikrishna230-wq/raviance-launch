const express = require('express');
const { transcribeWithGroq } = require('../services/sttService');

const router = express.Router();

router.post('/transcribe', async (req, res) => {
  try {
    const { audioBase64, mimeType, language } = req.body || {};
    if (!audioBase64) {
      return res.status(400).json({ error: 'audioBase64 is required' });
    }

    const text = await transcribeWithGroq({ audioBase64, mimeType, language });
    return res.json({ text });
  } catch (err) {
    const message = String(err?.message || 'Transcription failed');
    return res.status(502).json({ error: message });
  }
});

module.exports = router;

