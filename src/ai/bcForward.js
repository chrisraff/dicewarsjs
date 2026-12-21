// Synchronous JS equivalent of ml/dicewars_bc/model.py for arena and browser.
// Weight widths drive the inner loop, so v2 nets ignore appended v3 features.
function applyMlp(layers, x, prefix) {
  for (const { w, b, relu } of layers) {
    const bias = prefix?.sums ?? b;
    const start = prefix?.width ?? 0;
    const out = new Array(w.length);
    for (let o = 0; o < w.length; o++) {
      const row = w[o];
      let sum = bias[o];
      for (let i = start; i < row.length; i++) sum += row[i] * x[i - start];
      out[o] = relu && sum < 0 ? 0 : sum;
    }
    x = out;
    prefix = undefined; // Only the first layer shares input across edges.
  }
  return x;
}

// Node rows are weighted by their presence flag. Edge scoring still needs
// the embedding for row 0, the STOP sentinel, even though it has no weight.
function pool(layers, rows, nodeEmb, presentCol) {
  const sum = new Array(layers.at(-1).b.length).fill(0);
  let weight = 0;
  for (let i = 0; i < rows.length; i++) {
    const emb = applyMlp(layers, rows[i]);
    if (nodeEmb) nodeEmb[i] = emb;
    const scale = nodeEmb ? rows[i][presentCol] : 1;
    if (scale === 0) continue;
    weight += scale;
    for (let h = 0; h < sum.length; h++) sum[h] += emb[h] * scale;
  }
  const denom = nodeEmb ? Math.max(1, weight) : rows.length;
  return sum.map(x => x / denom);
}

/**
 * One encoded decision step (B=1), matching the in-order columns the Python
 * trainer consumes (see `src/arena/encodeObservation.js`).
 * @typedef {Object} EncodedObservation
 * @property {number[][]} nodes     - [maxAreas][nodeFeatures]; col 0 is the present-mask
 * @property {number[][]} players   - [numSeats][playerFeatures]
 * @property {number[]}   board      - [boardFeatures]
 * @property {number[][]} edges      - [numEdges][edgeFeatures]; last row is STOP
 * @property {number[][]} edgeIndex  - [numEdges][2] (fromId, toId); STOP → [0, 0]
 */

/**
 * EdgePolicyNet.forward scores a single board using JavaScript doubles.
 * The exported test fixtures provide the float32 reference from PyTorch.
 * @param {import('./bcPolicyWeights.js').BC_POLICY} policy - weights + config
 * @param {EncodedObservation} obs
 * @returns {{ logits: number[], value: number[] }} `logits` length = edges; `value` length 2
 */
export function forward(policy, obs) {
  const { layers, config } = policy;
  const { nodes, players, board, edges, edgeIndex } = obs;
  const nodeEmb = new Array(nodes.length);
  const nodePool = pool(layers.nodeEncoder, nodes, nodeEmb, config.presentCol);
  const playerPool = pool(layers.playerEncoder, players);

  const ctx = applyMlp(layers.context, [...nodePool, ...playerPool, ...board]);

  // The first edge layer sees [context, from, to, features]. Sum the shared
  // context prefix once, in order, and resume each edge before applying ReLU.
  const { w, b } = layers.edgeHead[0];
  const sums = w.map((row, o) => {
    let sum = b[o];
    for (let i = 0; i < ctx.length && i < row.length; i++) sum += row[i] * ctx[i];
    return sum;
  });
  const prefix = { width: ctx.length, sums };
  const logits = edges.map((features, i) => {
    const [from, to] = edgeIndex[i];
    const input = [...nodeEmb[from], ...nodeEmb[to], ...features];
    return applyMlp(layers.edgeHead, input, prefix)[0];
  });

  const value = applyMlp(layers.valueHead, ctx);
  checkFinite(logits, 'logit', 'edge');
  checkFinite(value, 'value-head output', 'index');
  return { logits, value };
}

function checkFinite(outputs, name, location) {
  for (let i = 0; i < outputs.length; i++) {
    if (!Number.isFinite(outputs[i])) {
      throw new Error(
        `bcForward: non-finite ${name} ${outputs[i]} at ${location} ${i} — the policy weights do not ` +
          'match the encoded observation widths (or the export is corrupt).'
      );
    }
  }
}

// First occurrence wins ties, matching torch.argmax.
export function argmax(logits) {
  let best = 0;
  for (let i = 1; i < logits.length; i++) if (logits[i] > logits[best]) best = i;
  return best;
}
