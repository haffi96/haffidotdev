/**
 * Spray without simulation state. Each puff works out where it is from its birth time alone, so any moment can be
 * drawn on its own, paused or replayed.
 */
import { frameWgsl } from "../gpu/device.ts";
import { particlesWgsl } from "../gpu/particles.wgsl.ts";
import { breakerWgsl } from "../surface/breaker.wgsl.ts";
import { CREST, TIP, TROUGH } from "../surface/profile.ts";

/** Floats per puff. */
export const PUFF = 12;

export const puffsWgsl = frameWgsl + particlesWgsl + breakerWgsl(0, 1) + /* wgsl */ `
struct Puff { at: vec4f, tint: vec4f, turn: vec4f }
@group(0) @binding(2) var<storage, read_write> puffs: array<Puff>;

fn rnd(n: f32, k: f32) -> f32 { return fract(sin(n * 12.9898 + k * 78.233) * 43758.5453); }

@compute @workgroup_size(64) fn blow(@builtin(global_invocation_id) which: vec3u) {
  if (which.x >= arrayLength(&puffs)) { return; }
  let id = f32(which.x);
  let kind = rnd(id, 1.0);
  let fraction = rnd(id, 8.0);
  let drop = fraction < 0.43;
  let shred = fraction >= 0.43 && fraction < 0.67;
  let life = mix(0.82, 1.78, rnd(id, 2.0)) * select(1.0, 0.68, drop);
  let clock = frame.wave.w / life + rnd(id, 3.0);
  let cycle = floor(clock);
  let age = (clock - cycle) * life;
  let k = age / life;
  let n = id + cycle * 17.31;
  let frontThen = frame.wave.x - age * frame.sunColor.w;

  var phase = 0.0; var u = 0.0; var speed = vec3f(); var size = 0.0; var drag = 1.0; var alpha = 0.0;
  let r4 = rnd(n, 4.0); let r5 = rnd(n, 5.0); let r6 = rnd(n, 6.0); let r7 = rnd(n, 7.0);
  let crest = kind < 0.3;
  let lip = kind >= 0.3 && kind < 0.47;
  let impact = kind >= 0.47 && kind < 0.78;
  if (crest) {
    phase = mix(-1.2, 0.5, r4); u = ${CREST}.0 + mix(-9.0, 1.0, r5);
    speed = vec3f((r6 - 0.5) * 2.0, 1.5 + r7 * 4.5, -0.7 - r6 * 4.5); size = 0.36 + r7 * 0.94; drag = 1.5; alpha = 0.18;
  } else if (lip) {
    // Droplets peel off the free edge, initially following its downward arc.
    phase = mix(0.09, 0.94, r4); u = ${TIP}.0;
    speed = vec3f((r6 - 0.5) * 1.8, 0.6 - 12.0 * phase + r7 * 1.8, 5.0 + r5 * 3.0); size = 0.19 + r7 * 0.42; drag = 0.7; alpha = 0.36;
  } else if (impact) {
    // The falling lip buries itself. Eject spray from the receiving water,
    // where the impact first throws a high fan then a low, broad roller.
    phase = mix(1.03, 2.2, r4 * r4); u = ${TROUGH}.0 - 4.0 * r5;
    let jet = 1.0 - smoothstep(1.03, 1.56, phase);
    let burst = 0.8 + 0.2 * sin(frontThen * 1.85);
    speed = vec3f((r6 - 0.45) * 5.0, 2.6 + r7 * (4.6 + 7.5 * jet) * burst, 2.0 + r5 * (8.0 - 4.5 * jet));
    size = 0.37 + r7 * 1.35; drag = 1.1; alpha = 0.5;
  } else {
    phase = mix(1.9, 7.0, r4); u = mix(${TIP}.0, ${CREST + 5}.0, r5);
    speed = vec3f((r6 - 0.5) * 3.0, 2.0 + r7 * 4.5, (r5 - 0.3) * 4.0); size = 0.8 + r7 * 2.1; drag = 1.0; alpha = 0.3;
  }
  var x = frontThen - phase / frame.wave.z;
  if (impact) {
    // Follow meanders along the crest so the jet doesn't fire into empty air.
    x += (wavePhase(x, frontThen).x - phase) / frame.wave.z;
  }
  let start = sheetAtTime(x, u, frontThen, frame.wave.w - age);
  // Linear air drag with gravity. Large drops retain momentum longer than mist.
  drag *= select(1.0, 0.42, drop);
  let wind = vec3f(0.0, 0.0, -frame.wave.y * select(0.42, 0.06, impact || lip));
  let particle = ballistic(start.position, speed, age, wind, vec3f(0.0, -9.81, 0.0), drag);
  let p = particle.position;
  let radius = select(select(size * (0.32 + 1.17 * sqrt(k)), 0.047 + r5 * 0.145, shred),
    0.004 + select(0.014, 0.021, lip || impact) * r6 * r6 * r6, drop);
  let axis = streakAxis(particle.velocity, normalize(frame.right.xyz), normalize(frame.up.xyz), radius, select(select(0.049, 0.027, shred), 0.007, drop));
  let gain = 3600.0 / f32(arrayLength(&puffs));
  alpha = clamp(select(select(alpha, 0.62, shred) * gain, 0.78, drop), 0.0, 1.0);
  let toEye = frame.eye.xyz - p;
  let dist = length(toEye);
  let fade = smoothstep(0.0, 0.08, k) * pow(1.0 - k, 1.4) * smoothstep(radius * 2.0 + 0.45, radius * 4.0 + 3.8, dist) * (1.0 - smoothstep(260.0, 420.0, dist));
  let back = pow(max(dot(-toEye / dist, frame.sun.xyz), 0.0), 5.0);
  let light = mix(0.35, 1.0, smoothstep(0.0, 5.0, p.y));
  let exposed = mix(0.48, 1.0, max(start.light.y, smoothstep(0.0, 1.6, p.y - start.position.y)));
  let lit = frame.ambient.rgb * (0.42 + 0.44 * exposed) + frame.sunColor.rgb * (0.075 + 0.37 * back) * light * exposed * select(1.0, 2.3, drop);
  puffs[which.x] = Puff(vec4f(p, radius), vec4f(lit, alpha * fade * smoothstep(0.6, 1.0, frame.ocean.z)), vec4f(axis, rnd(n, 10.0) + age * 0.03, select(select(0.0, -1.0, shred), 1.0, drop)));
}`;

export const sprayWgsl = frameWgsl + /* wgsl */ `
@group(0) @binding(2) var linearRepeat: sampler;
@group(0) @binding(4) var foamMap: texture_2d<f32>;
struct Out {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) tint: vec4f,
  @location(2) seed: vec2f,
}
@vertex fn vs(@builtin(vertex_index) vertex: u32, @location(0) at: vec4f, @location(1) tint: vec4f, @location(2) turn: vec4f) -> Out {
  let corner = vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0;
  let c = turn.xy * corner.x + normalize(vec2f(-turn.y, turn.x)) * at.w * corner.y;
  let world = at.xyz + normalize(frame.right.xyz) * c.x + normalize(frame.up.xyz) * c.y;
  var o = Out(frame.viewProj * vec4f(world, 1.0), corner, tint, turn.zw);
  if (tint.a < 0.004) { o.clip = vec4f(2.0, 2.0, 2.0, 1.0); }
  return o;
}

@fragment fn fs(v: Out) -> @location(0) vec4f {
  let r = length(v.uv);
  // Beads are 1, mist 0. Shreds of water, -1, tear into lace so that they never read as discs.
  let bead = max(v.seed.y, 0.0); let shred = max(-v.seed.y, 0.0);
  let t = textureSample(foamMap, linearRepeat, v.uv * mix(0.11, 0.34, shred) + v.seed.x);
  let d = textureSample(foamMap, linearRepeat, v.uv * mix(0.3, 0.8, shred) + v.seed.x * 1.7);
  let body = clamp((1.0 - r) * 1.7 - (1.0 - t.w) * mix(1.05, 1.5, shred) - (1.0 - d.y) * mix(0.5, 0.95, shred), 0.0, 1.0);
  let a = mix(smoothstep(0.0, 0.62, body), smoothstep(1.0, 0.24, r), bead) * v.tint.a;
  let rim = smoothstep(0.62, 0.95, r) * max(0.0, v.uv.y);
  let dazzle = smoothstep(0.45, 0.0, length(v.uv - vec2f(-0.14, 0.32)));
  let sparkle = mix(0.76 + 0.46 * t.w, 0.78 + 1.9 * dazzle + rim, bead);
  return vec4f(v.tint.rgb * a * sparkle, a);
}`;
