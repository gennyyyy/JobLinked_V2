import { api } from '../lib/api';

// Server contract (server/src/routes/ai.js validate()): no message content
// over 1000 chars. Clamp here so a long assistant reply in the transcript
// can't poison every later send with a 400.
export function askHelp(messages) {
  const clamped = messages.map((m) => ({ ...m, content: m.content.slice(0, 1000) }));
  return api.post('ai/help', { messages: clamped });
}

export function matchJobs(prompt, candidateIds) {
  return api.post('ai/job-match', { prompt, candidateIds });
}
