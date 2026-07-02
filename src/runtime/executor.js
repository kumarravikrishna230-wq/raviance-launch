const BaseConnector = require('../connectors/base');

class ToolExecutor {
  constructor() {
    this.connectors = new Map();
  }

  /**
   * Register a connector.
   * @param {BaseConnector} connector 
   */
  registerConnector(connector) {
    this.connectors.set(connector.provider, connector);
  }

  /**
   * Get all tool definitions for LLMs.
   */
  getAllToolDefinitions() {
    let definitions = [];
    for (const connector of this.connectors.values()) {
      definitions = definitions.concat(connector.getToolDefinitions());
    }
    return definitions;
  }

  /**
   * Execute a tool by its full name (e.g. "github_create_issue").
   */
  async execute(fullName, params, context) {
    // Split "github_create_issue" into provider="github" and action="create_issue"
    const parts = fullName.split('_');
    const provider = parts[0];
    const actionName = parts.slice(1).join('_');

    const connector = this.connectors.get(provider);
    if (!connector) {
      throw new Error(`Provider ${provider} not registered`);
    }

    console.log(`[ToolExecutor] Executing ${fullName} with params:`, params);

    const MAX_RETRIES = 2;
    let attempt = 0;

    while (attempt <= MAX_RETRIES) {
      try {
        return await connector.execute(actionName, params, context);
      } catch (err) {
        attempt++;
        const isAuthError = err.message.toLowerCase().includes('auth') || err.message.toLowerCase().includes('token');
        
        if (attempt > MAX_RETRIES || isAuthError) {
          throw err;
        }

        console.warn(`[ToolExecutor] Attempt ${attempt} failed for ${fullName}: ${err.message}. Retrying...`);
        await new Promise(resolve => setTimeout(resolve, 1000 * attempt)); // Exponential-ish backoff
      }
    }
  }
}

// Global instance
const executor = new ToolExecutor();

module.exports = executor;
