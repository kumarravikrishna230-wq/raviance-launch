const test = require('node:test');
const assert = require('node:assert/strict');
const { extractGeminiText, getGeminiFallbackMessage, resolveGeminiRequestPlan, shouldSkipGeminiRouter, buildGeminiRouterPrompt, parseGeminiRouterDecision } = require('../geminiResponseHandling');

test('extractGeminiText joins multiple text parts from Gemini responses', () => {
  const payload = {
    candidates: [
      {
        content: {
          parts: [
            { text: 'First part' },
            { text: 'Second part' },
          ],
        },
      },
    ],
  };

  assert.equal(extractGeminiText(payload), 'First part\nSecond part');
});

test('fallback message is generic and never points users to sources-only output', () => {
  const message = getGeminiFallbackMessage();

  assert.match(message, /trouble completing/i);
  assert.equal(message.includes('sources'), false);
});

test('skip filter bypasses obvious chat and translation requests', () => {
  assert.equal(shouldSkipGeminiRouter('Hi there'), true);
  assert.equal(shouldSkipGeminiRouter('Translate this to Hindi'), true);
  assert.equal(shouldSkipGeminiRouter('😂😂'), true);
});

test('router prompt includes history context and the latest user message', () => {
  const prompt = buildGeminiRouterPrompt('Who won yesterday?', [{ q: 'Tell me about FIFA', text: 'FIFA is the governing body of world football.' }]);
  assert.match(prompt, /History:/);
  assert.match(prompt, /Who won yesterday\?/);
});

test('router parser turns JSON into a usable plan', () => {
  const decision = parseGeminiRouterDecision('{"grounding": true, "tools": false}');
  assert.deepEqual(decision, { routerFailed: false, grounding: true, tools: false });
});

test('router prompt caps oversized history to keep the request compact', () => {
  const longHistory = [{ q: 'What is the weather?', text: 'x'.repeat(5000) }];
  const prompt = buildGeminiRouterPrompt('What about tomorrow?', longHistory);
  assert.ok(prompt.length < 3000);
  assert.match(prompt, /History:/);
  assert.equal(prompt.includes('x'.repeat(5000)), false);
});

test('resolver returns a safe plan for skipped requests', async () => {
  const plan = await resolveGeminiRequestPlan({ query: 'Hi there' });
  assert.deepEqual(plan, { routerFailed: false, grounding: false, tools: false });
});
