// Packed policies store row-major weights followed by biases for each
// layer, in descriptor order. The exporter writes little-endian float32.
function base64ToFloat32Array(b64) {
  // Buffer silently drops malformed characters, unlike browser atob (#93).
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 !== 0) {
    throw new Error('unpackPolicy: `data` is not valid base64 (corrupt weight blob).');
  }
  let bytes;
  if (typeof Buffer !== 'undefined') {
    bytes = Buffer.from(b64, 'base64');
  } else {
    const bin = atob(b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  }
  if (bytes.byteLength % 4 !== 0) {
    throw new Error(
      `unpackPolicy: base64 blob is ${bytes.byteLength} bytes, not a multiple of 4 (corrupt float32 data).`
    );
  }
  // Pooled buffers can start at an unaligned offset.
  if (bytes.byteOffset % 4) bytes = new Uint8Array(bytes);
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

/** @param {{data: string, layers: Object<string, Array<[number, number, boolean]>>, config: Object}} packed */
export function unpackPolicy(packed) {
  const { data, layers: shape, ...meta } = packed;
  if (typeof data !== 'string' || !shape) {
    throw new Error('unpackPolicy: packed payload missing `data` (base64) or `layers` (shape).');
  }
  if (!meta.config) {
    throw new Error('unpackPolicy: packed payload missing `config` (net dims the bots read).');
  }
  const f32 = base64ToFloat32Array(data);
  // A non-finite logit could silently make argmax select the first edge.
  for (let i = 0; i < f32.length; i++) {
    if (!Number.isFinite(f32[i])) {
      throw new Error(`unpackPolicy: non-finite weight at float index ${i} (corrupt weights).`);
    }
  }

  let off = 0;
  const layers = {};
  for (const head of Object.keys(shape)) {
    layers[head] = shape[head].map(([outDim, inDim, relu]) => {
      const w = new Array(outDim);
      for (let o = 0; o < outDim; o++) {
        const row = new Array(inDim);
        for (let i = 0; i < inDim; i++) row[i] = f32[off++];
        w[o] = row;
      }
      const b = new Array(outDim);
      for (let o = 0; o < outDim; o++) b[o] = f32[off++];
      return { w, b, relu };
    });
  }

  if (off !== f32.length) {
    throw new Error(
      `unpackPolicy: shape describes ${off} floats but the blob holds ${f32.length} — shape/data mismatch.`
    );
  }
  return { ...meta, layers };
}

export default unpackPolicy;
