/** Smooth repeatable noise for shaping land on the CPU. Values run from about -1 to 1. */
const table = new Uint8Array(512);
{
  // A fixed shuffle, so that every device builds the same valley.
  let seed = 90210;
  const order = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    const j = (seed >>> 8) % (i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  for (let i = 0; i < 512; i++) table[i] = order[i & 255]!;
}
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const grad = (h: number, x: number, y: number) => {
  const u = h & 4 ? x : y, v = h & 4 ? y : x;
  return (h & 1 ? -u : u) + (h & 2 ? -v : v) * 0.5;
};

export const noise2 = (x: number, y: number) => {
  const fx = Math.floor(x), fy = Math.floor(y);
  const i = fx & 255, j = fy & 255;
  x -= fx; y -= fy;
  const u = fade(x), v = fade(y);
  const a = table[i]! + j, b = table[i + 1]! + j;
  const p = grad(table[a]!, x, y), q = grad(table[b]!, x - 1, y);
  const r = grad(table[a + 1]!, x, y - 1), s = grad(table[b + 1]!, x - 1, y - 1);
  const low = p + (q - p) * u;
  return low + (r + (s - r) * u - low) * v;
};

export const fbm2 = (x: number, y: number, octaves: number) => {
  let sum = 0, a = 0.5;
  for (let i = 0; i < octaves; i++) {
    sum += a * noise2(x, y);
    // Turn each octave, so that no axis shows through.
    [x, y] = [1.62 * x + 1.18 * y + 5.3, 1.62 * y - 1.18 * x + 1.7];
    a *= 0.5;
  }
  return sum;
};

/** Mountains: sharp crests, with finer ridges only where the ground already stands high. 0 to about 1. */
export const ridges2 = (x: number, y: number, octaves: number) => {
  let sum = 0, a = 0.55, weight = 1;
  for (let i = 0; i < octaves; i++) {
    const r = (1 - Math.abs(noise2(x, y)) * 1.25) ** 2 * weight;
    sum += a * r;
    weight = Math.min(1, Math.max(0, r * 1.7));
    [x, y] = [1.62 * x + 1.18 * y + 9.1, 1.62 * y - 1.18 * x + 3.3];
    a *= 0.5;
  }
  return sum;
};
