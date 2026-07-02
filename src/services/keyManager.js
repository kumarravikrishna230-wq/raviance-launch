/**
 * KeyManager handles API key rotation and temporary exclusion of failed keys.
 */
class KeyManager {
  constructor() {
    const parseKeys = (pluralEnv, singleEnv) => {
      const raw = process.env[pluralEnv] || process.env[singleEnv] || '';
      return raw.split(',').map(k => k.trim()).filter(Boolean);
    };

    this.keys = {
      groq: parseKeys('GROQ_API_KEYS', 'GROQ_API_KEY'),
      gemini: parseKeys('GEMINI_API_KEYS', 'GEMINI_API_KEY'),
      xai: parseKeys('XAI_API_KEYS', 'XAI_API_KEY')
    };
    
    this.indices = { groq: 0, gemini: 0, xai: 0 };
    this.failedKeys = new Map(); // key -> timestamp of failure
    this.FAILURE_COOLDOWN = 60 * 1000; // 1 minute cooldown for failed keys
  }

  /**
   * Get the next available key for a provider.
   * Skips keys that have recently failed.
   */
  getNextKey(provider) {
    const providerKeys = this.keys[provider];
    if (!providerKeys || providerKeys.length === 0) return null;

    const startIndex = this.indices[provider];
    const now = Date.now();

    for (let i = 0; i < providerKeys.length; i++) {
      const currentIndex = (startIndex + i) % providerKeys.length;
      const key = providerKeys[currentIndex];

      const failureTime = this.failedKeys.get(key);
      if (failureTime && now - failureTime < this.FAILURE_COOLDOWN) {
        continue; // Skip this key, it's in cooldown
      }

      // Update index for next time to ensure round-robin
      this.indices[provider] = (currentIndex + 1) % providerKeys.length;
      return key;
    }

    // If all keys are in cooldown, return the least recently failed one or just the next one
    this.indices[provider] = (startIndex + 1) % providerKeys.length;
    return providerKeys[startIndex];
  }

  /**
   * Mark a key as failed so it's skipped for a while.
   */
  markFailed(key) {
    if (!key) return;
    console.warn(`[KeyManager] Key starting with ${key.substring(0, 8)}... marked as failed.`);
    this.failedKeys.set(key, Date.now());
  }
}

module.exports = new KeyManager();
