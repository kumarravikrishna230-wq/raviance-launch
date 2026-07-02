/**
 * Base class for all Action Connectors.
 */
class BaseConnector {
  constructor(config = {}) {
    this.provider = config.provider || 'unknown';
    this.actions = []; // Array of action definitions
  }

  /**
   * Register an action to this connector.
   * @param {Object} action - Action definition
   */
  registerAction(action) {
    this.actions.push({
      ...action,
      provider: this.provider,
      fullName: `${this.provider}_${action.name}`
    });
  }

  /**
   * Execute an action by name.
   * @param {string} actionName - The name of the action (without provider prefix)
   * @param {Object} params - Parameters for the action
   * @param {Object} context - Execution context (tokens, user, etc.)
   */
  async execute(actionName, params, context) {
    const action = this.actions.find(a => a.name === actionName);
    if (!action) {
      throw new Error(`Action ${actionName} not found in provider ${this.provider}`);
    }
    return await action.handler(params, context);
  }

  /**
   * Return tool definitions for LLMs.
   */
  getToolDefinitions() {
    return this.actions.map(action => ({
      name: action.fullName,
      description: action.description,
      parameters: action.parameters
    }));
  }
}

module.exports = BaseConnector;
