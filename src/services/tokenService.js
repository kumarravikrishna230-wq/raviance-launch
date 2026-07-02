const supabase = require('./supabase');
const crypto = require('crypto');

/**
 * Service for managing user OAuth tokens with Supabase persistence and encryption.
 */
class TokenService {
  constructor() {
    this.encryptionKey = process.env.TOKEN_ENCRYPTION_KEY || 'default-secret-key-32-chars-long!!';
  }

  /**
   * Encrypt a token before saving to DB
   */
  encrypt(text) {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(this.encryptionKey.padEnd(32)), iv);
    let encrypted = cipher.update(text);
    encrypted = Buffer.concat([encrypted, cipher.final()]);
    return iv.toString('hex') + ':' + encrypted.toString('hex');
  }

  /**
   * Decrypt a token from DB
   */
  decrypt(text) {
    const textParts = text.split(':');
    const iv = Buffer.from(textParts.shift(), 'hex');
    const encryptedText = Buffer.from(textParts.join(':'), 'hex');
    const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.from(this.encryptionKey.padEnd(32)), iv);
    let decrypted = decipher.update(encryptedText);
    decrypted = Buffer.concat([decrypted, decipher.final()]);
    return decrypted.toString();
  }

  /**
   * Get token from Supabase
   */
  async getToken(userId, provider) {
    if (userId === 'guest') return null;

    const { data, error } = await supabase
      .from('user_tokens')
      .select('*')
      .eq('user_id', userId)
      .eq('provider', provider)
      .single();

    if (error || !data) return null;

    const accessToken = this.decrypt(data.access_token);
    
    // Handle refresh if expired
    if (data.expires_at && new Date(data.expires_at) < new Date()) {
      return await this.refreshToken(userId, provider, this.decrypt(data.refresh_token));
    }

    return accessToken;
  }

  /**
   * Store token in Supabase
   */
  async setToken(userId, provider, { accessToken, refreshToken, expiresAt }) {
    if (userId === 'guest') return;

    const encryptedAccess = this.encrypt(accessToken);
    const encryptedRefresh = refreshToken ? this.encrypt(refreshToken) : null;

    const { error } = await supabase
      .from('user_tokens')
      .upsert({
        user_id: userId,
        provider,
        access_token: encryptedAccess,
        refresh_token: encryptedRefresh,
        expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id,provider' });

    if (error) console.error(`[TokenService] Supabase error:`, error.message);
  }

  /**
   * Real OAuth refresh logic skeleton
   */
  async refreshToken(userId, provider, refreshToken) {
    console.log(`[TokenService] Refreshing ${provider} token for ${userId}...`);
    // Here you would perform the actual OAuth2 refresh POST request
    // const response = await axios.post(...)
    
    // Mocking the result for now but updating the DB
    const newAccessToken = `refreshed_${Math.random().toString(36).slice(2)}`;
    const newExpiresAt = Date.now() + 3600 * 1000;

    await this.setToken(userId, provider, {
      accessToken: newAccessToken,
      refreshToken: refreshToken,
      expiresAt: newExpiresAt
    });

    return newAccessToken;
  }
}

module.exports = new TokenService();
