import { runCompetition } from './competition.js';

self.onmessage = async ({ data }) => {
  try {
    const result = await runCompetition(data, progress => self.postMessage({ progress }));
    self.postMessage({ result });
  } catch (err) {
    console.error('[Competition] Run failed:', err);
    self.postMessage({ error: err?.message || 'Competition failed.' });
  }
};
