// runMatch is synchronous. Serve the socket here while the main thread waits
// on STATUS. Each length-prefixed observation expects one little-endian int32
// action. A terminal frame has no reply.
import net from 'node:net';
import { parentPort, workerData } from 'node:worker_threads';

const STATUS = 0;
const ACTION = 1;
const ST_READY = 1;
const ST_CLOSED = 2;
const ctrl = new Int32Array(workerData.sab);
const { host = '127.0.0.1', port = 0 } = workerData;
let socket = null;
let inbound = Buffer.alloc(0);
let waiting = false;

function wake(status) {
  Atomics.store(ctrl, STATUS, status);
  Atomics.notify(ctrl, STATUS);
}

// A posted message alone cannot wake a thread parked in Atomics.wait.
function failSafe(err) {
  try {
    parentPort.postMessage({ type: 'worker-error', message: err?.message ?? String(err) });
  } catch {
    // The channel may already be closed.
  }
  try {
    wake(ST_CLOSED);
  } catch {
    // Never throw again from the last-resort exception handler.
  }
}
process.on('uncaughtException', failSafe);
process.on('unhandledRejection', failSafe);

function consumeAction() {
  if (!waiting || inbound.length < 4) return;
  waiting = false;
  Atomics.store(ctrl, ACTION, inbound.readInt32LE());
  inbound = inbound.subarray(4);
  wake(ST_READY);
}

function writeFramed(bytes) {
  const length = Buffer.allocUnsafe(4);
  length.writeUInt32LE(bytes.byteLength);
  socket.write(length);
  socket.write(Buffer.from(bytes));
}

function sendObservation(bytes) {
  if (!socket || waiting) return wake(ST_CLOSED);
  try {
    writeFramed(bytes);
    waiting = true;
    consumeAction(); // the reply may already be buffered
  } catch {
    wake(ST_CLOSED);
  }
}

const server = net.createServer(conn => {
  if (socket) {
    conn.on('error', () => {});
    conn.destroy();
    return;
  }
  socket = conn;
  function close(reason) {
    if (socket !== conn) return;
    socket = null;
    inbound = Buffer.alloc(0);
    if (waiting) wake(ST_CLOSED);
    waiting = false;
    // Also notify an episode loop that is between decisions.
    parentPort.postMessage({ type: 'closed', reason });
  }
  conn.on('data', chunk => {
    inbound = inbound.length ? Buffer.concat([inbound, chunk]) : chunk;
    consumeAction();
  });
  conn.on('close', () => close('closed'));
  conn.on('error', err => close(`error: ${err.message}`));
  parentPort.postMessage({ type: 'connected' });
});

server.on('error', err => {
  parentPort.postMessage({ type: 'server-error', message: err.message });
});
server.listen(port, host, () => {
  parentPort.postMessage({ type: 'listening', port: server.address().port, host });
});

parentPort.on('message', msg => {
  switch (msg.type) {
    case 'obs':
      sendObservation(msg.frame);
      break;
    case 'terminal':
      if (socket) writeFramed(msg.frame);
      break;
    case 'shutdown':
      socket?.destroy();
      server.close(() => parentPort.postMessage({ type: 'shutdown-done' }));
      break;
    default:
      parentPort.postMessage({ type: 'worker-error', message: `unknown message ${msg.type}` });
  }
});
