const keyManager = require('./keyManager');

const GROQ_STT_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';

function normalizeLanguage(language) {
  const raw = String(language || '').trim().toLowerCase();
  if (!raw || raw === 'auto') return '';
  if (raw.startsWith('en')) return 'en';
  if (raw.startsWith('hi')) return 'hi';
  return raw.slice(0, 8);
}

function decodeBase64Audio(audioBase64) {
  if (!audioBase64 || typeof audioBase64 !== 'string') return null;
  const payload = audioBase64.includes(',') ? audioBase64.split(',').pop() : audioBase64;
  try {
    const buf = Buffer.from(payload, 'base64');
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

async function transcribeWithGroq({ audioBase64, mimeType = 'audio/webm', language = 'auto' }) {
  const apiKey = keyManager.getNextKey('groq') || process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error('Speech-to-text is not configured. Missing GROQ_API_KEY.');
  }

  const audioBuffer = decodeBase64Audio(audioBase64);
  if (!audioBuffer) {
    throw new Error('Invalid audio payload.');
  }

  const form = new FormData();
  const fileExt = mimeType.includes('mp4') ? 'mp4' : mimeType.includes('ogg') ? 'ogg' : 'webm';
  const blob = new Blob([audioBuffer], { type: mimeType });
  form.append('file', blob, `speech.${fileExt}`);
  form.append('model', 'whisper-large-v3-turbo');
  form.append('temperature', '0');

  const lang = normalizeLanguage(language);
  if (lang) form.append('language', lang);

  const resp = await fetch(GROQ_STT_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });

  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`STT request failed (${resp.status}): ${txt.slice(0, 220)}`);
  }

  const data = await resp.json();
  return String(data?.text || '').trim();
}

module.exports = {
  transcribeWithGroq,
};

