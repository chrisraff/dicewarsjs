const SOUNDS = ['click', 'fail', 'myturn', 'over', 'success'];

export function createSoundManager({ enabled = true } = {}) {
  let ctx;
  let gain;
  const samples = new Map();
  const active = new Set();

  // Create the context on a user gesture. A failed attempt can be retried.
  function ensureContext() {
    if (ctx) return ctx;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      gain = ctx.createGain();
      gain.gain.value = 0.5;
      gain.connect(ctx.destination);
    } catch (err) {
      console.warn('[SoundManager] Audio unavailable:', err);
      closeContext();
    }
    return ctx;
  }

  async function closeContext() {
    const audio = ctx;
    ctx = null;
    gain = null;
    try {
      await audio?.close();
    } catch (err) {
      console.warn('[SoundManager] Error closing audio:', err);
    }
  }

  // Preload and on-demand playback share one fetch and decode. Once ready,
  // the buffer is available synchronously for subsequent clicks.
  function sample(id) {
    if (samples.has(id)) return samples.get(id);
    const audio = ctx;
    const entry = {};
    samples.set(id, entry);
    entry.ready = (async () => {
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}sound/${id}.wav`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        entry.buffer = await audio.decodeAudioData(await response.arrayBuffer());
      } catch (err) {
        if (audio === ctx) samples.delete(id);
        console.warn(`[SoundManager] Could not load "${id}":`, err);
      }
    })();
    return entry;
  }

  async function loadAll() {
    if (ensureContext()) await Promise.all(SOUNDS.map(id => sample(id).ready));
  }

  async function play(id) {
    if (!enabled || !SOUNDS.includes(id) || !ensureContext()) return;
    try {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(err => console.warn('[SoundManager] Could not resume audio:', err));
      }
      const sound = sample(id);
      if (!sound.buffer) await sound.ready;
      if (!enabled || !sound.buffer || sound !== samples.get(id)) return;

      const source = ctx.createBufferSource();
      source.buffer = sound.buffer;
      source.connect(gain);
      source.onended = () => active.delete(source);
      source.start(0);
      active.add(source);
    } catch (err) {
      console.warn(`[SoundManager] Could not play "${id}":`, err);
    }
  }

  function setEnabled(on) {
    enabled = on;
    if (enabled) return;
    for (const source of active) {
      try {
        source.stop();
      } catch (err) {
        if (err?.name !== 'InvalidStateError')
          console.warn('[SoundManager] Could not stop audio:', err);
      }
    }
    active.clear();
  }

  function destroy() {
    setEnabled(false);
    samples.clear();
    closeContext();
  }

  return { play, loadAll, setEnabled, destroy };
}
