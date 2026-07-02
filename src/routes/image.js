const express = require('express');
const axios = require('axios');
const router = express.Router();

router.get('/generate', async (req, res) => {
  const { prompt } = req.query;
  if (!prompt) return res.status(400).send('Prompt is required');

  const encodedPrompt = encodeURIComponent(prompt.trim().substring(0, 100));

  const providers = [
    `https://image.pollinations.ai/prompt/${encodedPrompt}?nologo=true&seed=${Math.floor(Math.random() * 1000000)}&width=512&height=512`,
    `https://image.pollinations.ai/prompt/${encodedPrompt}?nologo=true&seed=${Math.floor(Math.random() * 1000000)}&width=512&height=512&model=turbo`
  ];

  for (let url of providers) {
    for (let retryCount = 0; retryCount < 3; retryCount++) {
      try {
        const response = await axios.get(url, {
          responseType: 'arraybuffer',
          timeout: 15000,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
            'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
          }
        });

        if (response.status === 200) {
          res.setHeader('Content-Type', 'image/jpeg');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          return res.send(response.data);
        }
      } catch (err) {
        console.log(`[Image API] Provider failed, retrying... Attempt ${retryCount + 1}`);
        await new Promise(r => setTimeout(r, 1500));
      }
    }
  }

  res.status(503).send('Check Your Internet Connection');
});

module.exports = router;
