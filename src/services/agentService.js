const executor = require('../connectors');
const gemini = require('../providers/gemini');
const keyManager = require('./keyManager');

class AgentService {
  /**
   * Run a REAL multi-step agent loop: 
   * Act -> Observe -> Replan -> Act until goal is reached.
   */
  async run({ query, history = [], systemPrompt, onDelta, onStep, userId }) {
    const tools = executor.getAllToolDefinitions();
    const geminiTools = [{
      function_declarations: tools.map(t => ({
        name: t.name,
        description: t.description,
        parameters: t.parameters
      }))
    }];

    const promptText = [systemPrompt?.trim(), `User request: ${query}`].filter(Boolean).join('\n\n');

    // Maintain a message thread for this turn
    let thread = [
      { role: 'user', parts: [{ text: promptText }] }
    ];

    // Add conversation history if any
    if (history.length > 0) {
      const historyParts = history.flatMap(m => [
        { role: 'user', parts: [{ text: m.q }] },
        { role: 'model', parts: [{ text: m.text }] }
      ]);
      thread = [...historyParts, ...thread];
    }

    const MAX_TURNS = 5;
    let currentTurn = 0;
    let geminiKey = keyManager.getNextKey('gemini') || process.env.GEMINI_API_KEY;

    while (currentTurn < MAX_TURNS) {
      currentTurn++;
      console.log(`[AgentService] Turn ${currentTurn}...`);

      try {
        // 1. Get model's next step
        const response = await gemini.chat({
          messages: thread,
          tools: geminiTools,
          apiKey: geminiKey,
          useTools: true
        });

        const candidate = response.candidates?.[0];
        const content = candidate?.content;
        const part = content?.parts?.[0];

        // 2. Handle Tool Calls
        if (part?.functionCall) {
          const toolCall = part.functionCall;
          const toolName = toolCall.name;
          const args = toolCall.args || {};

          onStep?.(`Executing ${toolName}...`);
          
          // Add tool call to thread
          thread.push({ role: 'model', parts: [part] });

          // 3. Execute Tool
          let toolResult;
          try {
            // Pass context like userId for token retrieval later
            toolResult = await executor.execute(toolName, args, { userId });
          } catch (err) {
            console.error(`[AgentService] Tool execution failed: ${err.message}`);
            
            // Check for Auth Required
            if (err.message.toLowerCase().includes('auth') || err.message.toLowerCase().includes('authentication')) {
              const provider = toolName.split('_')[0];
              onStep?.(`Authentication required for ${provider}.`);
              // Special signal for frontend
              return onDelta?.(`__AUTH_REQUIRED__:${provider}`);
            }
            
            toolResult = { error: err.message, status: 'failed' };
          }

          // 4. Add result to thread (Observation)
          thread.push({
            role: 'function',
            parts: [{
              functionResponse: {
                name: toolName,
                response: { content: toolResult }
              }
            }]
          });

          // Continue loop to let model replan
          continue;
        }

        // 5. Final Answer
        if (part?.text) {
          onDelta?.(part.text);
          break;
        }

        // If no text and no tool call, something is wrong
        break;

      } catch (err) {
        console.error(`[AgentService] Error in turn ${currentTurn}:`, err.message);
        onDelta?.(`(Error: ${err.message})`);
        break;
      }
    }

    if (currentTurn >= MAX_TURNS) {
      onDelta?.("\n\n(Reached maximum reasoning steps for this request.)");
    }
  }
}

module.exports = new AgentService();
