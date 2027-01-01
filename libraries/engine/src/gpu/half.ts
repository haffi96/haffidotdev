const float = new Float32Array(1), bits = new Uint32Array(float.buffer);
/** Packs numbers into the 16-bit floats that every device can filter. Tiny values become 0. */
export const halves = (values: Float32Array) => {
  const out = new Uint16Array(values.length);
  for (let i = 0; i < values.length; i++) {
    float[0] = values[i]!;
    const b = bits[0]!, e = ((b >>> 23) & 255) - 112;
    out[i] = ((b >>> 16) & 0x8000) | (e <= 0 ? 0 : e >= 31 ? 0x7bff : Math.min(0x7bff, (e << 10) + (((b & 0x7fffff) + 0x1000) >>> 13)));
  }
  return out;
};
