const express = require('express');
const router = express.Router();
const axios = require('axios');
const tokenService = require('../services/tokenService');

const GITHUB_CLIENT_ID = process.env.GITHUB_CLIENT_ID;
const GITHUB_CLIENT_SECRET = process.env.GITHUB_CLIENT_SECRET;
const REDIRECT_URI = process.env.GITHUB_REDIRECT_URI || 'http://localhost:4000/auth/github/callback';

/**
 * Step 1: Redirect user to GitHub for authorization
 */
router.get('/github', (req, res) => {
  const userId = req.query.userId || 'guest';
  const url = `https://github.com/login/oauth/authorize?client_id=${GITHUB_CLIENT_ID}&redirect_uri=${REDIRECT_URI}&scope=repo,user&state=${userId}`;
  res.redirect(url);
});

/**
 * Step 2: GitHub redirects back with a code
 */
router.get('/github/callback', async (req, res) => {
  const { code, state: userId } = req.query;

  if (!code) {
    return res.status(400).send('No code provided from GitHub');
  }

  try {
    // Step 3: Exchange code for access token
    const tokenResponse = await axios.post('https://github.com/login/oauth/access_token', {
      client_id: GITHUB_CLIENT_ID,
      client_secret: GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: REDIRECT_URI
    }, {
      headers: { Accept: 'application/json' }
    });

    const { access_token, refresh_token, expires_in } = tokenResponse.data;

    if (!access_token) {
      throw new Error('Failed to obtain access token');
    }

    // Step 4: Save to TokenService (Supabase)
    const expiresAt = expires_in ? Date.now() + expires_in * 1000 : null;
    await tokenService.setToken(userId, 'github', {
      accessToken: access_token,
      refreshToken: refresh_token,
      expiresAt
    });

    // Step 5: Redirect back to frontend
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    res.send(`
      <html>
        <body>
          <h2>GitHub Connected Successfully!</h2>
          <p>You can close this window now.</p>
          <script>
            setTimeout(() => window.close(), 2000);
          </script>
        </body>
      </html>
    `);
  } catch (err) {
    console.error('[Auth] GitHub Callback Error:', err.message);
    res.status(500).send('Authentication failed: ' + err.message);
  }
});

module.exports = router;
