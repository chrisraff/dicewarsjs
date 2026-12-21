// Shared client for the four real-server checks. The learner replies with a
// little-endian int32 action only for decision frames, never for terminals.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ENCODING_VERSION } from '../../src/arena/encodeObservation.js';
import { parseObsFrame } from './obs-frame.mjs';

const server = fileURLToPath(new URL('../ppo-env-server.mjs', import.meta.url));

export async function smoke(label, run) {
  try {
    console.log(`${label} PASS: ${await run()}`);
  } catch (err) {
    console.error(`${label} FAIL: ${err.stack ?? err.message}`);
    process.exitCode = 1;
  }
}

export async function runServer({
  players = 4,
  opponents = 'ai_bc',
  episodes = 0,
  args = [],
  timeout = 10000,
  shaped = false,
  expectedCode = 0,
  onFrame,
  onLine,
}) {
  const child = spawn(
    process.execPath,
    [
      server,
      '--port=0',
      `--players=${players}`,
      '--learner-seat=0',
      `--opponents=${opponents}`,
      `--episodes=${episodes}`,
      ...args,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] }
  );
  const output = readline.createInterface({ input: child.stdout });
  let socket;
  let timer;
  let started;
  let inbound = Buffer.alloc(0);

  function readFrames(chunk) {
    inbound = inbound.length ? Buffer.concat([inbound, chunk]) : chunk;
    while (!socket.destroyed && inbound.length >= 4) {
      const end = 4 + inbound.readUInt32LE();
      if (inbound.length < end) return;
      const bytes = inbound.subarray(4, end);
      inbound = inbound.subarray(end);
      const frame = parseObsFrame(bytes, { shaped });
      assert.equal(frame.encodingVersion, ENCODING_VERSION);
      assert(frame.numEdges >= 1, 'STOP must exist');
      const action = onFrame(frame, socket, bytes);
      if (action === undefined) continue;
      const reply = Buffer.allocUnsafe(4);
      reply.writeInt32LE(action);
      socket.write(reply);
    }
  }

  try {
    const code = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`server timed out after ${timeout}ms`)), timeout);
      child.once('error', reject);
      child.once('close', resolve);
      output.on('line', line => {
        const match = /^PPO_ENV_SERVER LISTENING \S+ (\d+)$/.exec(line);
        if (!match) {
          if (!socket || onLine) console.log(`[server] ${line}`);
          try {
            onLine?.(line);
          } catch (err) {
            reject(err);
          }
          return;
        }
        started = Date.now();
        socket = net.connect(Number(match[1]), '127.0.0.1');
        socket.on('error', reject);
        socket.on('data', chunk => {
          try {
            readFrames(chunk);
          } catch (err) {
            reject(err);
          }
        });
      });
    });
    assert(socket, 'server never announced its port');
    assert.equal(code, expectedCode, `expected exit ${expectedCode}, got ${code}`);
    return Date.now() - started;
  } finally {
    clearTimeout(timer);
    output.close();
    socket?.destroy();
    if (child.exitCode === null) child.kill('SIGKILL');
  }
}
