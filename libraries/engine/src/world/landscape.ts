/**
 * Land and everything that grows or lies on it. Any location can use it: hand over ground, a list of
 * placements and a palette. Draws lit, into the wide shadow map, and upside down for water to mirror.
 */
import { bakeTexture, frameWgsl, skyLookupWgsl, worldShadowWgsl, type Gpu } from "../gpu/device.ts";
import { noiseWgsl } from "../gpu/noise.wgsl.ts";
import type { Quat, Vec3 } from "../math.ts";
import type { Actor, ActorContext } from "../renderer.ts";

/** Haze that thickens with distance and lies in the low ground, glowing under the sun. Needs `hazeOf`, its colour. */
const thickAir = /* wgsl */ `
fn air(c: vec3f, p: vec3f) -> vec3f {
  let away = p - frame.eye.xyz;
  let dist = length(away);
  let d = away / max(dist, 0.001);
  let low = max(min(p.y, frame.eye.y) - frame.mirror.x, 0.0);
  let pool = 1.0 + 1.6 * exp(-low * 0.16);
  let high = exp(-max(p.y - frame.mirror.x, 0.0) * 0.0035);
  let amount = 1.0 - exp(-max(dist - 6.0, 0.0) * frame.horizon.w * pool * (0.35 + 0.65 * high));
  let s = max(dot(d, frame.sun.xyz), 0.0);
  let glow = frame.sunColor.rgb * (0.022 * pow(s, 3.0) + 0.05 * pow(s, 14.0));
  // Blue scatters out of the way first, so far shapes cool before they fade.
  let through = pow(vec3f(1.0 - amount), vec3f(0.82, 0.95, 1.12));
  return c * through + (hazeOf(d) + glow) * (1.0 - through);
}
`;
export const airWgsl = "fn hazeOf(d: vec3f) -> vec3f { return frame.horizon.rgb; }\n" + thickAir;
/** The same, fading into the very sky that stands behind. Needs `skyMap` and `skySampler`. */
const skyAirWgsl = skyLookupWgsl + "fn hazeOf(d: vec3f) -> vec3f { return mix(frame.horizon.rgb, skyColor(normalize(vec3f(d.x, max(d.y, 0.0) * 0.5 + 0.03, d.z)), 5.0), 0.7); }\n" + thickAir;

/** Height, slope and tone of weathered rock, and of river pebbles. Both tile. */
export const bakeStone = (gpu: Gpu, size = 1024) => bakeTexture(gpu, {
  label: "stone", width: size, height: size, format: "rgba8unorm", code: noiseWgsl + /* wgsl */ `
// Rock breaks along planes. Every cell is a flat face with a tilt, a depth and a tone of its own, set hard against the next.
fn faces(p: vec2f, period: vec2f, seed: f32) -> vec4f {
  let i = floor(p); let f = p - i; var a = 9.0; var b = 9.0; var face = vec3f(0.0);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let o = vec2f(f32(x), f32(y)); let q = i + o; let id = q - floor(q / period) * period + seed;
    let r = hash2(id); let to = o + 0.1 + 0.8 * r - f;
    // Nearer to a box than to a circle: joints in rock meet at right angles.
    let d = max(abs(to.x), abs(to.y)) + 0.35 * min(abs(to.x), abs(to.y));
    if (d < a) { b = a; a = d; let k = hash2(id + 37.0); face = vec3f(k.x, dot(to, hash2(id + 71.0) - 0.5), k.y); } else if (d < b) { b = d; }
  } }
  // Neighbours meet at the joint, so that a break shows as two lit planes and not as a bright hairline.
  return vec4f(face * vec3f(1.0, smoothstep(0.0, 0.3, b - a), 1.0), b - a);
}
fn h(uv: vec2f) -> f32 {
  let warp = vec2f(tileFbm(uv * 3.0, 3.0, 5), tileFbm(uv * 3.0 + 1.7, 3.0, 5));
  let broad = tileFbm(uv * 2.0 + warp * 0.3, 2.0, 5);
  // Beds lie flat, so the blocks are wider than they are tall.
  let block = faces(uv * vec2f(3.0, 5.0) + warp * 0.35, vec2f(3.0, 5.0), 0.0);
  let slab = faces(uv * vec2f(8.0, 13.0) + warp * 0.8, vec2f(8.0, 13.0), 11.0);
  let chip = faces(uv * vec2f(23.0, 31.0) + warp * 1.9, vec2f(23.0, 31.0), 23.0);
  let worn = smoothstep(-0.25, 0.3, broad);
  let crack = (1.0 - smoothstep(0.0, 0.035, block.w)) * smoothstep(-0.05, 0.3, warp.x + 0.12);
  return broad * 0.5 + block.y * 1.5 + slab.y * 0.72 * (0.35 + 0.65 * worn)
    + chip.y * 0.27 * worn - crack * 0.1 + tileFbm(uv * 44.0, 44.0, 4) * 0.075;
}
fn bake(uv: vec2f) -> vec4f {
  let e = 1.0 / ${size}.0;
  let a = h(uv); let dx = h(uv + vec2f(e, 0.0)) - h(uv - vec2f(e, 0.0)); let dy = h(uv + vec2f(0.0, e)) - h(uv - vec2f(0.0, e));
  var n = vec2f(dx, dy) * 27.0;
  n /= 1.0 + 1.3 * length(n);
  return vec4f(clamp(0.6 + a * 0.4, 0.0, 1.0), clamp(0.5 - n.x, 0.0, 1.0), clamp(0.5 - n.y, 0.0, 1.0), 0.5 + tileFbm(uv * 2.0 + 7.0, 2.0, 5) * 0.9);
}` });

export const bakePebbles = (gpu: Gpu, size = 1024) => bakeTexture(gpu, {
  label: "pebbles", width: size, height: size, format: "rgba8unorm", code: noiseWgsl + /* wgsl */ `
// Nearest stone: distance from its edge, and a number of its own.
fn stones(p: vec2f, period: f32) -> vec3f {
  let i = floor(p); let f = p - i; var a = 9.0; var b = 9.0; var id = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let o = vec2f(f32(x), f32(y)); let r = hash2(wrap2(i + o, period));
    let q = o + 0.12 + 0.76 * r - f; let turn = r.x * 6.28; let s = mat2x2f(cos(turn), sin(turn), -sin(turn), cos(turn)) * q * vec2f(0.82, 1.2);
    let d = length(s);
    if (d < a) { b = a; a = d; id = fract(r.x * 7.31 + r.y * 3.7); } else if (d < b) { b = d; }
  } }
  return vec3f(b - a, a, id);
}
fn surface(uv: vec2f) -> vec2f {
  let warp = vec2f(tileFbm(uv * 8.0, 8.0, 3), tileFbm(uv * 8.0 + 3.1, 8.0, 3)) * 0.5;
  let big = stones(uv * 7.0 + warp * 0.5, 7.0); let small = stones(uv * 19.0 + warp, 19.0); let grit = stones(uv * 47.0, 47.0);
  let dome = smoothstep(0.03, 0.5, big.x) * step(0.42, big.z); let fill = smoothstep(0.02, 0.42, small.x) * 0.55; let sand = smoothstep(0.0, 0.4, grit.x) * 0.22;
  let top = max(dome * (0.8 + 0.2 * big.z), max(fill * (0.6 + 0.4 * small.z), sand));
  let tone = select(select(grit.z * 0.4 + 0.25, small.z, fill > sand), big.z * 1.6 - 0.62, dome >= max(fill, sand));
  return vec2f(top + tileFbm(uv * 60.0, 60.0, 2) * 0.05, tone);
}
fn bake(uv: vec2f) -> vec4f {
  let e = 1.0 / ${size}.0; let a = surface(uv);
  let n = vec2f(surface(uv + vec2f(e, 0.0)).x - a.x, surface(uv + vec2f(0.0, e)).x - a.x) * 13.0;
  return vec4f(clamp(a.x, 0.0, 1.0), clamp(0.5 - n.x, 0.0, 1.0), clamp(0.5 - n.y, 0.0, 1.0), clamp(a.y, 0.0, 1.0));
}` });

/** An image with transparent parts, its colours already multiplied by alpha so that edges never pick up a fringe. */
const loadPicture = async (gpu: Gpu, url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load the scenery (${response.status}).`);
  const bitmap = await createImageBitmap(await response.blob(), { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" });
  const { width, height } = bitmap;
  const flat = gpu.device.createTexture({
    size: [width, height], format: "rgba8unorm-srgb",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  gpu.device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: flat, premultipliedAlpha: true }, [width, height]);
  const texture = await bakeTexture(gpu, {
    label: "foliage", width, height, format: "rgba8unorm-srgb", resources: [flat.createView()],
    code: `@group(0) @binding(0) var source: texture_2d<f32>;
fn bake(uv: vec2f) -> vec4f { return textureLoad(source, vec2i(uv * vec2f(textureDimensions(source))), 0); }`,
  });
  flat.destroy();
  bitmap.close();
  return texture;
};

type Piece = { first: number; count: number; base: number; size: number; /** Grows upwards from its origin, and has leaves. */ plant: boolean };
const KIT = 20;
/** Models and leaves made by scenery/nature.py. */
const loadKit = async (gpu: Gpu, root: string) => {
  const [response, foliage] = await Promise.all([fetch(`${root}/nature.bin`), loadPicture(gpu, `${root}/foliage.webp`)]);
  if (!response.ok) throw new Error(`Could not load the scenery (${response.status}).`);
  const data = await response.arrayBuffer();
  const length = new DataView(data).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length))) as { name: string; size: number; vertices: number; indices: number; top: number; at: number }[];
  const vertices = new Uint8Array(head.reduce((n, h) => n + h.vertices, 0) * KIT);
  const indices = new Uint16Array(Math.ceil(head.reduce((n, h) => n + h.indices, 0) / 2) * 2);
  const pieces = new Map<string, Piece>();
  let base = 0, first = 0;
  for (const h of head) {
    const at = 4 + length + h.at;
    vertices.set(new Uint8Array(data, at, h.vertices * KIT), base * KIT);
    indices.set(new Uint16Array(data, at + h.vertices * KIT, h.indices), first);
    pieces.set(h.name, { first, count: h.indices, base, size: h.size, plant: h.top > h.size * 0.98 && !/^(boulder|cobble|crag)/.test(h.name) });
    base += h.vertices; first += h.indices;
  }
  return { vertices: upload(gpu.device, vertices, GPUBufferUsage.VERTEX), indices: upload(gpu.device, indices, GPUBufferUsage.INDEX), pieces, foliage };
};

const upload = (device: GPUDevice, data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: number) => {
  const buffer = device.createBuffer({ size: Math.max(4, Math.ceil(data.byteLength / 4) * 4), usage: usage | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(buffer, 0, data);
  return buffer;
};

/** Bytes per point of ground: position, normal, then look. */
const SOIL = 20;
/** Ground under construction. `look` is plants or soil, snow or surf, wetness and openness to the sky, each 0 to 1. */
export class Ground {
  #data: ArrayBuffer;
  #floats: Float32Array;
  #bytes: Int8Array;
  #looks: Uint8Array;
  #count = 0;
  readonly triangles: number[] = [];
  readonly chunks: Chunk[] = [];
  #from = 0;
  constructor(points: number) {
    this.#data = new ArrayBuffer(points * SOIL);
    this.#floats = new Float32Array(this.#data);
    this.#bytes = new Int8Array(this.#data);
    this.#looks = new Uint8Array(this.#data);
  }
  /** `shade` is how much of the sun distant land hides, for what the shadow map does not reach. */
  point(p: Vec3, n: Vec3, look: readonly [number, number, number, number], shade = 0) {
    const id = this.#count++;
    this.#floats.set(p, id * 5);
    for (let i = 0; i < 3; i++) this.#bytes[id * SOIL + 12 + i] = Math.round(n[i]! * 127);
    this.#bytes[id * SOIL + 15] = Math.round(Math.min(1, Math.max(0, shade)) * 127);
    for (let i = 0; i < 4; i++) this.#looks[id * SOIL + 16 + i] = Math.round(Math.min(1, Math.max(0, look[i]!)) * 255);
    return id;
  }
  quad(a: number, b: number, c: number, d: number) { this.triangles.push(a, b, c, c, b, d); }
  /** Ends a piece that is drawn or skipped as a whole. */
  cut(center: Vec3, radius: number) {
    this.chunks.push({ center, radius, first: this.#from, count: this.triangles.length - this.#from });
    this.#from = this.triangles.length;
  }
  get bytes() { return new Uint8Array(this.#data, 0, this.#count * SOIL); }
}
type Chunk = { center: Vec3; radius: number; first: number; count: number };

export type Placement = {
  /** Name of a model in the kit. Those with a "Far" or "Card" version switch to it with distance. */
  model: string;
  position: Vec3;
  rotation: Quat;
  /** Metres from the middle of the model to its farthest corner for stones; height for plants. */
  scale: number;
  tint?: Vec3;
  /** For plants: how much of the sun distant land hides. */
  shade?: number;
};
export type Palette = { stone: Vec3; warm: Vec3; soil: Vec3; moss: Vec3; leaves: Vec3; bounce: Vec3; wind: number; /** Metres of wet rock above still water. */ tide: number; /** Loose ground without plants. Stone and warm grit by default. */ sand?: Vec3; /** Share of the location's haze that lies over the land. 1 by default. */ mist?: number; /** Snow lying on trees and rocks, 0 to 1. None by default. */ snow?: number; /** Leaves closer to the lens than this many metres dissolve, for a camera that may end up among them. */ clear?: number };

const rgb = (v: Vec3) => `vec3f(${v.map((x) => x.toFixed(4)).join(", ")})`;
const wgsl = (k: Palette, repeat: number) => frameWgsl + worldShadowWgsl + skyAirWgsl.replaceAll("frame.horizon.w", `(frame.horizon.w * ${(k.mist ?? 1).toFixed(3)})`) + /* wgsl */ `
@group(0) @binding(8) var skyMap: texture_2d<f32>;
@group(0) @binding(9) var skySampler: sampler;
@group(0) @binding(1) var stoneMap: texture_2d<f32>;
@group(0) @binding(2) var pebbleMap: texture_2d<f32>;
@group(0) @binding(3) var leafMap: texture_2d<f32>;
@group(0) @binding(4) var repeat: sampler;
@group(0) @binding(5) var worldMap: texture_depth_2d;
@group(0) @binding(6) var compare: sampler_comparison;
// Where the land stands along x and z, and the middle of the stretch that is drawn.
@group(0) @binding(7) var<uniform> place: vec4f;
fn home(p: vec3f) -> vec3f {
  let x = p.x + place.x;
  return vec3f(x + ${repeat.toFixed(1)} * round((place.z - x) / ${Math.max(1, repeat).toFixed(1)}), p.y, p.z + place.y);
}
// Set where no leaves will be drawn, which lets hidden pixels be rejected before shading.
override OPAQUE: bool = false;
// Off on slower devices: one projection of each map instead of two, and the fine one only up close.
override FINE: bool = true;

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) look: vec4f,
  @location(3) uv: vec2f,
  @location(4) @interpolate(flat) kind: u32,   // 0 stone, 1 leaves, 2 bark, 3 ground
  @location(5) @interpolate(flat) tint: vec4f,
}
struct Model {
  @location(0) p: vec4f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) c: vec4f,
  @location(4) at: vec4f, @location(5) turn: vec4f, @location(6) tint: vec4f,
}
fn spin(q: vec4f, v: vec3f) -> vec3f { let t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }
fn placed(v: Model) -> vec3f {
  let root = home(v.at.xyz);
  var p = root + spin(v.turn, v.p.xyz) * v.at.w;
  // Gusts roll through the trees. Each tip has a flutter of its own.
  let t = frame.wave.w * ${k.wind.toFixed(2)};
  let gust = 0.6 + 0.4 * sin(t * 0.7 + root.x * 0.06 + root.z * 0.05);
  let lean = sin(t * 1.5 + root.x * 0.3 + root.z * 0.23) * 0.55 + sin(t * 3.7 + p.x * 1.7 + p.y * 0.9) * 0.24;
  p += vec3f(0.8, -0.12, 0.6) * lean * gust * v.p.w * min(v.at.w, 9.0) * 0.045 * ${Math.sqrt(k.wind).toFixed(2)};
  return p;
}
@vertex fn model(v: Model) -> Out {
  let p = placed(v);
  let kind = u32(round(v.c.w * 255.0));
  return Out(frame.viewProj * vec4f(p, 1.0), p, spin(v.turn, v.n.xyz), vec4f(v.c.rgb, 0.0), v.uv, kind, vec4f(v.tint.rgb * 2.0, v.tint.w));
}
struct Cast { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) kind: u32 }
@vertex fn modelDepth(v: Model) -> Cast { return Cast(frame.world * vec4f(placed(v), 1.0), v.uv, u32(round(v.c.w * 255.0))); }
@fragment fn cut(v: Cast) { if (v.kind == 1u && textureSampleLevel(leafMap, repeat, v.uv, 1.5).a < 0.35) { discard; } }
// The instance number says which copy of the stretch this is.
fn laid(p: vec3f, i: u32) -> vec3f { return p + vec3f(place.x + (f32(i) - ${COPIES}.0) * ${repeat.toFixed(1)}, 0.0, place.y); }
@vertex fn ground(@location(0) own: vec3f, @location(1) n: vec4f, @location(2) look: vec4f, @builtin(instance_index) i: u32) -> Out {
  let p = laid(own, i);
  return Out(frame.viewProj * vec4f(p, 1.0), p, n.xyz, look, vec2f(), 3u, vec4f(1.0, 1.0, 1.0, n.w));
}
@vertex fn groundDepth(@location(0) own: vec3f, @builtin(instance_index) i: u32) -> @builtin(position) vec4f { return frame.world * vec4f(laid(own, i), 1.0); }

struct Tri { value: vec4f, n: vec3f }
fn onto(axis: i32, v: vec3f) -> vec2f { return select(select(v.xy, v.xz, axis == 1), v.zy, axis == 0); }
// Projects a map along the two axes that face it best and blends, so that cliffs never stretch it.
fn wrapped(map: texture_2d<f32>, p: vec3f, dx: vec3f, dy: vec3f, n: vec3f, scale: f32, bump: f32) -> Tri {
  // Where the smoothed normal leans well away from the triangle itself, go by the triangle, or the map would smear.
  let face = normalize(cross(dx, dy) + vec3f(0.0, 1e-12, 0.0)); let agree = dot(face, n);
  let a = abs(normalize(mix(face * select(-1.0, 1.0, agree >= 0.0), n, smoothstep(0.55, 0.85, abs(agree)))));
  let first = select(select(2, 1, a.y > a.z), 0, a.x > a.y && a.x > a.z);
  let least = select(select(2, 1, a.y < a.z), 0, a.x < a.y && a.x < a.z);
  let second = select(3 - first - least, (first + 1) % 3, first == least);
  var w = pow(max((vec2f(a[first], a[second]) - 0.5773) / 0.4227, vec2f(0.0)), vec2f(0.6));
  if (!FINE) { w.y = 0.0; }
  w = (w + vec2f(1e-4, 0.0)) / (w.x + w.y + 1e-4);
  let q = p * scale; let gx = dx * scale; let gy = dy * scale;
  let s = textureSampleGrad(map, repeat, onto(first, q), onto(first, gx), onto(first, gy));
  var t = s;
  if (w.y > 0.02) { t = textureSampleGrad(map, repeat, onto(second, q), onto(second, gx), onto(second, gy)); }
  var tilt = vec3f(0.0);
  let u = (s.yz - 0.5) * w.x; let v = (t.yz - 0.5) * w.y;
  tilt += select(select(vec3f(u, 0.0), vec3f(u.x, 0.0, u.y), first == 1), vec3f(0.0, u.y, u.x), first == 0);
  tilt += select(select(vec3f(v, 0.0), vec3f(v.x, 0.0, v.y), second == 1), vec3f(0.0, v.y, v.x), second == 0);
  return Tri(s * w.x + t * w.y, normalize(n + tilt * 2.0 * bump));
}

fn lit(albedo: vec3f, n: vec3f, p: vec3f, flatN: vec3f, open: f32, rough: f32, shine: f32, shadow: f32) -> vec3f {
  let V = normalize(frame.eye.xyz - p); let L = frame.sun.xyz;
  let nl = max(dot(n, L), 0.0); let nv = max(dot(n, V), 0.04);
  let sky = frame.ambient.rgb * (0.5 + 0.5 * n.y) * 0.95;
  // Sunlit ground and water light the undersides.
  let bounce = ${rgb(k.bounce)} * frame.sunColor.rgb * (0.5 - 0.5 * n.y) * 0.05 * (0.4 + 0.6 * shadow);
  var c = albedo * (frame.sunColor.rgb * 0.3 * nl * shadow + (sky + bounce) * open);
  let H = normalize(V + L); let nh = max(dot(n, H), 0.0); let a2 = rough * rough * rough * rough;
  let d = nh * nh * (a2 - 1.0) + 1.0;
  c += frame.sunColor.rgb * min(a2 / (3.14159 * d * d) * 0.08 * nl / (nv + 0.35), 3.0) * shine * shadow;
  let graze = 0.03 + 0.97 * pow(1.0 - nv, 5.0);
  return c + frame.ambient.rgb * graze * shine * open * (1.0 - rough) * 0.9;
}

fn shade(v: Out, facing: bool) -> vec4f {
  // Everything a branch below might sample is measured here, where neighbouring pixels still agree.
  let dx = dpdx(v.p); let dy = dpdy(v.p); let ux = dpdx(v.uv); let uy = dpdy(v.uv);
  if (!OPAQUE && frame.mirror.y > 0.5 && v.p.y < frame.mirror.x - 0.05) { discard; }
  var n = normalize(v.n);
  let eye = normalize(frame.eye.xyz - v.p);
  var shadow = worldShadow(worldMap, compare, v.p, n);
  if (v.kind != 0u) { shadow *= 1.0 - v.tint.w; }
  let above = v.p.y - frame.mirror.x;
  if (!OPAQUE && v.kind == 1u) {
    let t = textureSampleGrad(leafMap, repeat, v.uv, ux, uy);
    // Distant mips lose leaves to the gaps between them. Win the cover back.
    let mip = max(0.0, log2(max(length(ux), length(uy)) * 2048.0));
    let a = clamp((t.a * (1.0 + mip * 0.22) - 0.42) * 2.4 + 0.5, 0.0, 1.0)${k.clear ? ` * smoothstep(${(k.clear * 0.45).toFixed(2)}, ${k.clear.toFixed(2)}, length(frame.eye.xyz - v.p))` : ""};
    if (a < 0.12) { discard; }
    if (dot(n, eye) < -0.25) { n = normalize(n + eye * 0.5); }
    var c = t.rgb / max(t.a, 0.05) * v.look.rgb * v.tint.rgb * ${rgb(k.leaves)};
    let L = frame.sun.xyz;
    let wrap = clamp(dot(n, L) * 0.6 + 0.4, 0.0, 1.0);
    // Sun behind a leaf lights it up yellow-green.
    let through = pow(max(dot(-eye, L), 0.0), 3.0) * 0.42 + 0.1;
    let inner = v.look.r;
    // Snow loads the top of every bough, and sifts through to the ones below.
    let load = ${(k.snow ?? 0).toFixed(3)} * smoothstep(0.28, 0.62, n.y * 0.5 + 0.1 + (fract(sin(dot(floor(v.p * 2.3), vec3f(12.9, 78.2, 37.7))) * 43758.5) - 0.5) * 0.3 + t.g / max(t.a, 0.05) * 1.1);
    c = mix(c, vec3f(0.74, 0.8, 0.88), load * 0.92);
    var light = frame.sunColor.rgb * 0.3 * shadow * (wrap + through * vec3f(1.25, 1.15, 0.45) * inner);
    light += frame.ambient.rgb * (0.42 + 0.4 * n.y) * (0.35 + 0.65 * inner);
    c = c * light + frame.sunColor.rgb * 0.006 * pow(1.0 - abs(dot(n, eye)), 3.0) * shadow * inner;
    return vec4f(air(c, v.p), a);
  }
  let away = distance(v.p, frame.eye.xyz);
  // Far slopes take the map ten times larger, so that it never shows as a repeat.
  let huge = smoothstep(130.0, 260.0, away);
  var broad = Tri(vec4f(0.0), vec3f(0.0));
  if (huge < 1.0) { broad = wrapped(stoneMap, v.p, dx, dy, n, 0.061, 1.35); }
  if (huge > 0.0) {
    let b = wrapped(stoneMap, v.p, dx, dy, n, 0.0057, 1.5);
    broad = Tri(mix(broad.value, b.value, huge), normalize(mix(broad.n, b.n, huge)));
  }
  var fine = broad;
  // Past this distance the finer map has averaged itself away.
  if (away < select(38.0, 110.0, FINE)) { fine = wrapped(stoneMap, v.p, dx, dy, broad.n, select(0.27, 1.1, v.kind == 2u), 1.5); }
  var N = fine.n;
  let cavity = mix(1.0, smoothstep(0.18, 0.72, fine.value.r), 0.75) * mix(1.0, smoothstep(0.2, 0.75, broad.value.r), 0.7);
  if (v.kind == 2u) {
    let bark = v.look.rgb * v.tint.rgb * (0.45 + 0.85 * fine.value.r);
    return vec4f(air(lit(bark, N, v.p, n, cavity, 0.85, 0.3, shadow), v.p), 1.0);
  }
  var c = mix(${rgb(k.stone)}, ${rgb(k.warm)}, smoothstep(0.35, 0.72, broad.value.a + 0.2 * (fine.value.a - 0.5))) * (0.44 + 0.66 * fine.value.r + 0.56 * broad.value.r) * v.tint.rgb;
  // Seeping water darkens steep faces in streaks that run straight down.
  if (FINE || away < 60.0) {
    let across = select(v.p.x, v.p.z, abs(n.x) > abs(n.z));
    let run = vec2f(across * 0.11, v.p.y * 0.007); let slip = select(dx.xy, dx.zy, abs(n.x) > abs(n.z)); let drop = select(dy.xy, dy.zy, abs(n.x) > abs(n.z));
    let stain = textureSampleGrad(stoneMap, repeat, run, slip * vec2f(0.11, 0.007), drop * vec2f(0.11, 0.007));
    c *= mix(vec3f(1.0), vec3f(0.5, 0.52, 0.56), smoothstep(0.55, 0.78, stain.a) * smoothstep(0.55, 0.2, abs(n.y)) * (0.55 + 0.45 * fine.value.r));
  }
  // Pale lichen in patches.
  c = mix(c, vec3f(0.34, 0.35, 0.3), smoothstep(0.62, 0.8, fine.value.a * 0.6 + broad.value.r * 0.45) * 0.42);
  var open = cavity; var rough = 0.78; var shine = 0.35; var plants = 0.0; var snow = 0.0; var wet = 0.0;
  if (v.kind == 3u) { plants = v.look.r; snow = v.look.g; wet = v.look.b; open *= v.look.a; }
  else { open *= v.look.r; plants = v.tint.w * ${(0.6 * (1 - (k.snow ?? 0))).toFixed(3)}; snow = ${(k.snow ?? 0).toFixed(3)} * v.tint.w; }
  let flatness = smoothstep(0.5, 0.86, n.y * 0.72 + N.y * 0.28 + (broad.value.a - 0.5) * 0.24);
  let moss = smoothstep(0.42, 0.68, plants * 0.66 + flatness * 0.36 + (fine.value.a - 0.5) * 0.5 + (broad.value.r - 0.5) * 0.3 - 0.1) * step(0.001, plants);
  if (v.kind == 3u) {
    // Loose ground collects wherever it is not too steep to hold.
    var grit = Tri(vec4f(0.5), n);
    if (FINE || away < 60.0) { grit = wrapped(pebbleMap, v.p, dx, dy, n, 0.42, 0.9); }
    let hold = flatness * (1.0 - snow);
    let soil = ${rgb(k.soil)} * (0.55 + 0.8 * grit.value.a) * (0.5 + 0.5 * smoothstep(0.0, 0.4, grit.value.r));
    c = mix(c, soil, hold * smoothstep(0.1, 0.35, plants));
    c = mix(c, ${k.sand ? rgb(k.sand) : `mix(${rgb(k.stone)} * 1.2, ${rgb(k.warm)}, grit.value.a)`} * (0.4 + 0.8 * grit.value.r), hold * (1.0 - smoothstep(0.05, 0.3, plants)));
    N = normalize(mix(N, grit.n, hold * 0.8));
    open *= mix(1.0, 0.45 + 0.55 * smoothstep(0.0, 0.5, grit.value.r), hold);
  }
  c = mix(c, ${rgb(k.moss)} * (0.5 + 0.9 * fine.value.a) * (0.6 + 0.6 * fine.value.r), moss * 0.92);
  N = normalize(mix(N, n, moss * 0.45)); rough = mix(rough, 0.95, moss);
  // Spray and ripples keep the lowest rock dark and glossy.
  wet = max(wet, (1.0 - smoothstep(${(k.tide * 0.35).toFixed(3)}, ${k.tide.toFixed(3)}, above + (broad.value.r - 0.5) * ${k.tide.toFixed(3)})) * (1.0 - smoothstep(60.0, 120.0, away)));
  c *= mix(1.0, 0.42, wet); rough = mix(rough, 0.3, wet * (1.0 - moss * 0.6)); shine = mix(shine, 1.0, wet);
  N = normalize(mix(N, n, wet * 0.35));
  if (snow > 0.0) {
    let cover = smoothstep(0.38, 0.62, snow * 0.8 + N.y * 0.42 - 0.22 + (broad.value.a - 0.5) * 0.5);
    c = mix(c, vec3f(0.8, 0.86, 0.95), cover); N = normalize(mix(N, n, cover * 0.7)); open = mix(open, 1.0, cover * 0.6); rough = mix(rough, 0.6, cover);
  }
  return vec4f(air(lit(c, N, v.p, n, open, rough, shine, shadow), v.p), 1.0);
}
struct Pixel { @location(0) color: vec4f, @builtin(sample_mask) mask: u32 }
@fragment fn fs(v: Out, @builtin(front_facing) facing: bool) -> Pixel {
  let c = shade(v, facing);
  // Cover as many samples as there is leaf, starting from a different one on each pixel.
  let n = u32(round(c.a * 4.0)); let first = (u32(v.clip.x) + 2u * u32(v.clip.y)) & 3u;
  let bits = (1u << n) - 1u;
  return Pixel(c, select(((bits << first) | (bits >> (4u - first))) & 15u, 15u, n >= 4u));
}
@fragment fn solid(v: Out, @builtin(front_facing) facing: bool) -> @location(0) vec4f { return shade(v, facing); }
@fragment fn reflected(v: Out, @builtin(front_facing) facing: bool) -> @location(0) vec4f {
  let c = shade(v, facing);
  if (c.a < 0.5) { discard; }
  return vec4f(c.rgb, 1.0);
}`;

const INSTANCE = 28;
/** Repeated land may lie this many stretches either way. */
const COPIES = 4096;
type Batch = { near: Piece; far?: Piece; card?: Piece; first: number; count: number };
type Patch = { center: Vec3; radius: number; batches: Batch[] };

export type Landscape = Actor & {
  /** Where the camera is and where it looks, so that the rest can be skipped. */
  look(eye: Vec3, forward: Vec3, /** Moves all of it along x and z. */ at?: readonly [x: number, z: number]): void;
};

export async function landscape(c: ActorContext, options: {
  root: string; grounds: Ground[]; placements: Placement[]; palette: Palette;
  /** Side of the squares that placements are grouped into, metres. */
  patch?: number;
  /** Distances at which models switch to their lighter versions. */
  far?: number; card?: number;
  /** Lays the same stretch end to end along x for ever, each this many metres long. */
  repeat?: number;
  /** Whether it casts shadows near the subject. */
  casts?: boolean;
}): Promise<Landscape> {
  const { device, hdr } = c.gpu;
  const { root, placements, palette, patch = 24, far = 26, card = 78, repeat = 0, casts = true } = options;
  const size = c.quality.name === "low" ? 512 : 1024;
  const [kit, stone, pebbles] = await Promise.all([loadKit(c.gpu, root), bakeStone(c.gpu, size), bakePebbles(c.gpu, size)]);

  // Group placements by square, then by model, so that each group is one draw.
  const squares = new Map<string, Map<string, Placement[]>>();
  for (const p of placements) {
    const key = `${Math.floor(p.position[0] / patch)},${Math.floor(p.position[2] / patch)}`;
    const models = squares.get(key) ?? new Map<string, Placement[]>();
    squares.set(key, models);
    models.set(p.model, [...(models.get(p.model) ?? []), p]);
  }
  const data = new ArrayBuffer(Math.max(1, placements.length) * INSTANCE);
  const floats = new Float32Array(data), shorts = new Int16Array(data), bytes = new Uint8Array(data);
  const patches: Patch[] = [];
  let at = 0;
  for (const models of squares.values()) {
    const all = [...models.values()].flat();
    const center = [0, 1, 2].map((i) => all.reduce((s, p) => s + p.position[i]!, 0) / all.length) as Vec3;
    const radius = Math.max(...all.map((p) => Math.hypot(...p.position.map((x, i) => x - center[i]!)) + p.scale * 1.2));
    const batches: Batch[] = [];
    for (const [name, list] of models) {
      const near = kit.pieces.get(name);
      if (!near) throw new Error(`No model called ${name}.`);
      batches.push({ near, far: kit.pieces.get(`${name}Far`), card: kit.pieces.get(`${name}Card`), first: at, count: list.length });
      for (const p of list) {
        floats.set([...p.position, p.scale * (near.plant ? near.size : 1)], at * 7);
        for (let i = 0; i < 4; i++) shorts[at * 14 + 8 + i] = Math.round(p.rotation[i]! * 32767);
        const tint = p.tint ?? [1, 1, 1];
        for (let i = 0; i < 3; i++) bytes[at * INSTANCE + 24 + i] = Math.round(Math.min(1, tint[i]! * 0.5) * 255);
        bytes[at * INSTANCE + 27] = near.plant ? Math.round((p.shade ?? 0) * 255) : 255;
        at++;
      }
    }
    patches.push({ center, radius, batches });
  }
  const instances = upload(device, new Uint8Array(data), GPUBufferUsage.VERTEX);
  const grounds = options.grounds.map((g) => ({
    points: upload(device, g.bytes, GPUBufferUsage.VERTEX), triangles: upload(device, new Uint32Array(g.triangles), GPUBufferUsage.INDEX), chunks: g.chunks,
  }));

  const module = device.createShaderModule({ label: "landscape", code: wgsl(palette, repeat) });
  const place = device.createBuffer({ label: "place", size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const shape: GPUVertexBufferLayout[] = [
    { arrayStride: KIT, attributes: [{ shaderLocation: 0, offset: 0, format: "snorm16x4" }, { shaderLocation: 1, offset: 8, format: "snorm8x4" },
      { shaderLocation: 2, offset: 12, format: "unorm16x2" }, { shaderLocation: 3, offset: 16, format: "unorm8x4" }] },
    { arrayStride: INSTANCE, stepMode: "instance", attributes: [{ shaderLocation: 4, offset: 0, format: "float32x4" },
      { shaderLocation: 5, offset: 16, format: "snorm16x4" }, { shaderLocation: 6, offset: 24, format: "unorm8x4" }] },
  ];
  const soil: GPUVertexBufferLayout[] = [{ arrayStride: SOIL, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" },
    { shaderLocation: 1, offset: 12, format: "snorm8x4" }, { shaderLocation: 2, offset: 16, format: "unorm8x4" }] }];
  const entries: GPUBindGroupLayoutEntry[] = [
    { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
    ...[1, 2, 3].map((binding) => ({ binding, visibility: GPUShaderStage.FRAGMENT, texture: {} })),
    { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    { binding: 7, visibility: GPUShaderStage.VERTEX, buffer: {} },
    { binding: 8, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 9, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
  ];
  const layout = device.createBindGroupLayout({ entries });
  const full = device.createBindGroupLayout({ entries: [...entries,
    { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
    { binding: 6, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "comparison" } },
  ] });
  const depthStencil = (bias = 0): GPUDepthStencilState => ({ format: "depth32float", depthWriteEnabled: true, depthCompare: "greater", ...(bias && { depthBias: bias, depthBiasSlopeScale: -2 }) });
  const make = (vertex: string, buffers: GPUVertexBufferLayout[], pass: "main" | "mirror" | "world", opaque = vertex === "ground") => device.createRenderPipelineAsync({
    label: `${vertex} ${pass}`, layout: device.createPipelineLayout({ bindGroupLayouts: [pass === "world" ? layout : full] }),
    vertex: { module, entryPoint: pass === "world" ? `${vertex}Depth` : vertex, buffers },
    fragment: pass === "world" ? (vertex === "model" ? { module, entryPoint: "cut", targets: [] } : undefined)
      : { module, constants: { OPAQUE: Number(opaque && pass === "main"), FINE: Number(c.quality.name === "high" && pass === "main") }, entryPoint: pass !== "main" ? "reflected" : opaque ? "solid" : "fs", targets: [{ format: pass === "main" ? hdr : "rgba16float" }] },
    depthStencil: depthStencil(pass === "world" ? -2 : 0), multisample: { count: pass === "main" ? c.samples : 1 },
  });
  const [stones, model, modelMirror, modelWorld, ground, groundMirror, groundWorld] = await Promise.all([
    make("model", shape, "main", true), make("model", shape, "main"), make("model", shape, "mirror"), make("model", shape, "world"),
    make("ground", soil, "main"), make("ground", soil, "mirror"), make("ground", soil, "world"),
  ]);
  const base = (frame: GPUBuffer): GPUBindGroupEntry[] => [
    { binding: 0, resource: { buffer: frame } }, { binding: 1, resource: stone.createView() }, { binding: 2, resource: pebbles.createView() },
    { binding: 3, resource: kit.foliage.createView() }, { binding: 4, resource: c.sampler }, { binding: 7, resource: { buffer: place } },
    { binding: 8, resource: c.sky.createView() }, { binding: 9, resource: c.skySampler },
  ];
  const seen = (frame: GPUBuffer) => device.createBindGroup({ layout: full, entries: [...base(frame),
    { binding: 5, resource: c.world.createView() }, { binding: 6, resource: c.shadowSampler }] });
  const groups = { main: seen(c.frame), mirror: seen(c.mirrorFrame), world: device.createBindGroup({ layout, entries: base(c.frame) }) };

  let eye: Vec3 = [0, 0, 0], forward: Vec3 = [0, 0, 1], shift: readonly [number, number] = [0, 0];
  const middle = () => eye[0] + forward[0] * repeat * 0.3;
  /** Which copy of a repeated stretch stands nearest. */
  const copy = (x: number) => repeat ? Math.round((middle() - x - shift[0]) / repeat) : 0;
  const home = (p: Vec3): Vec3 => [p[0] + shift[0] + copy(p[0]) * repeat, p[1], p[2] + shift[1]];
  const visible = (center: Vec3, radius: number, reach: number) => {
    const d: Vec3 = [center[0] - eye[0], center[1] - eye[1], center[2] - eye[2]];
    const away = Math.hypot(...d);
    if (away - radius > reach) return -1;
    // A wide cone. Portrait phones and quick turns both stay inside it.
    return away < radius + 4 || (d[0] * forward[0] + d[1] * forward[1] + d[2] * forward[2]) > away * 0.3 - radius * 1.4 ? Math.max(0, away - radius * 0.6) : -1;
  };
  const scatter = c.quality.scatter;
  const draw = (pass: GPURenderPassEncoder, which: "main" | "mirror" | "world") => {
    const light = (which === "main" ? 1 : 0.55) * scatter;
    pass.setBindGroup(0, groups[which]);
    // Land and stone first: both reject hidden pixels early, which leaves with holes in them cannot.
    if (which === "main") soilOf(pass, which);
    for (const plants of which === "main" ? [false, true] : [undefined]) {
      pass.setPipeline(which === "main" ? (plants ? model : stones) : which === "mirror" ? modelMirror : modelWorld);
      pass.setVertexBuffer(0, kit.vertices);
      pass.setVertexBuffer(1, instances);
      pass.setIndexBuffer(kit.indices, "uint16");
      for (const p of patches) {
        const center = home(p.center);
        const away = which === "world"
          ? (Math.hypot(center[0] - eye[0] - forward[0] * 30, center[2] - eye[2] - forward[2] * 30) < 95 + p.radius ? Math.hypot(center[0] - eye[0], center[2] - eye[2]) : -1)
          : visible(center, p.radius, which === "mirror" ? 170 : 2600);
        if (away < 0) continue;
        for (const b of p.batches) {
          if (plants !== undefined && b.near.plant !== plants) continue;
          const piece = b.card && away > card * light ? b.card : b.far && (away > far * light || which === "world") ? b.far : b.near;
          // Plants are thinned out on slower devices. Rocks always stand where they can be hit.
          const count = b.near.plant ? Math.ceil(b.count * scatter) : b.count;
          pass.drawIndexed(piece.count, count, piece.first, piece.base, b.first);
        }
      }
    }
    if (which !== "main") soilOf(pass, which);
  };
  const soilOf = (pass: GPURenderPassEncoder, which: "main" | "mirror" | "world") => {
    pass.setPipeline(which === "main" ? ground : which === "mirror" ? groundMirror : groundWorld);
    for (const g of grounds) {
      pass.setVertexBuffer(0, g.points);
      pass.setIndexBuffer(g.triangles, "uint32");
      for (const k of g.chunks) {
        const center = home(k.center);
        if (which === "world" ? Math.hypot(center[0] - eye[0], center[2] - eye[2]) > 130 + k.radius : visible(center, k.radius, which === "mirror" ? 400 : 1e9) < 0) continue;
        pass.drawIndexed(k.count, 1, k.first, 0, COPIES + copy(k.center[0]));
      }
    }
  };
  return {
    look(at, towards, offset = [0, 0]) {
      eye = at; forward = towards; shift = offset;
      // Nearest first, so that what they hide is never shaded.
      const away = new Map(patches.map((p) => { const c = home(p.center); return [p, (c[0] - eye[0]) ** 2 + (c[2] - eye[2]) ** 2]; }));
      patches.sort((a, b) => away.get(a)! - away.get(b)!);
    },
    prepare(queue) { queue.writeBuffer(place, 0, new Float32Array([shift[0], shift[1], repeat ? middle() : 0, 0])); },
    shadow() {},
    ...(casts && { world(pass: GPURenderPassEncoder) { draw(pass, "world"); } }),
    mirror(pass) { draw(pass, "mirror"); },
    draw(pass) { draw(pass, "main"); },
  };
}
