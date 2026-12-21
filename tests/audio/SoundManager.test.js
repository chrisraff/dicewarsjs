// @vitest-environment jsdom
import { createSoundManager } from '../../src/audio/SoundManager.js';

let ctx;
let gain;
let warn;
let sounds;
beforeEach(() => {
  gain = { gain: {}, connect: vi.fn() };
  ctx = {
    state: 'running',
    destination: {},
    createGain: () => gain,
    createBufferSource: vi.fn(() => ({ connect: vi.fn(), start: vi.fn(), stop: vi.fn() })),
    decodeAudioData: vi.fn(async data => data),
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
  vi.stubGlobal(
    'AudioContext',
    vi.fn(() => ctx)
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(12) }))
  );
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  sounds = createSoundManager();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('shares preload with a pending click, then starts cached sounds immediately', async () => {
  expect(AudioContext).not.toHaveBeenCalled();
  await Promise.all([sounds.loadAll(), sounds.play('click'), sounds.loadAll()]);
  const expected = ['click', 'fail', 'myturn', 'over', 'success'].map(
    id => `${import.meta.env.BASE_URL}sound/${id}.wav`
  );
  expect(fetch.mock.calls.flat()).toEqual(expected);
  expect(ctx.decodeAudioData).toHaveBeenCalledTimes(5);
  expect(AudioContext).toHaveBeenCalledOnce();
  expect(gain.gain.value).toBe(0.5);
  expect(gain.connect).toHaveBeenCalledWith(ctx.destination);
  sounds.play('click');
  const [first, second] = ctx.createBufferSource.mock.results.map(r => r.value);
  expect(second.buffer).toBe(first.buffer);
  expect(second.connect).toHaveBeenCalledWith(gain);
  expect(second.start).toHaveBeenCalledWith(0);
  first.onended();
  sounds.setEnabled(false);
  expect(first.stop).not.toHaveBeenCalled();
  expect(second.stop).toHaveBeenCalledOnce();
});

it('silences pending loads when muted or destroyed and never fetches unknown ids', async () => {
  sounds.setEnabled(false);
  await sounds.play('click');
  sounds.setEnabled(true);
  await sounds.play('unknown');
  expect(AudioContext).not.toHaveBeenCalled();
  const loading = sounds.play('click');
  sounds.setEnabled(false);
  await loading;
  sounds.setEnabled(true);
  const next = sounds.play('success');
  sounds.destroy();
  await next;
  expect(ctx.close).toHaveBeenCalledOnce();
  expect(ctx.createBufferSource).not.toHaveBeenCalled();
});

it('can recover from unavailable audio hardware and resume a suspended WebKit context', async () => {
  vi.stubGlobal('AudioContext', undefined);
  await sounds.loadAll();
  expect(fetch).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledOnce();
  vi.stubGlobal(
    'webkitAudioContext',
    vi.fn(() => ctx)
  );
  ctx.state = 'suspended';
  await sounds.play('click');
  expect(ctx.resume).toHaveBeenCalledOnce();
  expect(ctx.createBufferSource).toHaveBeenCalledOnce();
});

it('retries failed fetches and decodes without breaking the other sounds', async () => {
  fetch.mockResolvedValueOnce({ ok: false, status: 404 });
  ctx.decodeAudioData.mockRejectedValueOnce(new Error('bad waveform'));
  await sounds.loadAll();
  expect(warn).toHaveBeenCalledTimes(2);
  await sounds.loadAll();
  expect(fetch).toHaveBeenCalledTimes(7);
  expect(warn).toHaveBeenCalledTimes(2);
});

it('keeps hardware failures isolated and stops the rest of a muted burst', async () => {
  ctx.state = 'suspended';
  ctx.resume.mockRejectedValueOnce(new Error('permission denied'));
  ctx.createBufferSource.mockImplementationOnce(() => {
    throw new Error('no source');
  });
  await sounds.play('click');
  expect(warn).toHaveBeenCalledTimes(2);
  ctx.state = 'running';
  await Promise.all([sounds.play('click'), sounds.play('click'), sounds.play('myturn')]);
  const [ended, faulty, active] = ctx.createBufferSource.mock.results.slice(1).map(r => r.value);
  ended.stop.mockImplementation(() => {
    throw new DOMException('ended', 'InvalidStateError');
  });
  faulty.stop.mockImplementation(() => {
    throw new Error('device unplugged');
  });
  ctx.close.mockRejectedValueOnce(new Error('already closed'));
  sounds.destroy();
  await Promise.resolve();
  expect(active.stop).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledTimes(4);
});
