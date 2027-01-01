/** Tileable noise for baked textures. `period` is the number of cells before the pattern repeats. */
export const noiseWgsl = /* wgsl */ `
fn hash2(p: vec2f) -> vec2f {
  var q = vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973);
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
fn hash1(p: vec3f) -> f32 {
  var q = fract(p * 0.1031);
  q += dot(q, q.zyx + 31.32);
  return fract((q.x + q.y) * q.z);
}
fn wrap2(p: vec2f, period: f32) -> vec2f { return p - floor(p / period) * period; }
fn gradientNoise(p: vec2f, period: f32) -> f32 {
  let i = floor(p); let f = p - i;
  let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  var c: array<f32, 4>;
  for (var k = 0; k < 4; k++) {
    let o = vec2f(f32(k & 1), f32(k >> 1));
    let a = hash2(wrap2(i + o, period)).x * 6.2831853;
    c[k] = dot(vec2f(cos(a), sin(a)), f - o);
  }
  return mix(mix(c[0], c[1], w.x), mix(c[2], c[3], w.x), w.y) * 1.4;
}
fn tileFbm(p: vec2f, period: f32, octaves: i32) -> f32 {
  var s = 0.0; var a = 0.5; var q = p; var n = period;
  for (var i = 0; i < octaves; i++) { s += a * gradientNoise(q, n); q *= 2.0; n *= 2.0; a *= 0.5; }
  return s;
}
/** Distances to the nearest and second nearest cell points. */
fn cells(p: vec2f, period: f32) -> vec2f {
  let i = floor(p); let f = p - i;
  var d = vec2f(9.0);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let o = vec2f(f32(x), f32(y));
    let r = o + 0.1 + 0.8 * hash2(wrap2(i + o, period)) - f;
    let l = dot(r, r);
    if (l < d.x) { d = vec2f(l, d.x); } else if (l < d.y) { d.y = l; }
  } }
  return sqrt(d);
}
fn valueNoise3(p: vec3f) -> f32 {
  let i = floor(p); let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash1(i), hash1(i + vec3f(1,0,0)), w.x), mix(hash1(i + vec3f(0,1,0)), hash1(i + vec3f(1,1,0)), w.x), w.y),
    mix(mix(hash1(i + vec3f(0,0,1)), hash1(i + vec3f(1,0,1)), w.x), mix(hash1(i + vec3f(0,1,1)), hash1(i + vec3f(1,1,1)), w.x), w.y), w.z);
}
`;
