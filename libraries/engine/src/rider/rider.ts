/** Draws a rider and the board under them, skinned on the GPU. */
import { bakeTexture, frameWgsl, skyLookupWgsl, worldShadowWgsl } from "../gpu/device.ts";
import type { Actor, ActorContext } from "../renderer.ts";
import type { Quat, Vec3 } from "../math.ts";
import { boardMesh, type BoardMesh } from "./board.ts";
import { jointIndex, JOINTS, Pose, skeletonFor } from "./skeleton.ts";
import type { Character } from "./cast.ts";
import { BOARDS, DEFAULT_GEAR, OUTFITS, palette, type Gear } from "./gear.ts";
import { isCloth, KIND, PART, POINTS, PRECISION, type Model, type RiderMesh, type Strands } from "./mesh.ts";

const BONES = JOINTS.length + 1;
/** Half width of a strand whose look says 1, metres. */
const WIDEST = 0.00128;
const FLOATS = BONES * 8 + 11 * 4;
/** What a byte of 1 stands for in an expression, and in the distance from a fold to its print, metres. */
const SHIFT = 0.016;
const DRAPE = 0.06;

const skinWgsl = /* wgsl */ `
struct Bones {
  q: array<vec4f, ${BONES * 2}>,
  light: vec4f,  // sky, sun, wetness, ghost
  build: vec4f,  // height, extra shoulder width, light thrown up by snow, 1 when seen through the rider's own eyes
  mood: vec4f,   // smile, wind on loose cloth
  skin: vec4f,   // what turns the picture's skin into this rider's
  hair: vec4f, tips: vec4f, iris: vec4f, main: vec4f, second: vec4f, trim: vec4f, board: vec4f,
}
@group(0) @binding(1) var<storage, read> bones: Bones;
struct In {
  @location(0) position: vec3f,
  @location(1) normal: vec4f,
  @location(2) joints: vec4u,
  @location(3) weights: vec4f,
  @location(4) paint: vec4u,
  @location(5) uv: vec2f,
  @location(6) shift: vec4f,  // skin: how a blink moves it. Cloth: back to where its print was made
  @location(7) smile: vec4f,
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
  @location(6) shift: vec4f,    // how a blink moves it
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
/** How far the eyes are shut. The wave clock makes blinks reproducible when replaying a shot. Lids close faster than they reopen. */
fn blink() -> f32 {
  let phase = fract(frame.wave.w / 8.4) * 8.4;
  let t = phase - select(2.0, 5.2, phase > 4.0);
  return smoothstep(0.0, 0.082, t) * (1.0 - smoothstep(0.109, 0.26, t));
}
fn shaped(v: In) -> vec3f {
  return v.position + select(vec3f(0.0), v.shift.xyz * ${SHIFT} * blink() + v.smile.xyz * ${SHIFT} * bones.mood.x, v.paint.x == ${PART.head}u);
}
`;

const shadowWgsl = frameWgsl + skinWgsl + /* wgsl */ `
@vertex fn vs(v: In) -> @builtin(position) vec4f { return frame.shadow * vec4f(posed(v.joints, v.weights, shaped(v), v.normal.xyz).position, 1.0); }
@vertex fn hair(v: Hair) -> @builtin(position) vec4f {
  let p = posed(v.joints, v.weights, v.position, v.normal.xyz);
  let side = normalize(cross(turn(p.turn, v.tangent.xyz), frame.sun.xyz) + vec3f(1e-5));
  return frame.shadow * vec4f(p.position + side * v.tangent.w * max(v.look.z * ${WIDEST}, 0.0006), 1.0);
}`;

const riderWgsl = frameWgsl + worldShadowWgsl + skinWgsl + /* wgsl */ `
@group(0) @binding(2) var skyMap: texture_2d<f32>;
@group(0) @binding(3) var skySampler: sampler;
@group(0) @binding(4) var shadowMap: texture_depth_2d;
@group(0) @binding(5) var shadowSampler: sampler_comparison;
@group(0) @binding(6) var worldMap: texture_depth_2d;
// Skin as photographed, and for cloth: folds, creases, seams. Then normals in the bind pose.
@group(0) @binding(7) var picture: texture_2d<f32>;
@group(0) @binding(8) var relief: texture_2d<f32>;
@group(0) @binding(9) var crisp: sampler;
` + skyLookupWgsl + /* wgsl */ `
struct Out {
  @builtin(position) clip: vec4f,
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) bind: vec3f,
  @location(3) @interpolate(flat) part: u32,
  @location(4) care: vec3f,     // light, flesh or hem, slack
  @location(5) uv: vec2f,
  @location(6) print: vec3f,    // where cloth lay before it was draped
  // The bind pose's axes as they stand now. Two are enough to rebuild the third.
  @location(7) right: vec3f,
  @location(8) up: vec3f,
}
fn isCloth(part: u32) -> bool { return (part >= ${PART.suit}u && part <= ${PART.shorts}u) || part == ${PART.jacket}u || part == ${PART.trousers}u; }
@vertex fn vs(v: In) -> Out {
  let p = posed(v.joints, v.weights, shaped(v), v.normal.xyz);
  var o: Out;
  // Loose hems shiver in the wind.
  let t = frame.wave.w; let slack = f32(v.paint.w) / 255.0;
  let shiver = sin(t * 21.0 + v.position.y * 46.0 + v.position.x * 27.0) + 0.6 * sin(t * 33.0 - v.position.z * 61.0 + v.position.y * 19.0);
  o.position = p.position + p.normal * shiver * slack * bones.mood.y * 0.0035;
  o.clip = frame.viewProj * vec4f(o.position, 1.0);
  // Clothes worn over others are drawn as if they were a little closer, so that what lies beneath never cuts through.
  // Less so right in front of the wearer's own eyes, where that would take them past the lens.
  let over = min(select(select(0.0, 0.012, v.paint.x == ${PART.trousers}u), 0.05, v.paint.x == ${PART.jacket}u), distance(frame.eye.xyz, o.position) * 0.1);
  if (over > 0.0) { let front = frame.viewProj * vec4f(o.position + normalize(frame.eye.xyz - o.position) * over, 1.0); o.clip.z = front.z / front.w * o.clip.w; }
  // Board paint uses the same metre coordinates regardless of the rider's height.
  let size = select(bones.build.x, 1.0, v.paint.x == ${PART.board}u);
  o.normal = p.normal; o.bind = v.position / size; o.part = v.paint.x;
  o.care = vec3f(v.paint.yzw) / 255.0; o.uv = v.uv;
  o.print = o.bind + select(vec3f(0.0), v.shift.xyz * ${DRAPE} / size, isCloth(v.paint.x));
  o.right = turn(p.turn, vec3f(1.0, 0.0, 0.0)); o.up = turn(p.turn, vec3f(0.0, 1.0, 0.0));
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
  let shadow = shadowAt(position, N, true) * sunVis;
  let sun = frame.sunColor.rgb * 0.3 * max((nl + 0.3) / 1.3, 0.0) * shadow * (0.56 + 0.44 * open);
  let water = mix(mix(vec3f(0.03, 0.2, 0.24), vec3f(0.05, 0.3, 0.34), sunVis) * (0.5 + 0.5 * skyVis), frame.ambient.rgb * 0.5 + frame.sunColor.rgb * 0.1 * (0.3 + 0.7 * sunVis), bones.build.z);
  let hemi = mix(water, frame.ambient.rgb * (0.25 + 0.75 * skyVis), N.y * 0.5 + 0.5);
  let sea = step(0.01, frame.wave.y);
  let glow = frame.sunColor.rgb * vec3f(0.012, 0.062, 0.058) * sea * (0.35 + 0.65 * clamp(0.3 - N.z * 0.7, 0.0, 1.0)) * (1.0 - 0.45 * sunVis);
  let fill = (frame.ambient.rgb * 0.36 + frame.sunColor.rgb * vec3f(0.024, 0.021, 0.019)) * sea * (0.35 + 0.65 * nv);
  let warm = frame.horizon.rgb * 0.24 * pow(clamp(dot(N, normalize(vec3f(L.x, 0.1, L.z))) * 0.5 + 0.5, 0.0, 1.0), 2.0) * skyVis;
  let behind = pow(clamp(dot(-V, L), 0.0, 1.0), 3.0) * (1.0 - nv);
  let rim = pow(1.0 - nv, 3.0) * clamp(nl * 0.7 + 0.5, 0.0, 1.0) * clamp(dot(-V, L) + 0.35, 0.0, 1.0) * shadow;
  let light = (sun + (hemi * 0.92 + warm + glow + fill) * open * open * vec3f(1.12, 0.98, 0.9)) * mix(vec3f(1.0), vec3f(0.74, 0.76, 0.79), bones.light.z)
    + frame.sunColor.rgb * (vec3f(0.45, 0.234, 0.135) * behind * sunVis + 0.4 * rim);
  return vec4f(light, shadow * smoothstep(-0.2, 0.45, nl) * (0.3 + 0.7 * open));
}
@vertex fn hair(v: Hair) -> Lock {
  let p = posed(v.joints, v.weights, v.position + v.shift.xyz * 0.0127 * bones.build.x * blink(), v.normal.xyz);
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
  let outside = worldShadow(worldMap, shadowSampler, p, n);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return outside; }
  if (quick) { return outside * textureSampleCompareLevel(shadowMap, shadowSampler, uv, q.z + 0.0004); }
  var s = 0.0;
  for (var i = 0; i < 9; i++) {
    let o = (vec2f(f32(i % 3), f32(i / 3)) - 1.0) * 1.5 / f32(textureDimensions(shadowMap).x);
    s += textureSampleCompareLevel(shadowMap, shadowSampler, uv + o, q.z + 0.0004);
  }
  return outside * s / 9.0;
}

struct Paint { color: vec3f, rough: f32, shine: f32, bump: vec3f }

// Size of a pixel on the rider, metres. Measured once, because branches cannot measure it.
var<private> pixel: f32;
/** Coverage of a shape from its distance in metres. */
fn edge(d: f32) -> f32 { return clamp(0.5 - d / pixel, 0.0, 1.0); }
fn grit(p: vec3f) -> vec3f { return vec3f(noise(p), noise(p + 17.0), noise(p + 31.0)) - 0.5; }
// Distances on either side of a feature are signed. WGSL pow has no
// defined result for a negative base, even when the exponent is two.
fn falloff(d: f32) -> f32 { return exp(-(d * d)); }
/** A row of stitches where the distance is 0. */
fn stitch(d: f32, along: f32) -> f32 {
  return edge(abs(d) - 0.0005) * step(0.35, fract(along * 300.0)) * clamp(0.0014 / pixel - 0.3, 0.0, 1.0);
}

/** Skin: the photograph brought to the rider's own colour, with pores too fine for it. */
fn skinPaint(photo: vec3f, p: vec3f, face: bool) -> Paint {
  let c = photo * bones.skin.rgb;
  let near = clamp(0.0011 / pixel - 0.15, 0.0, 1.0);
  var bump = vec3f(0.0);
  if (near > 0.0) { bump = (grit(p * 1150.0) * 0.16 + grit(p * 420.0) * 0.1) * near; }
  var rough = 0.47; var shine = 0.72;
  if (face) {
    // The nose, the forehead and the lids carry the most oil.
    let oil = falloff(p.x / 0.02) * smoothstep(0.045, 0.075, p.z);
    rough = mix(0.46, 0.37, oil);
    // Lips are redder than any skin, smoother, and lined from top to bottom.
    let lips = smoothstep(1.22, 1.55, (photo.r / max(photo.g, 1e-3)) * bones.skin.a) * falloff((p.y - 1.566) / 0.016) * smoothstep(0.05, 0.065, p.z) * step(abs(p.x), 0.036);
    rough = mix(rough, 0.33, lips); shine = mix(shine, 1.15, lips);
    bump = mix(bump, vec3f((noise(vec3f(p.x * 900.0, p.y * 70.0, 2.0)) - 0.5) * 0.35 * near, 0.0, 0.0), lips);
  }
  return Paint(c, rough, shine, bump);
}

/** \`p\` is where the cloth lay when it was printed, \`hem\` the distance to its nearest cut edge, \`map\` its folds, creases and seams. */
fn clothPaint(part: u32, p: vec3f, hem: f32, map: vec3f) -> Paint {
  let x = abs(p.x);
  var c = bones.main.rgb; var rough = 0.52; var shine = 0.62;
  var sewn = 0.0;
  if (part == ${PART.suit}u) {
    // Springsuit: bright body, dark sides and shoulders, a pale line between.
    let yoke = 1.386 - 0.034 * smoothstep(0.02, 0.14, x) - p.y;
    let side = x - (0.082 + 0.05 * smoothstep(1.05, 1.38, p.y) + 0.018 * smoothstep(1.02, 0.86, p.y));
    let dark = max(max(side, -yoke), 0.972 + 2.4 * x * x - p.y);
    c = mix(c, bones.second.rgb, 1.0 - edge(dark));
    c = mix(c, bones.trim.rgb, edge(abs(dark + 0.0062) - 0.0026));
    sewn = stitch(abs(dark) - 0.0022, p.y * 0.9 + p.x * 0.4);
    if (bones.main.w != 0.0) { c = pattern(c, p, x); }
    // A covered zip down the back, with its tab.
    if (p.z < 0.0 && p.y > 1.05) {
      c = mix(c, bones.second.rgb * 0.7, edge(x - 0.0085));
      c = mix(c, vec3f(0.18), edge(x - 0.0012) * step(0.5, fract(p.y * 420.0)) * clamp(0.0016 / pixel - 0.2, 0.0, 1.0));
      c = mix(c, bones.trim.rgb, edge(max(x - 0.004, abs(p.y - 1.405) - 0.014)));
    }
  } else if (part == ${PART.vest}u) {
    // Surf shirt: bright body, dark shoulders and sleeves, two chest stripes.
    let line = p.y - 1.335 - 0.02 * smoothstep(0.0, 0.16, x);
    c = mix(c, bones.second.rgb, 1.0 - edge(line));
    c = mix(c, bones.trim.rgb, edge(abs(line + 0.013) - 0.0045) + edge(abs(line + 0.025) - 0.0018));
    sewn = stitch(abs(line) - 0.0022, p.x);
    rough = 0.58; shine = 0.5;
    if (bones.main.w != 0.0) { c = pattern(c, p, x); }
  } else {
    // Boardshorts: dark, a bright panel down the outside, a tied waistband and a pocket.
    let panel = max(abs(p.z + 0.004) - 0.03 - (0.95 - p.y) * 0.045, 0.1 - x);
    c = mix(bones.second.rgb * 1.15, bones.main.rgb, edge(panel));
    c = mix(c, bones.trim.rgb, edge(abs(panel) - 0.0024) * step(0.1, x));
    sewn = stitch(abs(panel) - 0.0052, p.y + p.z);
    let lace = length(vec2f(abs(x - 0.008 - (0.945 - p.y) * 0.22), max(abs(p.y - 0.918) - 0.026, 0.0)));
    c = mix(c, bones.trim.rgb, edge(lace - 0.0021) * step(0.0, p.z));
    rough = 0.74; shine = 0.42;
  }
  // A bound edge, and a pale stripe a finger's width above it.
  c = mix(c, bones.trim.rgb, edge(abs(hem - 0.0205) - 0.0028));
  c = mix(c, bones.second.rgb * 0.8, edge(hem - 0.0045));
  sewn = max(sewn, stitch(hem - 0.0138, (p.x + p.y + p.z) * 0.8));
  // A mark on the back, big enough to read from the chase camera: a setting sun, or three waves.
  if (part != ${PART.shorts}u && p.z < 0.0 && p.y > 1.1) {
    let at = p.xy - vec2f(0.0, 1.268); let r = length(at);
    let bars = abs(fract((at.y + 0.004) / 0.0125) - 0.5) * 0.0125 - mix(0.0052, 0.0012, clamp(-at.y / 0.05, 0.0, 1.0));
    let sun = max(r - 0.054, select(-1.0, -bars, at.y < 0.004));
    let k = (at.y - 0.008 * sin(at.x * 78.0)) / 0.027;
    let waves = max(abs(k - clamp(round(k), -1.0, 1.0)) * 0.027 - 0.0062 + abs(at.x) * 0.03, abs(at.x) - 0.075);
    c = mix(c, bones.trim.rgb, edge(select(waves, sun, part == ${PART.suit}u)));
  }
  c = mix(c, mix(c * 0.45, bones.trim.rgb, 0.25), sewn);
  // Knit, salt and wear: paler on the ridges, darker where it gathers.
  let near = clamp(0.0016 / pixel - 0.3, 0.0, 1.0);
  c *= (0.9 + 0.12 * noise(p * 46.0) + 0.08 * (noise(p * 700.0) - 0.5) * near) * mix(0.55, 1.0, map.g) * mix(0.92, 1.1, map.r);
  var bump = grit(p * 120.0) * 0.05;
  if (near > 0.0) {
    let rib = select(vec3f(sin(p.x * 3300.0), sin(p.y * 2100.0), sin(p.z * 3300.0)) * 0.07, vec3f(sin((p.x + p.y) * 2600.0), sin((p.y - p.x) * 2600.0), sin((p.z + p.y) * 2600.0)) * 0.11, part == ${PART.shorts}u);
    bump += (grit(p * 640.0) * 0.16 + rib) * near;
  }
  return Paint(c, rough, shine, bump);
}
/** Clothes for the snow: woven shells over padding, with taped seams. */
fn winterPaint(part: u32, p: vec3f, hem: f32, map: vec3f) -> Paint {
  let x = abs(p.x);
  var c = bones.main.rgb; var sewn = 0.0; var rough = 0.66; var shine = 0.5;
  if (part == ${PART.jacket}u) {
    let yoke = 1.3 - 0.05 * smoothstep(0.02, 0.16, x) - p.y;
    let arm = (x - 0.158 - bones.build.y) * 0.66 - (p.y - 1.412) * 0.75;
    c = mix(c, bones.second.rgb, edge(yoke));
    c = mix(c, bones.trim.rgb, edge(abs(yoke - 0.014) - 0.0075));
    c = mix(c, bones.main.rgb, edge(0.3 - arm) * step(0.17, x));
    sewn = stitch(abs(yoke) - 0.0026, p.x);
    if (p.z > 0.0) {
      // The storm flap over the zip, its pull and two slanted pockets.
      c = mix(c, c * 0.72, edge(abs(x - 0.0165) - 0.0012));
      let pocket = max(abs(x - 0.105 + (p.y - 1.04) * 0.25) - 0.0024, abs(p.y - 1.04) - 0.058);
      c = mix(c, bones.trim.rgb, edge(pocket));
    } else if (p.y > 1.05) {
      // Three peaks across the back.
      let at = p.xy - vec2f(0.0, 1.2); let peak = min(abs(at.x + 0.032) * 1.2 - 0.022, min(abs(at.x - 0.036) * 1.2 - 0.014, abs(at.x) * 1.2 - 0.05));
      c = mix(c, bones.trim.rgb, edge(max(abs(peak + at.y) - 0.0042, abs(at.y) - 0.052)));
    }
    c = mix(c, bones.second.rgb, edge(hem - 0.017) * step(0.4, arm));
  } else if (part == ${PART.trousers}u) {
    c = bones.second.rgb * 1.5 + 0.012; rough = 0.74;
    let flap = max(abs(p.z - 0.012) - 0.058, abs(p.y - 0.66) - 0.075);
    sewn = stitch(abs(flap) - 0.0045, p.y + p.z) * step(0.13, x);
    c = mix(c, c * 0.5, edge(abs(p.y - 0.705) - 0.0016) * edge(flap) * step(0.13, x));
    c = mix(c, bones.main.rgb, edge(abs(p.z + 0.01) - 0.0034) * step(0.1, x) * step(0.0, flap));
    c = mix(c, c * 0.62, smoothstep(0.17, 0.12, p.y));
  } else {
    c = mix(bones.second.rgb * 0.8 + 0.006, bones.trim.rgb, edge(abs(hem - 0.018) - 0.006));
    rough = 0.55;
  }
  c = mix(c, mix(c * 0.4, bones.trim.rgb, 0.2), sewn);
  let near = clamp(0.0016 / pixel - 0.3, 0.0, 1.0);
  c *= (0.94 + 0.08 * noise(p * 60.0)) * mix(0.5, 1.0, map.g) * mix(0.92, 1.1, map.r);
  // A ripstop grid, and the grain of the weave.
  let grid = max(smoothstep(0.92, 1.0, abs(sin((p.x + p.z) * 620.0))), smoothstep(0.92, 1.0, abs(sin(p.y * 620.0))));
  c *= 1.0 - 0.08 * grid * near;
  return Paint(c, rough, shine, grit(p * 90.0) * 0.045 + grit(p * 900.0) * 0.12 * near);
}
fn pattern(was: vec3f, p: vec3f, x: f32) -> vec3f {
  var c = was;
  if (bones.main.w == 1.0) {
    // Horizon: a cream yoke and two diagonal bands continuing across the sleeves.
    let stripe = p.y - 1.22 + 0.5 * p.x;
    c = mix(c, bones.second.rgb, edge(stripe + 0.048) * edge(0.95 - p.y));
    return mix(c, bones.trim.rgb, edge(abs(stripe) - 0.029) + edge(abs(stripe + 0.067) - 0.006));
  }
  // Nightfall: reflective chevrons along the ribcage.
  let panel = x - 0.09 + 0.15 * cos((p.y - 1.24) * 9.0) * 0.42;
  c = mix(c, bones.second.rgb, edge(-panel) * edge(0.95 - p.y));
  return mix(c, bones.trim.rgb, edge(abs(panel) - 0.006) * edge(0.95 - p.y));
}

/** \`d\` faces the way this part of the eye does, x towards the rider's left. \`look\` is the way to whoever is looking. */
fn eyePaint(d: vec2f, side: f32, look: vec3f) -> Paint {
  const IRIS = 0.47;
  var r = length(d);
  // The iris lies behind the cornea, so it shifts as the viewer moves.
  let q = d - look.xy / max(look.z, 0.35) * 0.09 * smoothstep(IRIS * 1.15, IRIS * 0.6, r);
  let a = atan2(q.y, q.x); let inner = -d.x * side;
  let vein = smoothstep(0.7, 0.8, noise(vec3f(a * 14.0, r * 6.0, 4.0))) * smoothstep(0.5, 0.95, r);
  // The white is never white: veined and pink in the corners.
  var col = mix(vec3f(0.50, 0.475, 0.45), vec3f(0.46, 0.24, 0.2), clamp(smoothstep(0.55, 1.0, r) * 0.55 + vein * 0.3, 0.0, 1.0));
  col = mix(col, vec3f(0.46, 0.25, 0.21), smoothstep(0.74, 0.92, inner));
  let k = length(q) / IRIS;
  let fibres = 0.6 + 0.6 * noise(vec3f(a * 13.0, k * 2.0, 2.0)) + 0.34 * noise(vec3f(a * 34.0, k * 5.0, 5.0));
  var iris = mix(bones.iris.rgb * vec3f(1.5, 1.15, 0.75), bones.iris.rgb, smoothstep(0.38, 0.7, k)) * fibres * 1.5;
  // Light entering the cornea pools on the far side of the iris.
  iris *= 0.7 + 0.9 * smoothstep(0.4, -0.5, dot(q, vec2f(0.4, 0.9)) / IRIS);
  iris *= 1.0 - 0.8 * smoothstep(0.76, 1.0, k);
  col = mix(col, iris, smoothstep(IRIS + 0.045, IRIS - 0.03, r));
  col = mix(col, vec3f(0.002), smoothstep(0.03, -0.03, length(q) - 0.17));
  return Paint(col, 0.09, 1.0, vec3f(0.0));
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
  return Paint(c, rough, mix(1.0, 0.2, pad), vec3f(0.0));
}

/** One highlight: how much of a light comes back off a surface this rough. */
fn glint(nh: f32, nl: f32, nv: f32, vh: f32, rough: f32) -> f32 {
  let a2 = pow(rough, 4.0);
  let d = nh * nh * (a2 - 1.0) + 1.0;
  let k = a2 * 0.5 + rough * 0.25;
  return a2 / (PI * d * d) * (0.04 + 0.96 * pow(1.0 - vh, 5.0)) * 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k)) * nl;
}

struct Surface {
  position: vec3f,
  normal: vec3f,  // with every pore and fold
  soft: vec3f,    // what light that has been under the skin sees
  flat: vec3f,
  bind: vec3f,
  open: f32,
  flesh: f32,     // metres behind the surface
  skin: f32, cloth: f32, eye: f32, board: f32,
}

fn shade(m: Paint, s: Surface) -> vec3f {
  let V = normalize(frame.eye.xyz - s.position); let L = frame.sun.xyz;
  let skyVis = bones.light.x; let sunVis = bones.light.y; let wet = bones.light.z;
  let soak = s.skin + s.cloth;
  // Water sits on skin and cloth in runs and beads, not as an even coat.
  let film = wet * soak * smoothstep(0.42, 0.72, noise(s.bind * vec3f(42.0, 13.0, 42.0) + 5.0)) * mix(1.0, 0.45, s.cloth) * mix(1.0, 0.4, smoothstep(1.49, 1.53, s.bind.y));
  var N = s.normal;
  let close = clamp(0.0011 / pixel - 0.25, 0.0, 1.0) * s.skin;
  var bead = 0.0;
  if (close > 0.0) {
    let cell = floor(s.bind * 190.0); let at = fract(s.bind * 190.0) - 0.5;
    let o = (vec3f(hash(cell), hash(cell + 3.0), hash(cell + 7.0)) - 0.5) * 0.5;
    let size = 0.08 + 0.2 * hash(cell + 11.0);
    let gap = length(at - o);
    bead = close * wet * step(0.84, hash(cell + 19.0)) * smoothstep(size, size * 0.7, gap);
    N = normalize(N + normalize(at - o + vec3f(1e-4)) * bead * 0.55);
  }
  if (dot(N, V) < 0.0) { N = normalize(N - V * dot(N, V) * 1.02); }
  let open = s.open * s.open;
  let shadow = shadowAt(s.position, s.flat, false) * sunVis;
  let nl = dot(N, L);
  // Wetness darkens cloth.
  let albedo = m.color * mix(vec3f(1.0), vec3f(0.74, 0.76, 0.79), wet * s.cloth);

  // Light spreads under skin, red the furthest, so each colour sees a softer surface than the last.
  let bounced = vec3f(dot(mix(N, s.soft, 0.85), L), dot(mix(N, s.soft, 0.55), L), dot(mix(N, s.soft, 0.35), L));
  let wrap = vec3f(0.26, 0.13, 0.09) * s.skin + vec3f(0.06) * s.cloth;
  let diffuse = max((mix(vec3f(nl), bounced, s.skin) + wrap) / (1.0 + wrap), vec3f(0.0)) * mix(vec3f(shadow), pow(vec3f(shadow), vec3f(0.72, 0.9, 0.95)), s.skin);
  let sunLight = frame.sunColor.rgb * 0.3 * diffuse * mix(1.0, 0.45 + 0.55 * s.open, 0.8);
  // Sky from above, sea light from below.
  let water = mix(mix(vec3f(0.03, 0.2, 0.24), vec3f(0.05, 0.3, 0.34), sunVis) * (0.5 + 0.5 * skyVis), frame.ambient.rgb * 0.5 + frame.sunColor.rgb * 0.1 * (0.3 + 0.7 * sunVis), bones.build.z);
  let hemi = mix(water, frame.ambient.rgb * (0.25 + 0.75 * skyVis), N.y * 0.5 + 0.5);
  // The wave glows on the side that faces it, and light bouncing about the barrel fills the rest.
  let sea = step(0.01, frame.wave.y);
  let glow = frame.sunColor.rgb * vec3f(0.012, 0.062, 0.058) * sea * (0.35 + 0.65 * clamp(-N.z * 0.7 + 0.3, 0.0, 1.0)) * (1.0 - 0.45 * sunVis);
  let fill = (frame.ambient.rgb * 0.36 + frame.sunColor.rgb * vec3f(0.024, 0.021, 0.019)) * sea * (0.35 + 0.65 * clamp(dot(N, V), 0.0, 1.0));
  let warm = frame.horizon.rgb * 0.24 * pow(clamp(dot(N, normalize(vec3f(L.x, 0.1, L.z))) * 0.5 + 0.5, 0.0, 1.0), 2.0) * skyVis;
  // Creases in skin glow red instead of going grey.
  let crease = mix(vec3f(open), pow(vec3f(max(s.open, 0.02)), vec3f(1.1, 1.5, 1.7)), s.skin);
  var color = albedo * (sunLight + (hemi * 0.92 + warm + glow + fill) * crease * mix(vec3f(1.0), vec3f(1.3, 0.96, 0.87), s.skin));
  let nv = clamp(dot(N, V), 0.03, 1.0);
  // Light that comes straight through ears, nostrils and fingers.
  let through = exp(-s.flesh * vec3f(120.0, 300.0, 460.0)) * max((dot(-s.soft, L) + 0.35) / 1.35, 0.0) * s.skin;
  color += albedo * frame.sunColor.rgb * through * sunVis * 0.36;
  color += albedo * frame.sunColor.rgb * vec3f(0.5, 0.26, 0.15) * pow(clamp(dot(-V, L), 0.0, 1.0), 3.0) * (1.0 - nv) * sunVis * s.skin * 0.25;

  let H = normalize(V + L);
  let nh = max(dot(N, H), 0.0); let vh = max(dot(V, H), 0.0); let front = max(nl, 0.0);
  let rough = max(m.rough, 0.07);
  // Skin shines twice: a tight gleam off the oil and a broad one off the surface under it.
  let gleam = mix(glint(nh, front, nv, vh, rough), glint(nh, front, nv, vh, rough) * 0.55 + glint(nh, front, nv, vh, min(rough * 1.55, 0.95)) * 0.6, s.skin);
  color += frame.sunColor.rgb * min(gleam * m.shine, 5.0) * shadow * mix(1.0, s.open, soak);
  let gloss = max(film * 0.5, bead);
  color += frame.sunColor.rgb * min(glint(nh, front, nv, vh, 0.2) * gloss, 3.0) * shadow;
  let R = reflect(-V, N);
  let env = mix(water * 0.6, skyColor(normalize(vec3f(R.x, abs(R.y) + 0.02, R.z)), 2.0 + rough * 6.0) * skyVis, smoothstep(-0.15, 0.2, R.y));
  let graze = pow(1.0 - nv, 5.0);
  color += env * ((0.04 + (max(1.0 - rough, 0.04) - 0.04) * graze) * m.shine + film * (0.03 + 0.5 * graze)) * open;
  // Cloth fibres catch light edge-on.
  color += albedo * (hemi + frame.sunColor.rgb * 0.05 * shadow) * s.cloth * pow(1.0 - nv, 3.0) * 0.6 * open;
  // A thin bright edge from the sun behind separates the rider from the water.
  let rim = pow(1.0 - nv, 3.0) * clamp(nl * 0.7 + 0.5, 0.0, 1.0) * clamp(dot(-V, L) + 0.35, 0.0, 1.0);
  color += frame.sunColor.rgb * mix(vec3f(0.4), albedo, 0.5) * rim * 0.42 * shadow;
  let dist = distance(frame.eye.xyz, s.position);
  return mix(color, frame.horizon.rgb, 1.0 - exp(-max(dist - 40.0, 0.0) * frame.horizon.w));
}

@fragment fn fs(in: Out) -> @location(0) vec4f {
  // Nobody sees their own face. It still casts a shadow.
  if (bones.build.w > 0.5 && (in.part == ${PART.head}u || in.part == ${PART.eye}u)) { discard; }
  // At an outline, samples can fall outside the triangle and its values out of range.
  var v = in; v.care = saturate(in.care);
  pixel = max(length(fwidth(v.bind)) * 0.75, 1e-5);
  let photo = textureSample(picture, crisp, v.uv).rgb;
  let bumps = textureSample(relief, crisp, v.uv).xyz * 2.0 - 1.0;
  let smooth_ = textureSampleBias(relief, crisp, v.uv, 3.6).xyz * 2.0 - 1.0;
  let flat = normalize(v.normal);
  let V = normalize(frame.eye.xyz - v.position);
  if (bones.light.w > 0.5) {
    // Screen-door transparency keeps depth testing against the wave and live rider.
    if ((u32(v.clip.x) + u32(v.clip.y)) % 2u == 0u) { discard; }
    let rim = 1.0 - abs(dot(flat, V));
    return vec4f(mix(vec3f(0.045, 0.43, 0.51), vec3f(0.57, 0.93, 0.95), rim), 1.0);
  }
  let right = normalize(v.right); let back = normalize(cross(right, v.up)); let axes = mat3x3f(right, cross(back, right), back);
  let skin = v.part == ${PART.skin}u || v.part == ${PART.head}u; let cloth = isCloth(v.part);
  var m: Paint; var N = flat; var soft = flat; var open = v.care.x;
  if (skin) {
    m = skinPaint(photo, v.bind, v.part == ${PART.head}u);
    // In the cold nothing below the chin is bare: a base layer shows where the jacket opens.
    if (bones.build.z > 0.5 && v.bind.y < 1.53 - 0.6 * max(v.bind.z - 0.05, 0.0)) { m = Paint(bones.second.rgb * 0.7 + 0.004, 0.8, 0.3, grit(v.bind * 400.0) * 0.1); }
  } else if (cloth) {
    let map = select(1.055 * pow(photo, vec3f(1.0 / 2.4)) - 0.055, photo * 12.92, photo < vec3f(0.0031));
    if (v.part >= ${PART.jacket}u) { m = winterPaint(v.part, v.print, v.care.y * 0.051, map); } else { m = clothPaint(v.part, v.print, v.care.y * 0.051, map); } open *= mix(0.45, 1.0, map.g);
  } else if (v.part == ${PART.glove}u) {
    m = winterPaint(v.part, v.bind, v.care.y * 0.051, vec3f(0.5, 1.0, 0.5));
  } else if (v.part == ${PART.eye}u) {
    m = eyePaint(vec2f(v.uv.x, 1.0 - v.uv.y) * 2.0 - 1.0, sign(v.bind.x), transpose(axes) * V); open = smoothstep(0.05, 0.75, open);
  } else {
    m = boardPaint(v.bind, normalize(transpose(axes) * flat));
  }
  let worn = cloth || v.part == ${PART.glove}u;
  if (skin || worn) { N = normalize(axes * (normalize(bumps) + m.bump)); soft = normalize(axes * smooth_ + flat * 0.05); }
  return vec4f(shade(m, Surface(v.position, N, soft, flat, v.bind, open, v.care.y * 0.05, f32(skin), f32(worn), f32(v.part == ${PART.eye}u), f32(v.part == ${PART.board}u))), 1.0);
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
    // The band that ties it.
    if (seed > 0.998) { color = bones.main.rgb * (0.7 + 0.3 * fine); }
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
const ribbons = (device: GPUDevice, { points, normals, looks }: Strands, share: number, fits: (p: Vec3) => boolean): Buffers => {
  const all = looks.length / 8;
  const under = (i: number) => {
    for (let k = 0; k < POINTS; k++) {
      const q = (i * POINTS + k) * 4;
      if (points[q + 3]! < 0 && !fits([points[q]! / PRECISION, points[q + 1]! / PRECISION, points[q + 2]! / PRECISION])) return false;
    }
    return true;
  };
  // The rest are left out evenly, and those that stay grow wider to cover for them.
  const chosen = Array.from({ length: all }, (_, i) => i).filter((i) => looks[i * 8] !== KIND.hair || (Math.floor(i * share) !== Math.floor((i + 1) * share) && under(i)));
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
    const kind = looks[strand * 8]!;
    const width = looks[strand * 8 + 2]! * (kind === KIND.hair ? Math.min(1.6, 1 / Math.sqrt(share)) : 1);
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
        small.set([kind, looks[strand * 8 + 1]!, Math.min(255, width), Math.round((k / (POINTS - 1)) * 255)], o + 28);
        small.set(looks.subarray(strand * 8 + 4, strand * 8 + 8), o + 32);
      }
      if (k === POINTS - 1) continue;
      const v = (s * POINTS + k) * 2;
      for (const i of [v, v + 1, v + 2, v + 2, v + 1, v + 3]) index[cursor++] = i;
    }
  });
  return { vertices: fill(device, bytes, GPUBufferUsage.VERTEX), indices: fill(device, index, GPUBufferUsage.INDEX), count: cursor };
};

const upload = (device: GPUDevice, meshes: (RiderMesh | BoardMesh)[]): Buffers => {
  const STRIDE = 40;
  const total = meshes.reduce((n, m) => n + m.positions.length / 3, 0);
  const triangles = meshes.reduce((n, m) => n + m.indices.length, 0);
  const bytes = new ArrayBuffer(total * STRIDE);
  const floats = new Float32Array(bytes);
  const signed = new Int8Array(bytes);
  const small = new Uint8Array(bytes);
  const places = new Uint16Array(bytes);
  const index = new Uint32Array(triangles);
  const byte = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 127);
  let base = 0;
  let cursor = 0;
  for (const m of meshes) {
    const n = m.positions.length / 3;
    for (let i = 0; i < n; i++) {
      const o = (base + i) * STRIDE;
      floats.set(m.positions.subarray(i * 3, i * 3 + 3), o / 4);
      for (let k = 0; k < 3; k++) signed[o + 12 + k] = Math.round(m.normals[i * 3 + k]! * 127);
      small.set(m.joints.subarray(i * 4, i * 4 + 4), o + 16);
      small.set(m.weights.subarray(i * 4, i * 4 + 4), o + 20);
      small.set(m.paint.subarray(i * 4, i * 4 + 4), o + 24);
      if (!("uv" in m)) continue;
      for (let k = 0; k < 2; k++) places[(o + 28) / 2 + k] = Math.round(Math.max(0, Math.min(1, m.uv[i * 2 + k]!)) * 65535);
      const part = m.paint[i * 4]!;
      const cloth = isCloth(part);
      for (let k = 0; k < 3; k++) {
        const q = i * 3 + k;
        signed[o + 32 + k] = cloth ? byte(m.print[q]! / DRAPE) : byte(m.blink[q]! / SHIFT);
        signed[o + 36 + k] = byte(m.smile[q]! / SHIFT);
      }
    }
    for (const i of m.indices) index[cursor++] = base + i;
    base += n;
  }
  return { vertices: fill(device, bytes, GPUBufferUsage.VERTEX), indices: fill(device, index, GPUBufferUsage.INDEX), count: cursor };
};

/** Puts a picture on the GPU with its mipmaps, at half size where memory is short. */
const wear = async (c: ActorContext, source: ImageBitmap, format: GPUTextureFormat) => {
  const { device } = c.gpu;
  const size = [source.width, source.height];
  const flat = device.createTexture({ size, format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  device.queue.copyExternalImageToTexture({ source }, { texture: flat }, size);
  const k = c.quality.name === "low" ? 2 : 1;
  const texture = await bakeTexture(c.gpu, {
    label: "rider picture", width: source.width / k, height: source.height / k, format, resources: [flat.createView(), device.createSampler({ minFilter: "linear", magFilter: "linear" })],
    code: `@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
fn bake(uv: vec2f) -> vec4f { return textureSampleLevel(source, smp, uv, 0.0); }`,
  });
  flat.destroy();
  return texture;
};

type Pipelines = Record<"solid" | "strands" | "solidShadow" | "strandsShadow", GPURenderPipeline>;

type RiderOptions = {
  board?: boolean;
  /** Whether a place on the head, in the bind pose, is free for hair. Headgear leaves out the strands that would poke through it. */
  fits?: (p: Vec3) => boolean;
};

export class Rider implements Actor {
  static #pipelineCache = new WeakMap<ActorContext, Promise<Pipelines>>();
  readonly pose: Pose;
  readonly character: Character;
  ghost = false;
  /** Leaves the head out of the picture, but not out of the shadow, for a camera at the rider's eyes. */
  firstPerson = false;
  #gear: Gear = DEFAULT_GEAR;
  board: { position: Vec3; rotation: Quat } = { position: [0, 0, 0], rotation: [0, 0, 0, 1] };
  /** Share of sky and sun reaching the rider, how wet they are, and how much snow lies round them. */
  light: { sky: number; sun: number; wet: number; snow?: number } = { sky: 1, sun: 1, wet: 0.6 };
  /** How broadly they smile, and how hard the wind pulls at loose cloth, 0 to 1. */
  mood = { smile: 0.12, wind: 0.3 };
  #data = new Float32Array(FLOATS);
  #bones: GPUBuffer;
  #mesh: Buffers;
  #strands: Buffers;
  #pipelines: Pipelines;
  #group: Record<keyof Pipelines, GPUBindGroup>;

  private constructor(c: ActorContext, who: Character, { mesh, color, relief }: { mesh: RiderMesh; color: GPUTexture; relief: GPUTexture }, pipelines: Pipelines, options: RiderOptions) {
    const { device } = c.gpu;
    this.character = who;
    this.pose = new Pose(skeletonFor(who.build), who.style);
    const { colors: k, build } = who;
    this.#data.set([
      build.height, build.shoulders, 0, 0, 0, 0, 0, 0, ...k.skin.map((v, i) => v / mesh.tone[i]!), mesh.tone[1] / mesh.tone[0],
      ...k.hair, 0, ...k.hairTips, 1, ...k.iris, 1,
    ], BONES * 8 + 4);
    this.equip();
    this.#mesh = upload(device, options.board === false ? [mesh] : [mesh, boardMesh(JOINTS.length)]);
    this.#strands = ribbons(device, mesh.strands, c.detail, options.fits ?? (() => true));
    this.#bones = device.createBuffer({ size: FLOATS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.#pipelines = pipelines;
    const shared = [{ binding: 0, resource: { buffer: c.frame } }, { binding: 1, resource: { buffer: this.#bones } }];
    const lit = [
      ...shared, { binding: 2, resource: c.sky.createView() }, { binding: 3, resource: c.skySampler },
      { binding: 4, resource: c.shadow.createView() }, { binding: 5, resource: c.shadowSampler }, { binding: 6, resource: c.world.createView() },
      { binding: 7, resource: color.createView() }, { binding: 8, resource: relief.createView() }, { binding: 9, resource: c.sampler },
    ];
    const group = (name: keyof Pipelines, entries: GPUBindGroupEntry[]) => device.createBindGroup({ layout: pipelines[name].getBindGroupLayout(0), entries });
    this.#group = { solid: group("solid", lit), strands: group("strands", lit.filter(({ binding }) => ![2, 3, 7, 8, 9].includes(binding))), solidShadow: group("solidShadow", shared), strandsShadow: group("strandsShadow", shared) };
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

  static async create(c: ActorContext, who: Character, model: Model, options: RiderOptions = {}) {
    let pipelines = this.#pipelineCache.get(c);
    if (!pipelines) {
      pipelines = this.#compile(c);
      this.#pipelineCache.set(c, pipelines);
    }
    const [color, relief, ready] = await Promise.all([wear(c, model.color, "rgba8unorm-srgb"), wear(c, model.relief, "rgba8unorm"), pipelines]);
    return new Rider(c, who, { mesh: model.mesh, color, relief }, ready, options);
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
    const solid = layout(40, "float32x3", "snorm8x4", "uint8x4", "unorm8x4", "uint8x4", "unorm16x2", "snorm8x4", "snorm8x4");
    const strand = layout(36, "float32x3", "snorm8x4", "snorm8x4", "uint8x4", "unorm8x4", "unorm8x4", "snorm8x4");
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
    d[o + 14] = this.light.snow ?? 0;
    d[o + 15] = Number(this.firstPerson);
    d[o + 16] = this.mood.smile;
    d[o + 17] = this.mood.wind;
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
    this.#record(pass, "strandsShadow", this.#strands);
  }
  draw(pass: GPURenderPassEncoder) {
    this.#record(pass, "solid", this.#mesh);
    if (!this.ghost && !this.firstPerson) this.#record(pass, "strands", this.#strands);
  }
}
