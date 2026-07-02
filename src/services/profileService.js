const fs = require('fs');
const path = require('path');
const supabase = require('./supabase');

const LOCAL_STORE_PATH = path.join(__dirname, '../data/profiles_store.json');

// Ensure data directory exists
const dir = path.dirname(LOCAL_STORE_PATH);
if (!fs.existsSync(dir)) {
  fs.mkdirSync(dir, { recursive: true });
}

// Load local store
function readLocalStore() {
  try {
    if (fs.existsSync(LOCAL_STORE_PATH)) {
      const content = fs.readFileSync(LOCAL_STORE_PATH, 'utf8');
      return JSON.parse(content);
    }
  } catch (err) {
    console.error('[ProfileService] Error reading local store:', err);
  }
  return {};
}

// Write local store
function writeLocalStore(data) {
  try {
    fs.writeFileSync(LOCAL_STORE_PATH, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error('[ProfileService] Error writing local store:', err);
  }
}

class ProfileService {
  /**
   * Get profile and settings for a user
   */
  async getProfileAndSettings(userId) {
    if (!userId || userId === 'guest') {
      return {
        name: 'Guest User',
        username: 'guest',
        bio: '',
        settings: {}
      };
    }

    // Try Supabase first
    try {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('name, username, bio, settings')
        .eq('id', userId)
        .single();

      if (!error && data) {
        return {
          name: data.name || '',
          username: data.username || '',
          bio: data.bio || '',
          settings: data.settings || {}
        };
      }
    } catch (err) {
      console.warn('[ProfileService] Supabase not available, using local store fallback:', err.message);
    }

    // Local fallback
    const store = readLocalStore();
    if (store[userId]) {
      return {
        name: store[userId].name || '',
        username: store[userId].username || '',
        bio: store[userId].bio || '',
        settings: store[userId].settings || {}
      };
    }

    // Return default values
    return {
      name: 'Raviance User',
      username: `raviance_${userId.substring(0, 6)}`,
      bio: '',
      settings: {}
    };
  }

  /**
   * Check if username is unique
   */
  async isUsernameUnique(userId, username) {
    if (!username || !userId) return false;
    const cleanUsername = username.trim().toLowerCase();

    // 1. Check Supabase
    try {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('id')
        .eq('username', cleanUsername);

      if (!error && data) {
        const others = data.filter(r => r.id !== userId);
        if (others.length > 0) return false;
      }
    } catch (err) {
      // Ignore and fallback
    }

    // 2. Check Local fallback
    const store = readLocalStore();
    for (const [id, profile] of Object.entries(store)) {
      if (id !== userId && profile.username && profile.username.trim().toLowerCase() === cleanUsername) {
        return false;
      }
    }

    return true;
  }

  /**
   * Update name, username, and bio for a user
   */
  async updateProfile(userId, { name, username, bio }) {
    if (!userId || userId === 'guest') {
      throw new Error('Cannot update profile for guest');
    }

    const cleanName = (name || '').trim();
    const cleanUsername = (username || '').trim().toLowerCase();
    const cleanBio = (bio || '').trim();

    if (!cleanName) throw new Error('Name cannot be empty');
    if (!cleanUsername) throw new Error('Username cannot be empty');
    if (cleanBio.length > 150) throw new Error('Bio exceeds 150 characters');

    // Check uniqueness of username
    const unique = await this.isUsernameUnique(userId, cleanUsername);
    if (!unique) {
      throw new Error('Username is already taken');
    }

    // Update in Supabase
    let supabaseSuccess = false;
    try {
      const { error } = await supabase
        .from('user_profiles')
        .upsert({
          id: userId,
          name: cleanName,
          username: cleanUsername,
          bio: cleanBio,
          updated_at: new Date().toISOString()
        });

      if (!error) {
        supabaseSuccess = true;
      } else {
        console.warn('[ProfileService] Supabase error (will fallback to local):', error.message);
      }
    } catch (err) {
      console.warn('[ProfileService] Supabase update failed (will fallback to local):', err.message);
    }

    // Update locally
    const store = readLocalStore();
    if (!store[userId]) store[userId] = { settings: {} };
    store[userId].name = cleanName;
    store[userId].username = cleanUsername;
    store[userId].bio = cleanBio;
    writeLocalStore(store);

    return { name: cleanName, username: cleanUsername, bio: cleanBio };
  }

  /**
   * Update preferences / settings for a user
   */
  async updateSettings(userId, settings) {
    if (!userId || userId === 'guest') {
      return settings; // No-op for guest save
    }

    // Fetch existing settings
    const current = await this.getProfileAndSettings(userId);
    const mergedSettings = { ...current.settings, ...settings };

    // Update in Supabase
    try {
      const { error } = await supabase
        .from('user_profiles')
        .upsert({
          id: userId,
          settings: mergedSettings,
          updated_at: new Date().toISOString()
        });

      if (error) {
        console.warn('[ProfileService] Supabase settings update failed:', error.message);
      }
    } catch (err) {
      console.warn('[ProfileService] Supabase settings update error:', err.message);
    }

    // Update locally
    const store = readLocalStore();
    if (!store[userId]) {
      store[userId] = {
        name: current.name,
        username: current.username,
        bio: current.bio,
        settings: {}
      };
    }
    store[userId].settings = mergedSettings;
    writeLocalStore(store);

    return mergedSettings;
  }
}

module.exports = new ProfileService();
