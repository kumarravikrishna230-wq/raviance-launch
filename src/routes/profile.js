const express = require('express');
const router = express.Router();
const profileService = require('../services/profileService');

// Get profile and settings
router.get('/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const data = await profileService.getProfileAndSettings(userId);
    res.json(data);
  } catch (err) {
    console.error('[ProfileRoute] Get error:', err.message);
    res.status(500).json({ error: 'Failed to retrieve profile data' });
  }
});

// Check username uniqueness
router.get('/check-username/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const { username } = req.query;
    if (!username) {
      return res.status(400).json({ error: 'Username query parameter is required' });
    }
    const isUnique = await profileService.isUsernameUnique(userId, username);
    res.json({ unique: isUnique });
  } catch (err) {
    console.error('[ProfileRoute] Uniqueness check error:', err.message);
    res.status(500).json({ error: 'Failed to verify username uniqueness' });
  }
});

// Update profile info
router.post('/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const { name, username, bio } = req.body;
    
    if (!name || !username) {
      return res.status(400).json({ error: 'Name and Username are required' });
    }

    const updated = await profileService.updateProfile(userId, { name, username, bio });
    res.json({ success: true, profile: updated });
  } catch (err) {
    console.error('[ProfileRoute] Update error:', err.message);
    res.status(400).json({ error: err.message || 'Failed to update profile' });
  }
});

// Update settings
router.post('/:userId/settings', async (req, res) => {
  try {
    const { userId } = req.params;
    const { settings } = req.body;

    if (!settings) {
      return res.status(400).json({ error: 'Settings object is required' });
    }

    const updatedSettings = await profileService.updateSettings(userId, settings);
    res.json({ success: true, settings: updatedSettings });
  } catch (err) {
    console.error('[ProfileRoute] Settings update error:', err.message);
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

module.exports = router;
