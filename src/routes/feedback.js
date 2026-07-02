const express = require('express');
const router = express.Router();

// simple in-memory store for feedback
const feedbackStore = [];

router.post('/', (req, res) => {
  const { query, note } = req.body;
  feedbackStore.push({ query, note, at: new Date().toISOString() });
  res.json({ ok: true });
});

router.get('/all', (req, res) => res.json(feedbackStore));

module.exports = router;
