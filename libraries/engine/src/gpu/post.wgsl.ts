import { frameWgsl, fullscreenWgsl } from "./device.ts";

export const bloomWgsl = fullscreenWgsl + /* wgsl */ `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
override FIRST: bool = false;
@fragment fn down(v: V) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(source));
  var c = textureSampleLevel(source, smp, v.uv, 0.0).rgb * 4.0;
  c += textureSampleLevel(source, smp, v.uv + t * vec2f(-1.0, -1.0), 0.0).rgb;
  c += textureSampleLevel(source, smp, v.uv + t * vec2f(1.0, -1.0), 0.0).rgb;
  c += textureSampleLevel(source, smp, v.uv + t * vec2f(-1.0, 1.0), 0.0).rgb;
  c += textureSampleLevel(source, smp, v.uv + t * vec2f(1.0, 1.0), 0.0).rgb;
  c /= 8.0;
  if (FIRST) { let l = max(c.r, max(c.g, c.b)); c *= smoothstep(0.75, 2.2, l) / (1.0 + l * 0.08); }
  return vec4f(c, 1.0);
}
@fragment fn up(v: V) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(source));
  var c = vec3f();
  for (var i = 0; i < 9; i++) {
    let o = vec2f(f32(i % 3) - 1.0, f32(i / 3) - 1.0);
    let w = (2.0 - abs(o.x)) * (2.0 - abs(o.y)) / 16.0;
    c += w * textureSampleLevel(source, smp, v.uv + o * t, 0.0).rgb;
  }
  return vec4f(c, 1.0);
}`;

/** Integrate the sunlit part of the mist up to the nearest surface, at quarter resolution.
 * The bloom pyramid filters the spatial dither and spreads the light across neighbouring rays. */
export const shaftsWgsl = (samples: number) => frameWgsl + fullscreenWgsl + /* wgsl */ `
@group(0) @binding(1) var depth: ${samples > 1 ? "texture_depth_multisampled_2d" : "texture_depth_2d"};
@group(0) @binding(2) var terrain: texture_depth_2d;
@group(0) @binding(3) var compare: sampler_comparison;
override STEPS: i32 = 16;
@fragment fn fs(v: V) -> @location(0) vec4f {
  let ndc = v.uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
  let ray = frame.forward.xyz + ndc.x * frame.right.xyz + ndc.y * frame.up.xyz;
  let d = normalize(ray);
  let mu = max(dot(d, frame.sun.xyz), 0.0);
  let z = textureLoad(depth, vec2i(v.uv * vec2f(textureDimensions(depth))), 0);
  let reach = min(58.0, 0.08 * length(ray) / max(z, 0.0001));
  let step = reach / f32(STEPS);
  let jitter = fract(52.9829189 * fract(dot(v.position.xy, vec2f(0.06711056, 0.00583715))));
  let start = frame.world * vec4f(frame.eye.xyz, 1.0);
  let delta = frame.world * vec4f(d * step, 0.0);
  var lit = 0.0;
  for (var i = 0; i < STEPS; i++) {
    let t = f32(i) + jitter;
    let q = start.xyz + delta.xyz * t;
    let edge = max(abs(q.x), abs(q.y));
    let uv = q.xy * vec2f(0.5, -0.5) + 0.5;
    let sun = textureSampleCompareLevel(terrain, compare, uv, q.z);
    let h = max(0.0, frame.eye.y - frame.mirror.x + d.y * t * step);
    lit += sun * (1.0 - smoothstep(0.85, 1.0, edge)) * exp2(-h * 0.16 - t * step * 0.019);
  }
  let phase = 0.16 + 0.83 * pow(mu, 4.0) + 0.65 * pow(mu, 32.0);
  return vec4f(frame.sunColor.rgb * (lit * step * frame.horizon.w * phase * 1.75), 1.0);
}`;

/**
 * Ambient occlusion and contact shadows from the depth of the finished scene, at half size.
 * Red is open sky, green is direct sun past nearby shapes.
 */
export const occlusionWgsl = frameWgsl + fullscreenWgsl + /* wgsl */ `
@group(0) @binding(1) var depth: texture_depth_multisampled_2d;
override TAPS: i32 = 10;
override CONTACT: i32 = 8;
const NEAR = 0.08;

fn at(pixel: vec2f) -> vec3f {
  let size = vec2f(textureDimensions(depth));
  let q = clamp(pixel, vec2f(0.0), size - 1.0);
  let d = textureLoad(depth, vec2i(q), 0);
  let z = NEAR / max(d, 1e-5);
  let p = (q + 0.5) / size * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
  return frame.forward.xyz * z + (frame.right.xyz * p.x + frame.up.xyz * p.y) * z;
}
@fragment fn fs(v: V) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(depth));
  let here = floor(v.uv * size);
  let p = at(here);
  let z = dot(p, frame.forward.xyz);
  if (z > 90.0) { return vec4f(1.0); }
  // The nearer neighbour on each side keeps normals clean along outlines.
  let l = at(here - vec2f(1.0, 0.0)) - p; let r = at(here + vec2f(1.0, 0.0)) - p;
  let u = at(here - vec2f(0.0, 1.0)) - p; let d = at(here + vec2f(0.0, 1.0)) - p;
  let dx = select(r, -l, dot(l, l) < dot(r, r));
  let dy = select(d, -u, dot(u, u) < dot(d, d));
  var n = normalize(cross(dy, dx));
  if (dot(n, p) > 0.0) { n = -n; }
  let noise = fract(52.9829189 * fract(dot(v.position.xy, vec2f(0.06711056, 0.00583715))));
  // Reach grows with distance, from fingers on a shaft to boulders on a bank.
  let reach = clamp(0.16 + z * 0.05, 0.2, 2.2);
  let pixels = min(reach / (z * frame.up.w), size.y * 0.12);
  var hidden = 0.0;
  for (var i = 0; i < TAPS; i++) {
    let k = (f32(i) + 0.5 + noise * 0.5) / f32(TAPS);
    let a = (f32(i) * 2.39996 + noise * 6.2831853);
    let q = at(here + vec2f(cos(a), sin(a)) * pixels * k) - p;
    let len = max(length(q), 1e-4);
    hidden += max(dot(q / len, n) - 0.12, 0.0) * (1.0 - smoothstep(reach * 0.6, reach * 1.5, len));
  }
  let open = pow(clamp(1.0 - hidden * 1.9 / f32(TAPS), 0.0, 1.0), 1.5);

  var sun = 1.0;
  if (CONTACT > 0 && z < 40.0 && dot(n, frame.sun.xyz) > 0.02) {
    let step = clamp(0.03 + z * 0.012, 0.04, 0.26) / f32(CONTACT);
    for (var i = 0; i < CONTACT; i++) {
      let w = p + n * (0.004 + z * 0.0012) + frame.sun.xyz * step * (f32(i) + 0.3 + noise);
      let depthAt = dot(w, frame.forward.xyz);
      if (depthAt < NEAR) { break; }
      let side = vec2f(dot(w, frame.right.xyz) / dot(frame.right.xyz, frame.right.xyz), dot(w, frame.up.xyz) / dot(frame.up.xyz, frame.up.xyz)) / depthAt;
      let seen = dot(at(floor((side * vec2f(0.5, -0.5) + 0.5) * size)), frame.forward.xyz);
      let behind = depthAt - seen;
      if (behind > step * 0.35 && behind < 0.12 + z * 0.02) { sun = 0.0; break; }
    }
  }
  let far = smoothstep(45.0, 90.0, z);
  return vec4f(mix(open, 1.0, far), mix(sun, 1.0, far), 0.0, 1.0);
}`;

/** Removes the dither without letting shade leak across edges. Blue carries distance. */
export const smoothWgsl = frameWgsl + fullscreenWgsl + /* wgsl */ `
@group(0) @binding(1) var depth: texture_depth_multisampled_2d;
@group(0) @binding(2) var source: texture_2d<f32>;
fn away(p: vec2i, scale: vec2f) -> f32 { return 0.08 / max(textureLoad(depth, vec2i((vec2f(p) + 0.5) * scale), 0), 1e-5); }
@fragment fn fs(v: V) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(source));
  let scale = vec2f(textureDimensions(depth)) / vec2f(size);
  let here = vec2i(v.position.xy);
  let z = away(here, scale);
  var sum = vec2f(0.0); var weight = 0.0;
  for (var y = -2; y <= 1; y++) { for (var x = -2; x <= 1; x++) {
    let q = clamp(here + vec2i(x, y), vec2i(0), size - 1);
    let w = exp(-abs(away(q, scale) - z) / (0.02 + z * 0.02));
    sum += textureLoad(source, q, 0).rg * w; weight += w;
  } }
  return vec4f(select(vec2f(1.0), sum / weight, weight > 0.001), 0.0, 1.0);
}`;

export const finishWgsl = frameWgsl + fullscreenWgsl + /* wgsl */ `
@group(0) @binding(1) var scene: texture_2d<f32>;
@group(0) @binding(2) var bloom: texture_2d<f32>;
@group(0) @binding(3) var smp: sampler;
@group(0) @binding(4) var occlusion: texture_2d<f32>;
override BLUR: bool = true;
override TO_SRGB: bool = true;
// The grade each location asks for.
override CONTRAST: f32 = 1.0;
override SATURATION: f32 = 1.0;
override WARMTH: f32 = 0.0;

// AgX: bright colours fade towards white as film does, instead of clipping to a pure hue.
// Matrices and curve fit after Troy Sobotka and Benjamin Wrensch (MIT).
fn curve(scene: vec3f) -> vec3f {
  let into = mat3x3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  let back = mat3x3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  let x = clamp((log2(max(into * scene, vec3f(1e-10))) + 12.47393) / 16.5, vec3f(0.0), vec3f(1.0));
  let x2 = x * x; let x4 = x2 * x2;
  var c = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  // The plain curve is flat on purpose. Each location's look goes on top of it.
  c = pow(max(c, vec3f(0.0)), vec3f(1.32 * CONTRAST)) * 1.06;
  c *= vec3f(1.0 + WARMTH, 1.0, 1.0 - WARMTH);
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  c = back * max(mix(vec3f(l), c, 1.28 * SATURATION), vec3f(0.0));
  return pow(clamp(c, vec3f(0.0), vec3f(1.0)), vec3f(2.2));
}

fn rnd2(p: vec2f) -> vec3f {
  var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}
// A turbulent curtain of air as the lens dips under the broken wave.
fn froth(uv: vec2f, time: f32) -> f32 {
  let lane = rnd2(vec2f(floor(uv.x), 7.0));
  let cell = uv + vec2f(0.0, lane.y * 8.0 + time * (lane.x - 0.5) * 6.0);
  let seed = rnd2(floor(cell));
  let p = fract(cell) - (0.24 + seed.xy * 0.52);
  let r = length(p) / (0.013 + 0.2 * seed.z * seed.z);
  let glint = 1.0 - smoothstep(0.06, 0.39, length(p / (0.013 + 0.2 * seed.z * seed.z) - vec2f(0.19, -0.49)));
  return (1.0 - smoothstep(0.72, 1.0, r)) * (0.1 + 0.66 * smoothstep(0.4, 0.79, r) + 0.82 * glint);
}

// Suspended foam scatters sunlight into moving shafts. Bend the sun ray
// through the free surface (air to water), keeping the beam direction tied
// to the horizon as the camera rolls. At full immersion the remount is hidden.
fn underWater(sceneColor: vec3f, uv: vec2f, aspect: f32, depth: f32) -> vec3f {
  let time = frame.wave.w;
  let pos = uv * vec2f(aspect, 1.0);
  let drift = sin(pos.y * 9.0 + time * 2.0) * 0.014 + sin(pos.y * 24.0 - time * 3.0) * 0.006;
  let small = froth((pos + vec2f(drift, time * 0.24)) * 61.0, time);
  let large = froth((pos + vec2f(-drift, time * 0.47)) * 19.0, time);
  let toSun = -refract(-frame.sun.xyz, vec3f(0,1,0), 0.75);
  let skew = dot(toSun, normalize(frame.right.xyz)) / max(0.45, dot(toSun, normalize(frame.up.xyz)));
  // Blend to a screen-space curtain during the cut between the two cameras.
  let x = pos.x + pos.y * mix(skew, 0.28, depth) + drift;
  let ray = sin(27.0 * x + sin(18.0 * x + time)) * 0.5 + 0.5;
  let shafts = ray * ray * (0.44 + 0.56 * sin(x * 52.0 - time * 1.3));
  let light = (1.0 - uv.y) * (1.0 - uv.y) * (0.62 + 0.35 * shafts);
  let through = exp(-vec3f(3.8, 1.7, 1.3) * depth) * (1.0 - depth);
  let water = mix(vec3f(0.003, 0.028, 0.049), vec3f(0.031, 0.34, 0.49), light);
  let foam = (frame.ambient.rgb + frame.sunColor.rgb * vec3f(0.013, 0.05, 0.085)) * (0.33 * small + 0.57 * large);
  return mix(water, sceneColor, through) + (foam + frame.sunColor.rgb * vec3f(0.003, 0.01, 0.013) * shafts * light) * depth;
}

/** Water on the lens. Returns refraction offset, glass coverage and glint. */
fn drops(uv: vec2f, aspect: f32, size: f32, amount: f32, seed: f32, light: vec2f) -> vec4f {
  var p = uv * vec2f(aspect, 1.0) * size;
  // Drops creep down the glass, each at its own pace.
  let lane = rnd2(vec2f(floor(p.x), seed));
  p.y -= frame.wave.w * (0.04 + 0.5 * lane.z * lane.z) + lane.x * 7.0;
  let cell = floor(p);
  let r = rnd2(cell + seed * 17.0);
  if (r.z > amount) { return vec4f(0.0); }
  let radius = mix(0.09, 0.3, r.y * r.y);
  let o = (fract(p) - mix(vec2f(radius), vec2f(1.0 - radius), r.xy)) / radius * vec2f(1.0, 0.82);
  let d = dot(o, o);
  if (d > 1.0) { return vec4f(0.0); }
  // Each bead catches a pin of light and a softer arc on the opposite rim.
  let glint = smoothstep(0.29, 0.05, length(o - 0.5 * light)) + 0.4 * smoothstep(0.58, 0.91, d) * max(-dot(o, light), 0.0);
  let coverage = smoothstep(1.0, 0.64, d) * smoothstep(0.0, 0.12, amount - r.z);
  return vec4f(-o / vec2f(aspect, 1.0) * radius / size * (0.74 + 2.5 * d), coverage, glint);
}

@fragment fn fs(v: V) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(scene));
  let aspect = t.y / t.x;
  var uv = v.uv;
  var glass = 0.0;
  var glint = 0.0;
  let wet = frame.forward.w;
  let depth = frame.ambient.w;
  if (depth > 0.0) {
    let phase = vec2f(uv.x * aspect, uv.y) * vec2f(9.0, 14.0) + frame.wave.w * vec2f(2.1, -3.8);
    let refraction = sin(phase.yx + 0.54 * sin(phase * 1.7)) + 0.28 * sin(phase.yx * 3.4);
    uv = clamp(uv + refraction * depth * 0.027 / vec2f(aspect, 1.0), vec2f(0.002), vec2f(0.998));
  }
  if (wet > 0.01 && depth < 0.95) {
    let sun = vec2f(dot(frame.sun.xyz, frame.right.xyz) / aspect, -dot(frame.sun.xyz, frame.up.xyz));
    let light = sun / max(length(sun), 0.04);
    let a = drops(uv, aspect, 9.0, wet * 0.55, 1.0, light);
    let b = drops(uv, aspect, 21.0, wet * 0.4, 2.0, light);
    let drop = select(b, a, a.z > 0.0);
    // Keep the landing and the next turn visible through the middle of the lens.
    glass = drop.z * smoothstep(0.18, 0.47, length((uv - vec2f(0.45, 0.59)) * vec2f(aspect, 1.0)));
    glint = drop.w * glass;
    uv = clamp(uv + drop.xy * glass * 1.15, vec2f(0.002), vec2f(0.998));
  }
  var c0 = textureSampleLevel(scene, smp, uv, 0.0).rgb;
  // Speed: the edges of the picture streak away from the point the rider is heading for. The rider stays sharp.
  var crisp = 0.45;
  let rush = clamp((frame.board.w - 9.0) / 9.0, 0.0, 1.0);
  if (BLUR && rush > 0.01) {
    let q = frame.viewProj * vec4f(sin(frame.mirror.w), 0.0, cos(frame.mirror.w), 0.0);
    let b = frame.viewProj * vec4f(frame.board.xyz, 1.0);
    // Looking back, the picture streaks towards the point being left behind.
    let way = q.xy / (select(-1.0, 1.0, q.w >= 0.0) * max(abs(q.w), 0.35)) * vec2f(0.5, -0.5) + 0.5;
    let body = (uv - (b.xy / max(b.w, 0.1) * vec2f(0.5, -0.5) + 0.5)) * vec2f(aspect, 1.0) * max(b.w, 0.1) * length(frame.up.xyz);
    var streak = uv - clamp(way, vec2f(-1.0), vec2f(2.0));
    streak *= 0.022 * rush * smoothstep(0.3, 0.95, length((uv - 0.5) * vec2f(min(aspect, 1.6), 1.0)) * 1.25) * smoothstep(0.62, 1.15, length(body));
    if (dot(streak, streak) > dot(t, t)) {
      let jitter = fract(52.9829189 * fract(dot(v.position.xy, vec2f(0.06711056, 0.00583715))));
      for (var i = 1; i < 9; i++) { c0 += textureSampleLevel(scene, smp, uv - streak * (f32(i) - jitter) / 8.0, 0.0).rgb; }
      c0 /= 9.0;
      crisp = 0.0;
    }
  }
  let around = (textureSampleLevel(scene, smp, uv + vec2f(t.x, 0.0), 0.0).rgb + textureSampleLevel(scene, smp, uv - vec2f(t.x, 0.0), 0.0).rgb
    + textureSampleLevel(scene, smp, uv + vec2f(0.0, t.y), 0.0).rgb + textureSampleLevel(scene, smp, uv - vec2f(0.0, t.y), 0.0).rgb) * 0.25;
  // Recover the edges that drawing below screen resolution softens, without ringing on highlights.
  var c = max(c0 + clamp((c0 - around) * crisp, -c0 * 0.25, c0 * 0.25 + 0.02), vec3f(0.0));
  // Creases and contacts. Lit foam and sky scatter their own light, so bright pixels keep more of it.
  let shade = textureSampleLevel(occlusion, smp, uv, 0.0).rg;
  let bright = smoothstep(0.35, 2.4, dot(c, vec3f(0.2126, 0.7152, 0.0722)));
  c *= mix(shade.r * mix(vec3f(0.5, 0.56, 0.66), vec3f(1.0), shade.g), vec3f(1.0), bright * 0.72);
  c += textureSampleLevel(bloom, smp, v.uv, 0.0).rgb * 0.095;
  c = c * (1.0 - 0.10 * glass) + (frame.ambient.rgb * 0.35 + frame.sunColor.rgb * 0.022) * glint;
  if (depth > 0.0) { c = underWater(c, v.uv, aspect, depth); }
  let q = v.uv - 0.5;
  c *= (1.0 - dot(q, q) * 0.42) * frame.eye.w;
  c = curve(c);
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  // Warm highlights, cool shadows.
  c = mix(c * vec3f(0.97, 1.0, 1.045), c * vec3f(1.03, 1.0, 0.96), smoothstep(0.15, 0.85, l));
  if (TO_SRGB) { c = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }
  let n = fract(sin(dot(v.position.xy, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5;
  return vec4f(c + n / 200.0, 1.0);
}`;
