import { sunlightWgsl, materialWgsl } from "../gpu/light.wgsl.ts";
/** Draws a rider and the board under them, skinned on the GPU. */
import { frameWgsl, skyLookupWgsl } from "../gpu/device.ts";
import type { Actor, ActorContext } from "../renderer.ts";
import type { Quat, Vec3 } from "../math.ts";
import { boardMesh } from "./board.ts";
import { jointIndex, JOINTS, Pose, skeletonFor } from "./skeleton.ts";
import type { Character } from "./cast.ts";
import { BOARDS, DEFAULT_GEAR, OUTFITS, palette, type Gear } from "./gear.ts";
import { BROW, edgesWgsl, EYE, EYE_RADIUS, FACE, HAIR, LID, OUTFIT, PART } from "./landmarks.ts";
import type { RiderMesh } from "./sculpt.ts";
import { KIND, POINTS, PRECISION, type Strands } from "./strands.ts";

const BONES = JOINTS.length + 1;
/** Half width of a strand whose look says 1, metres. */
const WIDEST = 0.00093;
const FLOATS = BONES * 8 + 11 * 4;

const skinWgsl = /* wgsl */ `
struct Bones {
  q: array<vec4f, ${BONES * 2}>,
  light: vec4f,  // sky, sun, wetness, ghost
  build: vec4f,  // height, extra shoulder width, outfit cut, clipped hairline
  face: vec4f,   // lips, brow hair, stubble, lashes
  skin: vec4f,   // colour, freckles
  hair: vec4f, tips: vec4f, iris: vec4f, main: vec4f, second: vec4f, trim: vec4f, board: vec4f,
}
@group(0) @binding(1) var<storage, read> bones: Bones;
struct In {
  @location(0) position: vec3f,
  @location(1) normal: vec4f,
  @location(2) joints: vec4u,
  @location(3) weights: vec4f,
  @location(4) paint: vec4u,
}
struct Posed { position: vec3f, normal: vec3f, turn: vec4f }
// Hair, brows and lashes: a ribbon round each strand, always turned to whoever is looking.
struct Hair {
  @location(0) position: vec3f,
  @location(1) normal: vec4f,   // and light reaching it
  @location(2) tangent: vec4f,  // and which edge of the ribbon
  @location(3) joints: vec4u,
  @location(4) weights: vec4f,
  @location(5) look: vec4f,     // kind, random, width, way along
}
fn flutter(v: In) -> vec3f {
  if (v.paint.x != 0u) { return v.position; }
  let p = v.position / bones.build.x;
  let hem = select(${OUTFIT.springsuit.hem}, ${OUTFIT.boardshorts.hem}, bones.build.z > .5);
  let band = smoothstep(.072, .006, abs(p.y-hem)) * smoothstep(.26,.18,abs(p.x));
  let ripple = sin(p.x*72. + p.z*47. + frame.wave.w*11.) + .5*sin(p.y*90. - frame.wave.w*17.);
  return v.position + v.normal.xyz * band * ripple * select(.0015,.005,bones.build.z>.5) * frame.optics.y;
}
fn turn(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
// Blending dual quaternions keeps elbows and knees from collapsing the way blended matrices do.
fn posed(joints: vec4u, weights: vec4f, position: vec3f, normal: vec3f) -> Posed {
  let first = bones.q[joints.x * 2u];
  var r = vec4f(); var d = vec4f();
  for (var i = 0; i < 4; i++) {
    let j = joints[i] * 2u;
    let w = weights[i] * select(-1.0, 1.0, dot(first, bones.q[j]) >= 0.0);
    r += bones.q[j] * w; d += bones.q[j + 1u] * w;
  }
  let l = 1.0 / length(r);
  r *= l; d *= l;
  let t = 2.0 * (r.w * d.xyz - d.w * r.xyz + cross(r.xyz, d.xyz));
  return Posed(turn(r, position) + t, turn(r, normal), r);
}
`;

const shadowWgsl = frameWgsl + skinWgsl + /* wgsl */ `
@vertex fn vs(v: In) -> @builtin(position) vec4f { return frame.shadow * vec4f(posed(v.joints, v.weights, flutter(v), v.normal.xyz).position, 1.0); }
@vertex fn hair(v: Hair) -> @builtin(position) vec4f {
  let p = posed(v.joints, v.weights, v.position, v.normal.xyz);
  let side = normalize(cross(turn(p.turn, v.tangent.xyz), frame.sun.xyz) + vec3f(1e-5));
  return frame.shadow * vec4f(p.position + side * v.tangent.w * max(v.look.z * ${WIDEST}, 0.0006), 1.0);
}`;

const f = (n: number) => n.toFixed(5);
const v = (p: readonly number[]) => `vec3f(${p.map(f).join(", ")})`;

const riderWgsl = frameWgsl + sunlightWgsl + materialWgsl + skinWgsl + /* wgsl */ `
@group(0) @binding(2) var skyMap: texture_2d<f32>;
@group(0) @binding(3) var skySampler: sampler;
@group(0) @binding(4) var shadowMap: texture_depth_2d;
@group(0) @binding(5) var shadowSampler: sampler_comparison;
` + skyLookupWgsl + /* wgsl */ `
struct Out {
  @builtin(position) clip: vec4f,
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) bind: vec3f,
  @location(3) @interpolate(flat) part: u32,
  @location(4) open: f32,
  @location(5) bindNormal: vec3f,
  @location(6) grain: vec3f,
}

struct Flow { along: vec3f, angle: f32, far: f32 }
// Hair runs away from one point on the head, then down the ponytail.
fn hairFlow(p: vec3f) -> Flow {
  if (bones.hair.w > 0.5 && p.z < -0.105) {
    let r = p - ${v(HAIR.knot)};
    return Flow(normalize(vec3f(-r.z, 0.001, r.x)), atan2(r.y, length(r.xz)), r.z * 20.0);
  }
  if (bones.build.w < 0.5 && p.z < -0.112) {
    const T = array<vec3f, 4>(${HAIR.tail.map(v).join(", ")});
    var best = Flow(vec3f(0.0, -1.0, 0.0), 0.0, 0.0); var least = 1e9;
    for (var i = 0; i < 3; i++) {
      let ab = T[i + 1] - T[i];
      let t = clamp(dot(p - T[i], ab) / dot(ab, ab), 0.0, 1.0);
      let o = p - T[i] - ab * t;
      if (dot(o, o) < least) {
        least = dot(o, o); let d = normalize(ab);
        best = Flow(d, atan2(o.x, o.y * -d.z + o.z * d.y), 2.0 + f32(i) + t);
      }
    }
    return best;
  }
  let D = select(${v(HAIR.pole.ponytail)}, ${v(HAIR.pole.crop)}, bones.build.w > 0.5);
  let r = normalize(p - ${v(HAIR.centre)});
  let X = normalize(cross(vec3f(0.0, 1.0, 0.0), D));
  let c = dot(r, D);
  return Flow(normalize(D - r * c + vec3f(1e-5)), atan2(dot(r, X), dot(r, cross(D, X))), c);
}
// Both lids and their lashes follow the eyeball. The wave clock makes blinks
// reproducible when replaying a shot. The lids close faster than they reopen.
fn blink(position: vec3f) -> vec3f {
  let phase = fract(frame.wave.w / 8.4) * 8.4;
  let t = phase - select(2.0, 5.2, phase > 4.0);
  if (t < 0.0 || t > 0.26) { return position; }
  let p = position / bones.build.x;
  let x = abs(p.x) - ${f(EYE[0])};
  let y = p.y - ${f(EYE[1])};
  if (abs(x) > ${f(LID.half)} || abs(y) > 0.021 || p.z < 0.065) { return position; }
  let close = smoothstep(0.0, 0.082, t) * (1.0 - smoothstep(0.109, 0.26, t));
  let edgeY = lidEdges(x);
  let top = y > (edgeY.x + edgeY.y) * 0.5;
  let margin = abs(y - select(edgeY.y, edgeY.x, top));
  let weight = (1.0 - smoothstep(0.003, 0.015, margin)) * smoothstep(0.065, 0.073, p.z);
  let shift = close * weight * (edgeY.x - edgeY.y) * select(0.225, -0.83, top);
  let arc = (y * y - (y + shift) * (y + shift)) / (2.0 * ${f(EYE_RADIUS)});
  return position + vec3f(0.0, shift, arc) * bones.build.x;
}
@vertex fn vs(v: In) -> Out {
  var bind = flutter(v);
  if (v.paint.x == 1u) { bind = blink(bind); }
  let p = posed(v.joints, v.weights, bind, v.normal.xyz);
  var o: Out;
  o.clip = frame.viewProj * vec4f(p.position, 1.0);
  // Board paint uses the same metre coordinates regardless of the rider's height.
  o.position = p.position; o.normal = p.normal; o.bind = v.position / select(bones.build.x, 1.0, v.paint.x == 6u); o.part = v.paint.x;
  o.open = f32(v.paint.y) / 255.0; o.bindNormal = v.normal.xyz;
  o.grain = vec3f(0.0);
  if (v.paint.x == 2u) { o.grain = turn(p.turn, hairFlow(o.bind).along); }
  return o;
}
struct Lock {
  @builtin(position) clip: vec4f,
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) grain: vec3f,
  @location(3) look: vec4f,   // across, along, random, light
  @location(4) @interpolate(flat) kind: u32,
  @location(5) cover: vec2f,  // share of the ribbon that is hair, how many pixels wide it is
  @location(6) light: vec4f,  // everything but the shine, and how much sun reaches it
}
/** Light on a hair, worked out at its points: strands overlap too often to do this for every pixel. */
fn strandLight(position: vec3f, N: vec3f, open: f32) -> vec4f {
  let V = normalize(frame.eye.xyz - position); let L = frame.sun.xyz;
  let skyVis = bones.light.x; let sunVis = bones.light.y;
  let nl = dot(N, L); let nv = max(dot(N, V), 0.0);
  let shadow = shadowAt(position, N, true) * sunlight(position) * sunVis;
  let sun = frame.sunColor.rgb * 0.3 * max((nl + 0.3) / 1.3, 0.0) * shadow * (0.56 + 0.44 * open);
  let water = mix(vec3f(0.03, 0.2, 0.24), vec3f(0.05, 0.3, 0.34), sunVis) * (0.5 + 0.5 * skyVis);
  let hemi = mix(water, frame.ambient.rgb * (0.25 + 0.75 * skyVis), N.y * 0.5 + 0.5);
  let sea = step(0.01, frame.wave.y);
  let glow = frame.sunColor.rgb * vec3f(0.012, 0.062, 0.058) * sea * (0.35 + 0.65 * clamp(0.3 - N.z * 0.7, 0.0, 1.0)) * (1.0 - 0.45 * sunVis);
  let fill = (frame.ambient.rgb * 0.24 + frame.sunColor.rgb * vec3f(0.036, 0.03, 0.026)) * sea * (0.35 + 0.65 * nv);
  let warm = frame.horizon.rgb * 0.24 * pow(clamp(dot(N, normalize(vec3f(L.x, 0.1, L.z))) * 0.5 + 0.5, 0.0, 1.0), 2.0) * skyVis;
  let behind = pow(clamp(dot(-V, L), 0.0, 1.0), 3.0) * (1.0 - nv);
  let rim = pow(1.0 - nv, 3.0) * clamp(nl * 0.7 + 0.5, 0.0, 1.0) * clamp(dot(-V, L) + 0.35, 0.0, 1.0) * shadow;
  let light = (sun + (hemi * 0.92 + warm + glow + fill) * open * open * vec3f(1.12, 0.98, 0.9)) * mix(vec3f(1.0), vec3f(0.74, 0.76, 0.79), bones.light.z)
    + frame.sunColor.rgb * (vec3f(0.45, 0.234, 0.135) * behind * sunVis + 0.4 * rim);
  return vec4f(light, shadow * smoothstep(-0.2, 0.45, nl) * (0.3 + 0.7 * open));
}
@vertex fn hair(v: Hair) -> Lock {
  var bind = v.position;
  if (u32(round(v.look.x * 255.0)) == 2u) { bind = blink(bind); }
  let p = posed(v.joints, v.weights, bind, v.normal.xyz);
  let away = frame.eye.xyz - p.position;
  let T = normalize(turn(p.turn, v.tangent.xyz));
  let side = normalize(cross(T, away) + vec3f(1e-6));
  let along = v.look.w;
  let kind = u32(round(v.look.x * 255.0));
  // Thin at the tip, and at the root where new growth is fine.
  let taper = select(select(1.0 - along * along * 0.8, 1.0 - pow(along, 5.0) * 0.75, kind == 0u), mix(1.0, 0.12, along), kind == 2u);
  let real = v.look.z * ${WIDEST} * taper;
  // Never thinner than a pixel: what is left over becomes transparency instead of shimmer.
  let pixelAt = frame.up.w * dot(-away, normalize(frame.forward.xyz));
  let half = max(real, pixelAt * 0.6);
  var o: Lock;
  o.position = p.position + side * v.tangent.w * half;
  o.clip = frame.viewProj * vec4f(o.position, 1.0);
  o.normal = p.normal; o.grain = T; o.kind = kind;
  o.look = vec4f(v.tangent.w, along, v.look.y, v.normal.w);
  o.cover = vec2f(real / half, half / pixelAt);
  o.light = strandLight(p.position, normalize(p.normal), clamp(v.normal.w, 0.05, 1.0));
  return o;
}
fn hash(p: vec3f) -> f32 { var q = fract(p * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
fn noise(p: vec3f) -> f32 {
  let i = floor(p); let f = p - i; let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3f(1,0,0)), w.x), mix(hash(i + vec3f(0,1,0)), hash(i + vec3f(1,1,0)), w.x), w.y),
    mix(mix(hash(i + vec3f(0,0,1)), hash(i + vec3f(1,0,1)), w.x), mix(hash(i + vec3f(0,1,1)), hash(i + vec3f(1,1,1)), w.x), w.y), w.z);
}
fn shadowAt(p: vec3f, n: vec3f, quick: bool) -> f32 {
  let q = frame.shadow * vec4f(p + n * 0.012, 1.0);
  let uv = q.xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return 1.0; }
  if (quick) { return textureSampleCompareLevel(shadowMap, shadowSampler, uv, q.z + 0.0004); }
  var s = 0.0;
  for (var i = 0; i < 9; i++) {
    let o = (vec2f(f32(i % 3), f32(i / 3)) - 1.0) * 1.3 / 1024.0;
    s += textureSampleCompareLevel(shadowMap, shadowSampler, uv + o, q.z + 0.0004);
  }
  return s / 9.0;
}

struct Paint { color: vec3f, rough: f32, skin: f32, shine: f32, bump: vec3f }

// Size of a pixel on the rider, metres. Measured once, because branches cannot measure it.
var<private> pixel: f32;
/** Coverage of a shape from its distance in metres. */
fn edge(d: f32) -> f32 { return clamp(0.5 - d / pixel, 0.0, 1.0); }

fn grit(p: vec3f) -> vec3f { return vec3f(noise(p), noise(p + 17.0), noise(p + 31.0)) - 0.5; }
fn pores(p: vec3f) -> vec3f {
  let near = clamp(0.0013 / pixel - 0.2, 0.0, 1.0);
  if (near <= 0.0) { return vec3f(); }
  return (grit(p * 850.0) * 0.26 + grit(p * 300.0) * 0.12) * near;
}
// Distances on either side of a feature are signed. WGSL pow has no
// defined result for a negative base, even when the exponent is two.
fn falloff(d: f32) -> f32 { return exp(-(d * d)); }
/** Skin is never one colour: blood and tan come and go under it. */
fn flesh(p: vec3f, blood: f32) -> vec3f {
  let base = bones.skin.rgb;
  let mottle = noise(p * 34.0) * 0.6 + noise(p * 95.0) * 0.4 - 0.5;
  let broad = noise(p * 9.0 + 3.0) - 0.5;
  var c = base * (1.0 + 0.08 * broad) * mix(vec3f(1.0), vec3f(1.1, 0.95, 0.93), clamp(mottle * 0.8, -1.0, 1.0));
  c = mix(c, c * vec3f(1.08, 0.85, 0.82), clamp(blood, 0.0, 1.0) * 0.6);
  let dots = smoothstep(0.8, 0.9, noise(p * 210.0)) * bones.skin.a;
  return c * (1.0 - 0.07 * dots * clamp(0.0016 / pixel, 0.0, 1.0));
}
/** A row of stitches where the distance is 0. */
fn stitch(d: f32, along: f32) -> f32 {
  return edge(abs(d) - 0.0004) * step(0.35, fract(along * 330.0)) * clamp(0.0012 / pixel - 0.3, 0.0, 1.0);
}

fn bodyPaint(p: vec3f, n: vec3f) -> Paint {
  let x = abs(p.x);
  let shorts = bones.build.z > 0.5;
  let arm = vec2f(x - 0.158 - bones.build.y, p.y - 1.412);
  let along = arm.x * 0.66 - arm.y * 0.75;
  let onArm = abs(arm.x * 0.75 + arm.y * 0.66) < 0.08;
  let sleeve = select(-1.0, along - select(${f(OUTFIT.springsuit.sleeve)}, ${f(OUTFIT.boardshorts.sleeve)}, shorts), onArm);
  let hem = select(${f(OUTFIT.springsuit.hem)} - (x - 0.1) * 0.15, ${f(OUTFIT.boardshorts.hem)} - 0.001, shorts) - p.y;
  let collar = select(${f(OUTFIT.springsuit.collar)}, ${f(OUTFIT.boardshorts.collar)}, shorts) - length(vec3f(x, min(p.y - 1.472, 0.0), p.z + 0.008));
  let out = max(max(sleeve, hem), collar);
  let suit = edge(out);
  // Skin, redder over knees and elbows where bone sits close, paler inside the arms.
  let rough = 0.58 + .065 * noise(p * 47.);
  let blood = falloff((p.y - 0.497) / 0.035) * step(0.0, p.z) + 0.6 * falloff((p.y - 0.09) / 0.03) + falloff((x - 0.35 - bones.build.y) / 0.028) * step(0.9, p.y) * smoothstep(0.0, -0.03, p.z);
  if (suit <= 0.0) { return Paint(flesh(p, blood), rough, 1.0, 0.62, pores(p)); }
  let yoke = 1.386 - 0.034 * smoothstep(0.02, 0.14, x) - p.y;
  var suitColor = bones.main.rgb;
  var weave = 0.0;
  if (!shorts) {
    // Springsuit: bright body, dark sides and shoulders, a pale line between.
    let side = x - (0.082 + 0.05 * smoothstep(1.05, 1.38, p.y) + 0.018 * smoothstep(1.02, 0.86, p.y));
    let dark = max(side, -yoke);
    suitColor = mix(suitColor, bones.second.rgb, 1.0 - edge(dark));
    suitColor = mix(suitColor, bones.trim.rgb, edge(abs(dark) - 0.0042));
    let cuff = edge(abs(max(sleeve, hem) + 0.011) - 0.0035);
    suitColor = mix(suitColor, bones.trim.rgb, cuff);
    suitColor *= 1.0 - 0.45 * stitch(abs(dark) - 0.0062, p.y * 0.9 + p.x * 0.4);
  } else if (p.y > ${f(OUTFIT.boardshorts.waist - 0.0105)}) {
    // Vest: bright body, dark shoulders and sleeves, two chest stripes.
    let line = p.y - 1.335 - 0.02 * smoothstep(0.0, 0.16, x);
    let dark = max(line, select(-1.0, along - 0.02, onArm));
    suitColor = mix(suitColor, bones.second.rgb, 1.0 - edge(dark));
    suitColor = mix(suitColor, bones.trim.rgb, edge(abs(line + 0.012) - 0.0045) * step(along, 0.03));
    suitColor = mix(suitColor, bones.trim.rgb, edge(abs(sleeve + 0.013) - 0.004));
    suitColor *= 1.0 - 0.4 * stitch(abs(line + 0.012) - 0.0068, p.x) * step(along, 0.03);
  } else {
    // Boardshorts: dark, with a bright panel down the outside and a tied waistband.
    let panel = max(abs(p.z + 0.004) - 0.03 - (0.95 - p.y) * 0.045, 0.1 - x);
    suitColor = mix(bones.second.rgb * 1.15, bones.main.rgb, edge(panel));
    suitColor = mix(suitColor, bones.trim.rgb, edge(abs(panel) - 0.0028) * step(0.1, x));
    suitColor = mix(suitColor, bones.trim.rgb, edge(abs(p.y - 0.606) - 0.0032));
    suitColor *= 1.0 - 0.5 * stitch(min(abs(abs(panel) - 0.0052), abs(abs(p.y - 0.606) - 0.0052)), p.y + p.z);
    let lace = min(length(vec2f(abs(x - 0.008 - (0.945 - p.y) * 0.22), max(abs(p.y - 0.918) - 0.026, 0.0))), length(vec2f(p.x, (p.y - 0.944) * 1.0)) * 0.6);
    suitColor = mix(suitColor, bones.trim.rgb, edge(lace - 0.0021) * step(0.0, p.z));
    weave = 1.0;
  }
  if (bones.main.w == 1.0) {
    // Horizon: a cream yoke and two diagonal bands continuing across the sleeves.
    let stripe = p.y - 1.22 + 0.5 * p.x;
    suitColor = mix(suitColor, bones.second.rgb, edge(stripe + 0.048) * edge(1.0 - p.y));
    suitColor = mix(suitColor, bones.trim.rgb, edge(abs(stripe) - 0.029) + edge(abs(stripe + 0.067) - 0.006));
  } else if (bones.main.w == 2.0) {
    // Nightfall: reflective chevrons along the ribcage and cuff flashes.
    let panel = x - 0.09 + 0.15 * cos((p.y - 1.24) * 9.0) * 0.42;
    suitColor = mix(suitColor, bones.second.rgb, edge(-panel) * edge(0.995 - p.y));
    suitColor = mix(suitColor, bones.trim.rgb, max(edge(abs(panel) - 0.006) * edge(0.995 - p.y), edge(abs(out + 0.018) - 0.008)));
  }
  suitColor = mix(suitColor, bones.trim.rgb, edge(abs(collar + 0.006) - 0.0052));
  suitColor *= 1.0 - 0.45 * stitch(abs(collar + 0.0128), atan2(p.x, p.z) * 0.08);
  // A mark on the back, big enough to read from the chase camera: a setting sun, or three waves.
  if (n.z < 0.0 && p.y > 1.1) {
    let c = p.xy - vec2f(0.0, 1.262);
    let r = length(c);
    let bars = abs(fract((c.y + 0.004) / 0.0125) - 0.5) * 0.0125 - mix(0.0052, 0.0012, clamp(-c.y / 0.05, 0.0, 1.0));
    let sun = max(r - 0.054, select(-1.0, -bars, c.y < 0.004));
    let k = (c.y - 0.008 * sin(c.x * 78.0)) / 0.027;
    let waves = max(max(abs(k - clamp(round(k), -1.0, 1.0)) * 0.027 - 0.0062 + abs(c.x) * 0.03, abs(c.x) - 0.075), -1.0);
    suitColor = mix(suitColor, bones.trim.rgb, edge(select(sun, waves, shorts)));
  }
  // Fine creases between the sculpted folds, and the knit of the cloth itself.
  let waist = falloff((p.y - 1.07) / 0.075) + 0.8 * falloff((p.y - 0.9) / 0.06) + 0.7 * falloff(along / 0.05) * step(0.13, x);
  let q = p * vec3f(9.0, 62.0, 9.0) + noise(p * 14.0) * 5.0;
  let close = clamp(0.0016 / pixel - 0.3, 0.0, 1.0);
  var fold = vec3f(0.0, (noise(q) - 0.5) * waist * 0.5, 0.0) + grit(p * 90.0) * 0.07;
  var knit = 0.5;
  if (close > 0.0) { fold += grit(p * 640.0) * 0.22 * close; knit = mix(0.5, noise(p * 700.0), close); }
  let hem3 = 1.0 - 0.35 * edge(abs(out + 0.001) - 0.0012);
  let worn = suitColor * (0.88 + 0.16 * noise(p * 46.0) + 0.08 * knit) * hem3;
  if (suit >= 1.0) { return Paint(worn, mix(0.6, 0.78, weave), 0.0, 0.55, fold); }
  let skin = flesh(p, blood);
  return Paint(mix(skin, worn, suit), mix(rough, mix(0.6, 0.78, weave), suit), 1.0 - suit, mix(0.62, 0.55, suit), mix(pores(p), fold, suit));
}
${edgesWgsl}
fn headPaint(p: vec3f, n: vec3f) -> Paint {
  let x = abs(p.x);
  let front = smoothstep(0.02, 0.05, p.z);
  // Sun on cheeks and nose, freckles across them.
  let cheek = exp(-dot((vec2f(x, p.y) - vec2f(0.038, 1.592)) / vec2f(0.021, 0.015), (vec2f(x, p.y) - vec2f(0.038, 1.592)) / vec2f(0.021, 0.015)));
  let nose = exp(-dot((p.xy - vec2f(0.0, 1.587)) / vec2f(0.014, 0.013), (p.xy - vec2f(0.0, 1.587)) / vec2f(0.014, 0.013)));
  let earlobe = smoothstep(0.071, 0.08, x) * smoothstep(0.02, 0.0, p.z);
  var c = flesh(p, (cheek * 0.7 + nose * 0.75) * front + earlobe * 0.8);
  // Thin skin round the eyes is cooler and darker.
  let hollow = length((vec2f(x, p.y) - vec2f(0.029, 1.6125)) / vec2f(0.021, 0.015));
  c = mix(c, c * vec3f(0.84, 0.78, 0.82), 0.45 * smoothstep(1.1, 0.4, hollow) * front);
  let dots = noise(p * 520.0);
  c *= 1.0 - 0.2 * bones.skin.a * smoothstep(0.76, 0.88, dots) * (cheek + nose * 0.7) * front;
  let ear = max(length(vec2f(p.z + 0.021, p.y - 1.601) / vec2f(0.021, 0.03)) - 1.0, (0.0735 - x) * 40.0);
  // Lips: deepest colour inside, fading at the edge.
  let l = lipEdges(x, bones.face.x);
  let out_ = max(p.y - l.y, l.z - p.y);
  let lips = smoothstep(0.0009, -0.0012, max(out_, (l.w - 0.985) * 0.02)) * front;
  c = mix(c, c * mix(vec3f(0.9, 0.56, 0.58), vec3f(0.95, 0.62, 0.63), noise(vec3f(p.x * 900.0, p.y * 90.0, 2.0))), lips * mix(0.8, 0.5, bones.face.z));
  let seam = abs(p.y - l.x);
  if (seam < 0.003) {
    c *= 1.0 - 0.7 * falloff(seam / 0.0007) * (1.0 - smoothstep(0.92, 1.04, l.w)) * front;
  }
  // Stubble along the jaw and over the lip: a shadow under the skin, then separate hairs up close.
  if (bones.face.z > 0.0) {
    let jaw = smoothstep(1.594, 1.562, p.y - x * 0.32 - max(0.03 - p.z, 0.0) * 0.9) * smoothstep(1.51, 1.535, p.y + x * 0.1);
    let clear = 0.25 + 0.75 * smoothstep(0.0005, 0.007, max(out_, x - 0.0235));
    let where_ = jaw * clamp(clear, 0.0, 1.0) * (1.0 - lips) * smoothstep(-0.04, -0.005, p.z) * smoothstep(0.0, 0.2, ear);
    let dot_ = smoothstep(0.5, 0.8, noise(p * vec3f(2900.0, 1900.0, 2900.0)));
    let near = clamp(0.0007 / pixel - 0.3, 0.0, 1.0);
    c = mix(c, c * vec3f(0.56, 0.58, 0.64), bones.face.z * where_ * 0.72);
    c = mix(c, bones.hair.rgb * 1.2, bones.face.z * where_ * mix(0.2, dot_ * 0.5, near));
  }
  // Brows: tapered strokes, thicker towards the nose.
  let bx = (x - ${f(BROW.start)}) / ${f(BROW.length)};
  let bt = clamp(bx, 0.0, 1.0);
  let arch = ${f(BROW.height)} + 0.0085 * sin(bt * 2.3) - 0.004 * bt - (bones.face.y - 1.0) * 0.008;
  let thick = mix(${f(BROW.inner)}, ${f(BROW.outer)}, bt * bt) * bones.face.y;
  let hairs = noise(vec3f(p.x * 700.0 + p.y * 500.0, p.y * 200.0, 1.0));
  let brow = smoothstep(0.0022, -0.0016, length(vec2f((bx - bt) * ${f(BROW.length)}, p.y - arch)) - thick + (hairs - 0.5) * 0.0009) * front;
  c = mix(c, mix(bones.hair.rgb * 0.6, vec3f(0.02, 0.012, 0.008), 0.3), brow * 0.66);
  // Lash line and lid crease follow the eye opening.
  let ex = x - ${f(EYE[0])};
  let u = min(abs(ex) / ${f(LID.half)}, 1.0);
  let eyeFront = front * step(abs(ex), ${f(LID.half * 1.12)});
  let lid = lidEdges(ex);
  let top = p.y - ${f(EYE[1])} - lid.x;
  let foot = ${f(EYE[1])} + lid.y - p.y;
  let wing = clamp(ex / ${f(LID.half)} * 0.5 + 0.5, 0.0, 1.0);
  let rim = smoothstep(0.0011, 0.0, max(abs(top + 0.0008) - 0.0009, 0.0)) * smoothstep(-0.0145, -0.009, ex) * (0.6 + 0.4 * wing) * (0.4 + 0.6 * bones.face.w) * step(-0.004, top) * smoothstep(1.03, 0.97, abs(ex) / ${f(LID.half)});
  c = mix(c, vec3f(0.025, 0.014, 0.011), clamp(rim, 0.0, 1.0) * eyeFront * 0.85);
  c = mix(c, c * vec3f(0.95, 0.6, 0.55), smoothstep(0.0016, 0.0002, abs(foot)) * eyeFront * 0.6);
  // Wet flesh in the corners, inside the opening.
  c = mix(c, mix(c * 0.7, mix(c, vec3f(0.5, 0.25, 0.21), 0.6), smoothstep(0.008, 0.0105, -ex)), smoothstep(-0.0002, -0.0008, max(top, foot)) * eyeFront);
  c *= 1.0 - 0.3 * smoothstep(0.0013, 0.0, abs(top - ${f(LID.fold)})) * smoothstep(1.0, 0.75, u) * smoothstep(-0.0085, -0.004, ex) * eyeFront;
  // The scalp takes the hair's colour, so that no skin shows between locks and clipped sides read as hair.
  var line = 0.0;
  if (bones.build.w < 0.5) {
    line = min((length(vec2f(x / ${f(FACE.wide)}, (p.y - ${f(FACE.middle)}) / ${f(FACE.tall)})) - 1.0) * 0.075 + max(0.012 - p.z, 0.0) * 3.0, p.y - (1.638 - 0.04 * smoothstep(0.02, -0.075, p.z)));
  } else {
    // Straight across the forehead, square at the temple, short sideburns, tapered at the neck.
    let brim = p.y - 1.687 - 0.004 * smoothstep(0.02, 0.05, x);
    let temple = 0.041 - p.z - max(1.685 - p.y, 0.0) * 0.42;
    line = min(max(brim, temple), p.y - mix(1.553, 1.6, smoothstep(-0.05, 0.0, p.z)));
  }
  let scalp = smoothstep(-0.004, select(0.007, 0.012, bones.build.w > 0.5), line + (noise(p * 420.0) - 0.5) * 0.005) * smoothstep(0.0, 0.12, ear);
  let clipped = (0.6 + 0.25 * noise(p * 1300.0)) * mix(0.22, 1.0, smoothstep(1.575, 1.682, p.y));
  c = mix(c, select(mix(bones.hair.rgb, bones.tips.rgb, 0.18), bones.hair.rgb * 0.8, bones.build.w > 0.5) * 0.88, scalp * select(0.94, clipped, bones.build.w > 0.5));
  let neck = smoothstep(1.54, 1.505, p.y);
  return Paint(c, mix(mix(0.56, 0.52, neck), 0.4, lips), 1.0 - max(brow * 0.5, scalp), (mix(0.45, 0.62, neck) + lips * 0.45) * (1.0 - scalp * 0.75), pores(p) * mix(0.45, 1.0, neck));
}

fn eyePaint(p: vec3f) -> Paint {
  let c = vec3f(sign(p.x) * ${f(EYE[0])}, ${f(EYE[1])}, ${f(EYE[2])});
  let d = (p - c) / ${f(EYE_RADIUS)};
  let r = length(d.xy);
  let a = atan2(d.y, d.x);
  const IRIS = 0.375;
  let inner = d.x * -sign(p.x);
  // The white is never white: veined and pink in the corners, shaded all round by the lids.
  let vein = smoothstep(0.72, 0.8, noise(vec3f(a * 14.0, r * 6.0, 4.0)));
  var col = mix(vec3f(0.33, 0.305, 0.285), vec3f(0.36, 0.17, 0.14), clamp(smoothstep(0.45, 0.95, r) * 0.6 + vein * 0.18, 0.0, 1.0));
  col = mix(col, vec3f(0.4, 0.24, 0.205), smoothstep(0.78, 0.92, inner));
  let k = r / IRIS;
  let fibres = 0.62 + 0.55 * noise(vec3f(a * 13.0, r * 5.0, 2.0)) + 0.3 * noise(vec3f(a * 34.0, r * 12.0, 5.0));
  var iris = mix(bones.iris.rgb * vec3f(1.35, 1.1, 0.75), bones.iris.rgb, smoothstep(0.35, 0.7, k)) * fibres;
  // Light entering the cornea pools on the far side of the iris.
  iris *= 0.75 + 0.75 * smoothstep(0.35, -0.5, dot(d.xy, vec2f(0.4, 0.9)) / IRIS);
  iris *= 1.0 - 0.75 * smoothstep(0.78, 1.0, k);
  col = mix(col, iris, smoothstep(IRIS + 0.03, IRIS - 0.02, r));
  col = mix(col, vec3f(0.003), smoothstep(0.02, -0.02, r - 0.165));
  let ex = d.x * sign(p.x) * ${f(EYE_RADIUS)};
  let edges = lidEdges(ex);
  let lid = edges.x - d.y * ${f(EYE_RADIUS)};
  let under = d.y * ${f(EYE_RADIUS)} - edges.y;
  col *= mix(0.22, 1.0, smoothstep(0.0, 0.0036, lid)) * mix(0.55, 1.0, smoothstep(0.0, 0.0016, under));
  // A catch light keeps the eyes alive even in shade.
  col += vec3f(0.55) * smoothstep(0.055, 0.03, length(d.xy - vec2f(0.11, 0.14)));
  return Paint(col, 0.1, 0.0, 0.8, vec3f());
}

fn hairPaint(p: vec3f, n: vec3f) -> Paint {
  let flow = hairFlow(p);
  let ring = vec2f(cos(flow.angle), sin(flow.angle));
  let strand = noise(vec3f(ring * 62.0, flow.far * 2.2));
  let fine = noise(vec3f(ring * 150.0, flow.far * 3.5 + 7.0));
  let wide = noise(vec3f(ring * 9.0, flow.far * 1.6));
  // Darker at the root, bleached towards the ends.
  let tail = bones.build.w < 0.5 && p.z < -0.112;
  let bleach = select(mix(0.36, 0.1, smoothstep(-0.7, 0.9, flow.far)), smoothstep(1.8, 4.2, flow.far) * 0.75 + 0.15, tail);
  let tip = clamp(bleach + (wide - 0.5) * 0.7 + (strand - 0.5) * 0.35, 0.0, 1.0);
  var c = mix(bones.hair.rgb, bones.tips.rgb, tip) * (0.34 + 0.3 * strand + 0.3 * fine) * select(1.0, 0.45, bones.build.w > 0.5);
  let tie = length((p - vec3f(0.0, 1.688, -0.113)) / vec3f(0.0205, 0.0205, 0.0125));
  c = mix(c, bones.main.rgb, edge((tie - 1.04) * 0.018) * step(bones.build.w, 0.5));
  let across = normalize(cross(n, flow.along) + vec3f(1e-5));
  return Paint(c, 0.6, 0.0, select(0.35, 0.05, bones.build.w > 0.5), across * ((strand - 0.5) * 0.5 + (fine - 0.5) * 0.45));
}

fn boardPaint(p: vec3f, n: vec3f) -> Paint {
  let t = p.z / 0.93;
  var c = bones.board.rgb;
  let deck = step(0.0, n.y);
  let k = p.z + abs(p.x) * 0.55;
  if (bones.board.w == 1.0) {
    // Reef: bands of breaking water wrap around both rails.
    let crest = p.z + 0.08 * sin(19.0 * p.x + 1.8 * p.z);
    let curl = abs(fract(crest / 0.24) - 0.5) * 0.24;
    c = mix(c, vec3f(0.012, 0.06, 0.19), edge(curl - 0.039));
    c = mix(c, vec3f(0.87, 0.99, 0.74), edge(abs(curl - 0.063) - 0.009));
  } else if (bones.board.w == 2.0) {
    // Solstice: an indigo deck, a warm disc at the nose and a pair of gold pinstripes.
    let sun = length(p.xz - vec2f(0.0, 0.48));
    let pin = abs(abs(p.x) - 0.12);
    c = mix(c, vec3f(0.98, 0.08, 0.023), edge(sun - 0.135));
    c = mix(c, vec3f(1.0, 0.57, 0.04), max(edge(abs(sun - 0.155) - 0.008), edge(pin - 0.009) * edge(p.z - 0.29)));
    c = mix(c, vec3f(0.8, 0.21, 0.045), edge(k + 0.64));
  } else {
    c = mix(c, bones.main.rgb, edge(0.36 - k) * edge(k - 0.50));
    c = mix(c, vec3f(0.93, 0.42, 0.06), edge(0.515 - k) * edge(k - 0.575));
    c = mix(c, vec3f(0.94, 0.66, 0.16), edge(0.59 - k) * edge(k - 0.625));
    c = mix(c, bones.second.rgb * 1.6, edge(0.66 - k));
    c = mix(c, bones.second.rgb * 1.6, edge(k + 0.66) * deck);
  }
  c = mix(c, vec3f(0.35, 0.22, 0.12), edge(abs(p.x) - 0.0022) * 0.8);
  // Show the clean deck in the dry preview and worn wax on the water.
  let wax = noise(p * vec3f(34.0, 1.0, 34.0)) * noise(p * vec3f(110.0, 1.0, 110.0));
  let waxed = step(0.01, frame.wave.y) * deck * smoothstep(0.62, 0.45, abs(t)) * smoothstep(0.2, 0.14, abs(p.x)) * smoothstep(0.12, 0.42, wax) * smoothstep(0.34, 0.3, k);
  c = mix(c, vec3f(0.9, 0.88, 0.84), waxed * 0.55);
  var rough = mix(0.16, 0.6, waxed);
  // Traction pad.
  let pad = edge(max(abs(p.x) - 0.125 + (p.z + 0.62) * 0.05, abs(p.z + 0.53) - 0.15)) * deck;
  let grid = step(0.5, fract(p.x * 70.0)) * step(0.5, fract(p.z * 70.0));
  c = mix(c, vec3f(0.03, 0.032, 0.036) * (0.7 + 0.8 * grid), pad);
  rough = mix(rough, 0.85, pad);
  if (p.y < -0.052 && p.z < -0.5) { c = bones.main.rgb * 0.8; }
  return Paint(c, rough, 0.0, mix(1.0, 0.2, pad), vec3f());
}

struct Surface { position: vec3f, flat: vec3f, grain: vec3f, bind: vec3f, open: f32, strand: f32, cloth: f32, eye: f32, board: f32 }

fn shade(m: Paint, s: Surface) -> vec3f {
  let V = normalize(frame.eye.xyz - s.position);
  let skyVis = bones.light.x; let sunVis = bones.light.y; let wet = bones.light.z;
  // Water sits on skin and cloth in runs and beads, not as an even coat.
  let soft = 1.0 - max(s.board, s.eye);
  var film = 0.0;
  if (s.strand < 0.5) { film = wet * soft * smoothstep(0.42, 0.72, noise(s.bind * vec3f(42.0, 13.0, 42.0) + 5.0)) * mix(1.0, 0.45, s.cloth) * smoothstep(1.51, 1.43, s.bind.y); }
  var bump = m.bump;
  let close = clamp(0.0011 / pixel - 0.25, 0.0, 1.0) * (1.0 - s.strand) * soft * (1.0 - s.cloth * 0.8);
  var bead = 0.0;
  if (close > 0.0) {
    let cell = floor(s.bind * 190.0); let at = fract(s.bind * 190.0) - 0.5;
    let o = (vec3f(hash(cell), hash(cell + 3.0), hash(cell + 7.0)) - 0.5) * 0.5;
    let size = 0.1 + 0.2 * hash(cell + 11.0);
    let gap = length(at - o);
    bead = close * wet * smoothstep(1.51, 1.43, s.bind.y) * step(0.72, hash(cell + 19.0)) * smoothstep(size, size * 0.7, gap);
    bump += normalize(at - o + vec3f(1e-4)) * bead * 1.1;
  }
  var N = normalize(s.flat + bump * 0.55);
  if (dot(N, V) < 0.0) { N = normalize(N - V * dot(N, V) * 1.02); }
  let L = frame.sun.xyz;
  let open = s.open * s.open;
  let shadow = shadowAt(s.position, s.flat, s.strand > 0.5) * sunlight(s.position) * sunVis;
  let nl = dot(N, L);
  // Wetness darkens cloth and hair.
  let albedo = m.color * mix(vec3f(1.0), vec3f(0.74, 0.76, 0.79), wet * (1.0 - m.skin * 0.8) * soft);

  // Skin carries light round the edge of the shadow and turns it red on the way.
  let wrap = mix(vec3f(0.0), vec3f(0.2, 0.13, 0.105), m.skin) + vec3f(0.3) * s.strand;
  let diffuse = max((vec3f(nl) + wrap) / (1.0 + wrap), vec3f(0.0)) * mix(vec3f(shadow), sqrt(vec3f(shadow)), m.skin * vec3f(0.16, 0.11, 0.09));
  let sunLight = frame.sunColor.rgb * 0.3 * diffuse * mix(1.0, 0.45 + 0.55 * s.open, 0.8);
  // Sky from above, sea light from below.
  let water = mix(vec3f(0.03, 0.2, 0.24), vec3f(0.05, 0.3, 0.34), sunVis) * (0.5 + 0.5 * skyVis);
  let hemi = mix(water, frame.ambient.rgb * (0.25 + 0.75 * skyVis), N.y * 0.5 + 0.5);
  // The wave glows on the side that faces it, and light bouncing about the barrel fills the rest.
  let sea = step(0.01, frame.wave.y);
  let glow = frame.sunColor.rgb * vec3f(0.012, 0.062, 0.058) * sea * (0.35 + 0.65 * clamp(-N.z * 0.7 + 0.3, 0.0, 1.0)) * (1.0 - 0.45 * sunVis);
  let fill = (frame.ambient.rgb * 0.24 + frame.sunColor.rgb * vec3f(0.036, 0.03, 0.026)) * sea * (0.35 + 0.65 * clamp(dot(N, V), 0.0, 1.0));
  let warm = frame.horizon.rgb * 0.24 * pow(clamp(dot(N, normalize(vec3f(L.x, 0.1, L.z))) * 0.5 + 0.5, 0.0, 1.0), 2.0) * skyVis;
  // Creases in skin glow red instead of going grey.
  let crease = mix(vec3f(open), pow(vec3f(max(s.open, 0.02)), vec3f(1.0, 1.2, 1.3)), m.skin);
  var color = albedo * (sunLight + (hemi * 0.92 + warm + glow + fill) * crease * mix(vec3f(1.0), mix(vec3f(1.12, 0.98, 0.9), vec3f(1.3, 0.96, 0.87), m.skin), max(m.skin, s.strand)));
  let nv = max(dot(N, V), 0.03);
  // Light through ears, fingers and hair when the sun is behind.
  let behind = pow(clamp(dot(-V, L), 0.0, 1.0), 3.0) * clamp(1.0 - abs(dot(N, V)), 0.0, 1.0);
  color += albedo * frame.sunColor.rgb * vec3f(0.5, 0.26, 0.15) * behind * sunVis * (m.skin * 0.35 + s.strand * 0.9);

  let H = normalize(V + L);
  let nh = max(dot(N, H), 0.0); let vh = max(dot(V, H), 0.0); let front = max(nl, 0.0);
  let rough = max(m.rough, 0.07);
  if (s.strand > 0.5) {
    // Each hair is a glass rod: a pale band off its surface, and a warm one that has been through it.
    let T = normalize(s.grain);
    let a = dot(normalize(T - s.flat * 0.09), H); let b = dot(normalize(T + s.flat * 0.13), H);
    let lit = shadow * smoothstep(-0.2, 0.45, dot(s.flat, L)) * (0.3 + 0.7 * s.open);
    let band = m.shine * 3.0 * (0.032 * pow(sqrt(max(1.0 - a * a, 0.0)), 190.0) * vec3f(1.0) + 0.3 * pow(sqrt(max(1.0 - b * b, 0.0)), 34.0) * m.color);
    color += frame.sunColor.rgb * band * lit * (0.6 + wet * 0.6);
  } else {
    color += frame.sunColor.rgb * min(glint(nh, front, nv, vh, rough) * m.shine, 5.0) * shadow;
    let gloss = max(film * mix(.45,.17,m.skin), bead);
    color += frame.sunColor.rgb * min(glint(nh, front, nv, vh, 0.2) * gloss, 3.0) * shadow;
  }
  let R = reflect(-V, N);
  let env = mix(water * 0.6, skyColor(normalize(vec3f(R.x, abs(R.y) + 0.02, R.z)), 2.0 + rough * 6.0) * skyVis, smoothstep(-0.15, 0.2, R.y));
  let graze = pow(1.0 - nv, 5.0);
  color += env * ((0.04 + (max(1.0 - rough, 0.04) - 0.04) * graze) * m.shine * (1.0 - 0.8 * s.strand) + film * (0.03 + 0.5 * graze)) * open;
  // Cloth fibres catch light edge-on.
  color += albedo * (hemi + frame.sunColor.rgb * 0.05 * shadow) * s.cloth * pow(1.0 - nv, 3.0) * 0.55 * open;
  // A thin bright edge from the sun behind separates the rider from the water.
  let rim = pow(1.0 - nv, 3.0) * clamp(nl * 0.7 + 0.5, 0.0, 1.0) * clamp(dot(-V, L) + 0.35, 0.0, 1.0);
  color += frame.sunColor.rgb * mix(vec3f(0.4), albedo, 0.5) * rim * 0.42 * shadow;
  let dist = distance(frame.eye.xyz, s.position);
  return mix(color, frame.horizon.rgb, 1.0 - exp(-max(dist - 40.0, 0.0) * frame.horizon.w));
}

@fragment fn fs(v: Out) -> @location(0) vec4f {
  let bn = normalize(v.bindNormal);
  pixel = max(length(fwidth(v.bind)) * 0.75, 1e-5);
  if (bones.light.w > 0.5) {
    // Screen-door transparency keeps depth testing against the wave and live rider.
    if ((u32(v.clip.x) + u32(v.clip.y)) % 2u == 0u) { discard; }
    let rim = 1.0 - abs(dot(normalize(v.normal), normalize(frame.eye.xyz - v.position)));
    return vec4f(mix(vec3f(0.045, 0.43, 0.51), vec3f(0.57, 0.93, 0.95), rim), 1.0);
  }
  var m: Paint;
  switch (v.part) {
    case 0u: { m = bodyPaint(v.bind, bn); }
    case 1u: { m = headPaint(v.bind, bn); }
    case 2u: { m = hairPaint(v.bind, bn); }
    case 3u: { m = eyePaint(v.bind); }
    case 6u: { m = boardPaint(v.bind, bn); }
    default: { m = Paint(flesh(v.bind, 0.35 * noise(v.bind * 50.0)), 0.52, 1.0, 0.62, pores(v.bind)); }
  }
  let cloth = select(0.0, 1.0 - m.skin, v.part == 0u);
  return vec4f(shade(m, Surface(v.position, normalize(v.normal), v.grain, v.bind, v.open, f32(v.part == 2u), cloth, f32(v.part == 3u), f32(v.part == 6u))), 1.0);
}

struct Threads { @location(0) color: vec4f, @builtin(sample_mask) mask: u32 }
@fragment fn threads(v: Lock) -> Threads {
  pixel = 1.0;
  let seed = v.look.z; let along = v.look.y; let across = v.look.x;
  // Up close one ribbon parts into several hairs; from afar it is a share of the pixel.
  let split = select(1.0, smoothstep(0.28, 0.52, noise(vec3f(across * 3.1 + seed * 91.0, along * 1.7, seed * 40.0)) + 0.16 * (1.0 - along)), v.kind == 0u);
  let detail = clamp(v.cover.y * 0.4 - 0.5, 0.0, 1.0);
  let share = v.cover.x * mix(0.8, split, detail) * smoothstep(1.0, 0.7, abs(across) - 0.15 * (1.0 - detail));
  let grain = hash(vec3f(seed * 311.0, 2.0, 3.0));
  let count = u32(clamp(floor(share * 4.0 + grain), 0.0, 4.0));
  let spin = u32(seed * 251.0) & 3u;
  let bits = (1u << count) - 1u;
  var o: Threads;
  o.mask = ((bits << spin) | (bits >> (4u - spin))) & 15u;
  if (count == 0u) { discard; }
  var color: vec3f;
  if (v.kind == 0u) {
    let fine = noise(vec3f(across * 5.0 + seed * 57.0, along * 2.0, 1.0));
    let tone = hash(vec3f(seed * 97.0, 1.0, 2.0));
    // Darker at the root, bleached towards the ends, and no two hairs alike.
    let tip = clamp(mix(0.12, 0.85, along) * (0.45 + 0.85 * tone) + (fine - 0.5) * 0.3, 0.0, 1.0);
    color = mix(bones.hair.rgb, bones.tips.rgb, tip) * (0.68 + 0.5 * hash(vec3f(seed * 71.0, 5.0, 4.0)) + 0.2 * fine);
  } else if (v.kind == 1u) {
    color = mix(bones.hair.rgb * 0.5, vec3f(0.035, 0.016, 0.008), 0.4);
  } else {
    color = vec3f(0.012, 0.007, 0.006);
  }
  var lit = color * v.light.rgb * (1.0 + 0.16 * across);
  if (v.kind == 0u && v.light.w > 0.01) {
    // Each hair is a glass rod: a pale band off its surface, and a warm one that has been through it.
    let T = normalize(v.grain);
    let N = normalize(v.normal);
    let H = normalize(normalize(frame.eye.xyz - v.position) + frame.sun.xyz);
    let a = dot(normalize(T - N * 0.09), H); let b = dot(normalize(T + N * 0.13), H);
    let band = 0.029 * pow(sqrt(max(1.0 - a * a, 0.0)), 190.0) + 0.27 * pow(sqrt(max(1.0 - b * b, 0.0)), 34.0) * color;
    lit += frame.sunColor.rgb * band * v.light.w * (0.6 + bones.light.z * 0.6);
  }
  o.color = vec4f(lit, 1.0);
  return o;
}`;

type Buffers = { vertices: GPUBuffer; indices: GPUBuffer; count: number };

const fill = (device: GPUDevice, data: ArrayBuffer | Uint32Array<ArrayBuffer>, usage: number) => {
  const buffer = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(buffer, 0, data);
  return buffer;
};

/** Two vertices per point, joined into a ribbon. `share` leaves strands out on slow devices. */
const ribbons = (device: GPUDevice, { points, normals, looks }: Strands, share: number): Buffers => {
  const all = looks.length / 4;
  // The rest are left out evenly, and those that stay grow wider to cover for them.
  const chosen = Array.from({ length: all }, (_, i) => i).filter((i) => looks[i * 4] !== KIND.hair || Math.floor(i * share) !== Math.floor((i + 1) * share));
  const STRIDE = 36;
  const bytes = new ArrayBuffer(chosen.length * POINTS * 2 * STRIDE);
  const floats = new Float32Array(bytes);
  const signed = new Int8Array(bytes);
  const small = new Uint8Array(bytes);
  const index = new Uint32Array(chosen.length * (POINTS - 1) * 6);
  const bone = (name: Parameters<typeof jointIndex>[0]) => jointIndex(name);
  const chain = [bone("head"), bone("tail1"), bone("tail2"), bone("tail3")];
  let cursor = 0;
  chosen.forEach((strand, s) => {
    const kind = looks[strand * 4]!;
    const width = looks[strand * 4 + 2]! * (kind === KIND.hair ? Math.min(1.6, 1 / Math.sqrt(share)) : 1);
    for (let k = 0; k < POINTS; k++) {
      const q = (strand * POINTS + k) * 4;
      const [before, after] = [k ? q - 4 : q, k < POINTS - 1 ? q + 4 : q];
      const t = [0, 1, 2].map((a) => points[after + a]! - points[before + a]!);
      const l = Math.hypot(...t) || 1;
      // Links along the tail, blended where they meet.
      const along = points[q + 3]! / 4000;
      const link = along < 0 ? 0 : Math.min(3, 1 + Math.floor(along));
      const inside = along - Math.floor(along);
      const other = along < 0 ? 0 : inside < 0.25 ? Math.max(link - 1, 0) : inside > 0.75 ? Math.min(link + 1, 3) : link;
      const own = other === link ? 255 : Math.round(255 * (1 - 0.5 * (inside < 0.25 ? 1 - inside * 4 : inside * 4 - 3)));
      for (const edge of [0, 1]) {
        const o = ((s * POINTS + k) * 2 + edge) * STRIDE;
        for (let a = 0; a < 3; a++) {
          floats[o / 4 + a] = points[q + a]! / PRECISION;
          signed[o + 12 + a] = normals[q + a]!;
          signed[o + 16 + a] = Math.round((t[a]! / l) * 127);
        }
        signed[o + 15] = normals[q + 3]!;
        signed[o + 19] = edge ? 127 : -127;
        small[o + 20] = chain[link]!;
        small[o + 21] = chain[other]!;
        small[o + 24] = own;
        small[o + 25] = 255 - own;
        small.set([kind, looks[strand * 4 + 1]!, Math.min(255, width), Math.round((k / (POINTS - 1)) * 255)], o + 28);
      }
      if (k === POINTS - 1) continue;
      const v = (s * POINTS + k) * 2;
      for (const i of [v, v + 1, v + 2, v + 2, v + 1, v + 3]) index[cursor++] = i;
    }
  });
  return { vertices: fill(device, bytes, GPUBufferUsage.VERTEX), indices: fill(device, index, GPUBufferUsage.INDEX), count: cursor };
};

const upload = (device: GPUDevice, meshes: RiderMesh[]): Buffers => {
  const total = meshes.reduce((n, m) => n + m.positions.length / 3, 0);
  const triangles = meshes.reduce((n, m) => n + m.indices.length, 0);
  const bytes = new ArrayBuffer(total * 28);
  const floats = new Float32Array(bytes);
  const signed = new Int8Array(bytes);
  const small = new Uint8Array(bytes);
  const index = new Uint32Array(triangles);
  let base = 0;
  let cursor = 0;
  for (const m of meshes) {
    const n = m.positions.length / 3;
    for (let i = 0; i < n; i++) {
      const o = (base + i) * 28;
      floats.set(m.positions.subarray(i * 3, i * 3 + 3), o / 4);
      for (let k = 0; k < 3; k++) signed[o + 12 + k] = Math.round(m.normals[i * 3 + k]! * 127);
      small.set(m.joints.subarray(i * 4, i * 4 + 4), o + 16);
      small.set(m.weights.subarray(i * 4, i * 4 + 4), o + 20);
      small.set(m.paint.subarray(i * 4, i * 4 + 4), o + 24);
    }
    for (const i of m.indices) index[cursor++] = base + i;
    base += n;
  }
  return { vertices: fill(device, bytes, GPUBufferUsage.VERTEX), indices: fill(device, index, GPUBufferUsage.INDEX), count: cursor };
};

type Pipelines = Record<"solid" | "strands" | "solidShadow" | "strandsShadow", GPURenderPipeline>;

type RiderOptions = {
  board?: boolean;
  /** Tuck hair under headgear while retaining brows and lashes. */
  hair?: boolean;
};

export class Rider implements Actor {
  static #pipelineCache = new WeakMap<ActorContext, Promise<Pipelines>>();
  readonly pose: Pose;
  readonly character: Character;
  ghost = false;
  #gear: Gear = DEFAULT_GEAR;
  board: { position: Vec3; rotation: Quat } = { position: [0, 0, 0], rotation: [0, 0, 0, 1] };
  /** Share of sky and sun reaching the rider, and how wet they are. */
  light = { sky: 1, sun: 1, wet: 0.6 };
  #data = new Float32Array(FLOATS);
  #bones: GPUBuffer;
  #mesh: Buffers;
  #strands: Buffers | undefined;
  #pipelines: Pipelines;
  #group: Record<keyof Pipelines, GPUBindGroup>;

  private constructor(c: ActorContext, who: Character, mesh: RiderMesh, pipelines: Pipelines, options: RiderOptions) {
    const { device } = c.gpu;
    this.character = who;
    this.pose = new Pose(skeletonFor(who.build), who.style);
    const { colors: k, face, build } = who;
    this.#data.set([
      build.height, build.shoulders, Number(who.outfit === "boardshorts"), Number(who.hair === "crop" || who.hair === "curls"),
      face.lips, face.browHair, face.stubble, face.lashes, ...k.skin, face.freckles,
      ...k.hair, Number(who.hair === "knot"), ...k.hairTips, 1, ...k.iris, 1,
    ], BONES * 8 + 4);
    this.equip();
    if (options.hair === false) {
      // Each triangle uses one material. Leave the shared source mesh intact.
      const indices = mesh.indices.filter((_, i) => mesh.paint[mesh.indices[i - i % 3]! * 4] !== PART.hair);
      mesh = { ...mesh, indices };
    }
    this.#mesh = upload(device, options.board === false ? [mesh] : [mesh, boardMesh(JOINTS.length)]);
    if (mesh.strands) this.#strands = ribbons(device, mesh.strands, options.hair === false ? 0 : c.detail);
    this.#bones = device.createBuffer({ size: FLOATS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.#pipelines = pipelines;
    const shared = [{ binding: 0, resource: { buffer: c.frame } }, { binding: 1, resource: { buffer: this.#bones } }];
    const lit = [
      ...shared, { binding: 2, resource: c.sky.createView() }, { binding: 3, resource: c.skySampler },
      { binding: 4, resource: c.shadow.createView() }, { binding: 5, resource: c.shadowSampler },
      { binding: 9, resource: c.landscape.createView() }, { binding: 10, resource: c.shadowSampler },
    ];
    const group = (name: keyof Pipelines, entries: GPUBindGroupEntry[]) => device.createBindGroup({ layout: pipelines[name].getBindGroupLayout(0), entries });
    this.#group = { solid: group("solid", lit), strands: group("strands", lit.filter(({ binding }) => binding !== 2 && binding !== 3)), solidShadow: group("solidShadow", shared), strandsShadow: group("strandsShadow", shared) };
  }

  get gear() { return this.#gear; }

  equip(gear: Gear = DEFAULT_GEAR) {
    this.#gear = gear;
    const { main, second, trim, board } = palette(this.character, gear);
    // The unused fourth colour lanes carry the garment and deck pattern ids.
    this.#data.set([
      ...main, OUTFITS.findIndex(item => item.id === gear.outfit), ...second, 1, ...trim, 1,
      ...board, BOARDS.findIndex(item => item.id === gear.board),
    ], FLOATS - 16);
  }

  static async create(c: ActorContext, who: Character, mesh: RiderMesh, options: RiderOptions = {}) {
    let pipelines = this.#pipelineCache.get(c);
    if (!pipelines) {
      pipelines = this.#compile(c);
      this.#pipelineCache.set(c, pipelines);
    }
    return new Rider(c, who, mesh, await pipelines, options);
  }

  static async #compile(c: ActorContext): Promise<Pipelines> {
    const { device, hdr } = c.gpu;
    const layout = (arrayStride: number, ...formats: GPUVertexFormat[]): GPUVertexBufferLayout[] => {
      let offset = 0;
      return [{
        arrayStride,
        attributes: formats.map((format, shaderLocation) => {
          const at = { shaderLocation, offset, format };
          offset += format === "float32x3" ? 12 : 4;
          return at;
        }),
      }];
    };
    const solid = layout(28, "float32x3", "snorm8x4", "uint8x4", "unorm8x4", "uint8x4");
    const strand = layout(36, "float32x3", "snorm8x4", "snorm8x4", "uint8x4", "unorm8x4", "unorm8x4");
    const main = device.createShaderModule({ label: "rider", code: riderWgsl });
    const dark = device.createShaderModule({ label: "rider shadow", code: shadowWgsl });
    const depthStencil: GPUDepthStencilState = { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" };
    const lit = (label: string, vertex: string, fragment: string, buffers: GPUVertexBufferLayout[], cullMode: GPUCullMode) => device.createRenderPipelineAsync({
      label, layout: "auto", vertex: { module: main, entryPoint: vertex, buffers }, fragment: { module: main, entryPoint: fragment, targets: [{ format: hdr }] },
      multisample: { count: c.samples }, depthStencil, primitive: { cullMode },
    });
    const shadow = (label: string, entryPoint: string, buffers: GPUVertexBufferLayout[]) =>
      device.createRenderPipelineAsync({ label, layout: "auto", vertex: { module: dark, entryPoint, buffers }, depthStencil });
    const [a, b, d, e] = await Promise.all([
      lit("rider", "vs", "fs", solid, "back"), lit("strands", "hair", "threads", strand, "none"),
      shadow("rider shadow", "vs", solid), shadow("strands shadow", "hair", strand),
    ]);
    return { solid: a, strands: b, solidShadow: d, strandsShadow: e };
  }

  prepare(queue: GPUQueue) {
    const d = this.#data;
    this.pose.write(d);
    const o = JOINTS.length * 8;
    const { position: p, rotation: q } = this.board;
    d.set(q, o);
    d[o + 4] = 0.5 * (p[0] * q[3] + p[1] * q[2] - p[2] * q[1]);
    d[o + 5] = 0.5 * (-p[0] * q[2] + p[1] * q[3] + p[2] * q[0]);
    d[o + 6] = 0.5 * (p[0] * q[1] - p[1] * q[0] + p[2] * q[3]);
    d[o + 7] = -0.5 * (p[0] * q[0] + p[1] * q[1] + p[2] * q[2]);
    d[o + 8] = this.light.sky;
    d[o + 9] = this.light.sun;
    d[o + 10] = this.light.wet;
    d[o + 11] = Number(this.ghost);
    queue.writeBuffer(this.#bones, 0, d);
  }
  #record(pass: GPURenderPassEncoder, name: keyof Pipelines, { vertices, indices, count }: Buffers) {
    pass.setPipeline(this.#pipelines[name]);
    pass.setBindGroup(0, this.#group[name]);
    pass.setVertexBuffer(0, vertices);
    pass.setIndexBuffer(indices, "uint32");
    pass.drawIndexed(count);
  }
  shadow(pass: GPURenderPassEncoder) {
    if (this.ghost) return;
    this.#record(pass, "solidShadow", this.#mesh);
    if (this.#strands) this.#record(pass, "strandsShadow", this.#strands);
  }
  draw(pass: GPURenderPassEncoder) {
    this.#record(pass, "solid", this.#mesh);
    if (this.#strands && !this.ghost) this.#record(pass, "strands", this.#strands);
  }
}
