const express = require('express');
const router = express.Router();

// in-memory likes store: key -> count
const likes = new Map();

router.post('/', (req, res) => {
  const { key } = req.body;
  if (!key) return res.status(400).json({ error: 'key required' });
  const current = likes.get(key) || 0;
  likes.set(key, current + 1);
  res.json({ ok: true, likes: likes.get(key) });
});

router.get('/:key', (req, res) => {
  const key = req.params.key;
  res.json({ likes: likes.get(key) || 0 });
});

module.exports = router;
