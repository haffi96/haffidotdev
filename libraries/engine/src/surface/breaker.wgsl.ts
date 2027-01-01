import { COLUMNS, PHASE_MAX, PHASE_MIN, ROWS } from "./profile.ts";
import { RAGGED, SHOULDER, SWELL } from "./breaker.ts";

const f = (x: number) => (Number.isInteger(x) ? x + ".0" : String(x));

/** The GPU twin of `Breaker.evaluate`. Expects `frame.wave` = (front, celerity, 1 / phase length, time). */
export const breakerWgsl = (group: number, binding: number) => /* wgsl */ `
struct ProfileCell { shape: vec4f, light: vec4f }
@group(${group}) @binding(${binding}) var<storage, read> profile: array<ProfileCell>;

struct Sheet {
  position: vec3f,
  normal: vec3f,
  up: vec3f,
  material: vec2f,
  shape: vec4f,
  light: vec4f,
  phase: f32,
}

fn wavePhase(x: f32, front: f32) -> vec2f {
  var p = vec2f((front - x) * frame.wave.z, -frame.wave.z);
  ${RAGGED.map(([k, a, o]) => `p += ${f(a)} * vec2f(sin(${f(k)} * x + ${f(o)}), ${f(k)} * cos(${f(k)} * x + ${f(o)}));`).join("\n  ")}
  return p;
}

fn splineValue(t: f32) -> vec4f {
  let s = 1.0 - t;
  return vec4f(s * s * s, 3.0 * t * t * t - 6.0 * t * t + 4.0, 3.0 * s * s * s - 6.0 * s * s + 4.0, t * t * t) / 6.0;
}
fn splineSlope(t: f32) -> vec4f {
  let s = 1.0 - t;
  return vec4f(-s * s, 3.0 * t * t - 4.0 * t, -3.0 * s * s + 4.0 * s, t * t) * 0.5;
}

// A particle keeps its original launch point as the wave travels on.
fn sheetAtTime(x: f32, u: f32, front: f32, time: f32) -> Sheet {
  let phase = wavePhase(x, front);
  let fr = clamp((phase.x - ${f(PHASE_MIN)}) / ${f(PHASE_MAX - PHASE_MIN)}, 0.0, 1.0) * ${f(ROWS - 1)};
  let fu = clamp(u, 0.0, ${f(COLUMNS - 1)});
  let r0 = min(i32(fr), ${ROWS - 2});
  let c0 = min(i32(fu), ${COLUMNS - 2});
  let rv = splineValue(fr - f32(r0));
  let cv = splineValue(fu - f32(c0));
  let inside = select(0.0, ${f((ROWS - 1) / (PHASE_MAX - PHASE_MIN))}, phase.x > ${f(PHASE_MIN)} && phase.x < ${f(PHASE_MAX)});
  let rs = splineSlope(fr - f32(r0)) * inside;
  let cs = splineSlope(fu - f32(c0));
  var v = vec4f(); var vu = vec4f(); var vp = vec4f();
  var l = vec4f(); var lu = 0.0; var lp = 0.0;
  for (var i = 0; i < 4; i++) {
    let row = clamp(r0 + i - 1, 0, ${ROWS - 1}) * ${COLUMNS};
    for (var j = 0; j < 4; j++) {
      let cell = profile[row + clamp(c0 + j - 1, 0, ${COLUMNS - 1})];
      let w = rv[i] * cv[j];
      let wu = rv[i] * cs[j];
      let wp = rs[i] * cv[j];
      v += w * cell.shape; vu += wu * cell.shape; vp += wp * cell.shape;
      l += w * cell.light; lu += wu * cell.light.w; lp += wp * cell.light.w;
    }
  }
  let away = (front - x) / ${f(SHOULDER)};
  let amp = 1.0 / (1.0 + away * away);
  let ampX = 2.0 * away / ${f(SHOULDER)} * amp * amp;
  let m = v.z + frame.wave.y * time;
  var h = vec3f();
  ${SWELL.map(([kx, km, a, w]) => `{ let s = ${f(kx)} * x + ${f(km)} * m - ${f(w)} * time; h += ${f(a)} * vec3f(sin(s), ${f(kx)} * cos(s), ${f(km)} * cos(s)); }`).join("\n  ")}
  let tu = vec3f(0.0, vu.y * amp + h.z * vu.z * l.w + h.x * lu, vu.x);
  let tx = vec3f(1.0, vp.y * phase.y * amp + v.y * ampX + (h.y + h.z * vp.z * phase.y) * l.w + h.x * lp * phase.y, vp.x * phase.y);
  var out: Sheet;
  out.position = vec3f(x, v.y * amp + h.x * l.w, v.x);
  out.normal = normalize(cross(tx, tu));
  out.up = normalize(tu);
  out.material = vec2f(x, m);
  out.shape = v;
  out.light = l;
  out.phase = phase.x;
  return out;
}

fn sheetAt(x: f32, u: f32) -> Sheet {
  return sheetAtTime(x, u, frame.wave.x, frame.wave.w);
}
`;
