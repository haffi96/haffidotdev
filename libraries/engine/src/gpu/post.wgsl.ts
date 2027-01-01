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

/** Shafts of light: brightness smeared away from where the sun stands on screen. */
export const shaftsWgsl = frameWgsl + fullscreenWgsl + /* wgsl */ `
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@fragment fn fs(v: V) -> @location(0) vec4f {
  let s = frame.viewProj * vec4f(frame.sun.xyz, 0.0);
  let ahead = dot(normalize(frame.forward.xyz), frame.sun.xyz);
  if (s.w <= 0.0 || ahead < 0.15) { return vec4f(0.0); }
  let sun = s.xy / s.w * vec2f(0.5, -0.5) + 0.5;
  let path = (sun - v.uv) * 0.9;
  let jitter = fract(sin(dot(v.position.xy, vec2f(12.9898, 78.233))) * 43758.5453);
  var c = vec3f(0.0); var w = 1.0;
  for (var i = 0; i < 14; i++) {
    let uv = v.uv + path * (f32(i) + jitter) / 14.0;
    if (all(uv > vec2f(0.0)) && all(uv < vec2f(1.0))) { c += min(textureSampleLevel(source, smp, uv, 0.0).rgb, vec3f(8.0)) * w; }
    w *= 0.93;
  }
  // Fades out as the sun leaves the picture, so that nothing pops.
  let off = max(abs(sun.x - 0.5), abs(sun.y - 0.5));
  return vec4f(c / 14.0 * 0.55 * smoothstep(1.1, 0.45, off) * smoothstep(0.15, 0.5, ahead), 1.0);
}`;

export const finishWgsl = frameWgsl + fullscreenWgsl + /* wgsl */ `
@group(0) @binding(1) var scene: texture_2d<f32>;
@group(0) @binding(2) var bloom: texture_2d<f32>;
@group(0) @binding(3) var smp: sampler;
override TO_SRGB: bool = true;

fn curve(x: vec3f) -> vec3f { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0)); }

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
  let rush = clamp((frame.board.w - 9.0) / 9.0, 0.0, 1.0);
  if (rush > 0.01) {
    let q = frame.viewProj * vec4f(1.0, 0.0, 0.0, 0.0);
    let b = frame.viewProj * vec4f(frame.board.xyz, 1.0);
    let way = q.xy / select(q.w, 1e-3, abs(q.w) < 1e-3) * vec2f(0.5, -0.5) + 0.5;
    let body = (uv - (b.xy / max(b.w, 0.1) * vec2f(0.5, -0.5) + 0.5)) * vec2f(aspect, 1.0) * max(b.w, 0.1) * length(frame.up.xyz);
    var streak = uv - clamp(way, vec2f(-1.0), vec2f(2.0));
    streak *= 0.032 * rush * smoothstep(0.3, 0.95, length((uv - 0.5) * vec2f(min(aspect, 1.6), 1.0)) * 1.25) * smoothstep(0.62, 1.15, length(body));
    if (dot(streak, streak) > dot(t, t)) {
      let jitter = fract(sin(dot(v.position.xy, vec2f(12.9898, 78.233))) * 43758.5453);
      for (var i = 1; i < 6; i++) { c0 += textureSampleLevel(scene, smp, uv - streak * (f32(i) - jitter) / 5.0, 0.0).rgb; }
      c0 /= 6.0;
    }
  }
  let around = (textureSampleLevel(scene, smp, uv + vec2f(t.x, 0.0), 0.0).rgb + textureSampleLevel(scene, smp, uv - vec2f(t.x, 0.0), 0.0).rgb
    + textureSampleLevel(scene, smp, uv + vec2f(0.0, t.y), 0.0).rgb + textureSampleLevel(scene, smp, uv - vec2f(0.0, t.y), 0.0).rgb) * 0.25;
  // Recover the edges that drawing below screen resolution softens, without ringing on highlights.
  var c = max(c0 + clamp((c0 - around) * 0.45, -c0 * 0.25, c0 * 0.25 + 0.02), vec3f(0.0));
  c += textureSampleLevel(bloom, smp, v.uv, 0.0).rgb * 0.095;
  c = c * (1.0 - 0.10 * glass) + (frame.ambient.rgb * 0.35 + frame.sunColor.rgb * 0.022) * glint;
  if (depth > 0.0) { c = underWater(c, v.uv, aspect, depth); }
  let q = v.uv - 0.5;
  c *= (1.0 - dot(q, q) * 0.42) * frame.eye.w;
  c = curve(c * vec3f(1.03, 1.0, 0.985));
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  c = max(mix(vec3f(l), c, 1.14), vec3f(0.0));
  // Warm highlights, cool shadows.
  c = mix(c * vec3f(0.97, 1.0, 1.045), c * vec3f(1.03, 1.0, 0.96), smoothstep(0.15, 0.85, l));
  if (TO_SRGB) { c = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }
  let n = fract(sin(dot(v.position.xy, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5;
  return vec4f(c + n / 200.0, 1.0);
}`;
