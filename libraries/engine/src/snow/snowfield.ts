/** Snow to ride on: groomed or deep, glittering in the sun and blue in the shade, with the rider's own line cut into it. */
import { bakeTexture, frameWgsl, worldShadowWgsl } from "../gpu/device.ts";
import { noiseWgsl } from "../gpu/noise.wgsl.ts";
import type { Vec3 } from "../math.ts";
import type { Actor, ActorContext } from "../renderer.ts";
import { airWgsl } from "../world/landscape.ts";
import { SPAN, Tracks, tracksWgsl } from "./tracks.ts";

const POINT = 24;
type Piece = { center: Vec3; radius: number; first: number; count: number };
/** Snow under construction. */
export class Snowdrift {
  readonly #data: ArrayBuffer;
  readonly #floats: Float32Array;
  readonly #normals: Int8Array;
  readonly #looks: Uint8Array;
  #count = 0;
  readonly triangles: number[] = [];
  readonly pieces: Piece[] = [];
  #from = 0;
  constructor(points: number) {
    this.#data = new ArrayBuffer(points * POINT);
    this.#floats = new Float32Array(this.#data); this.#normals = new Int8Array(this.#data); this.#looks = new Uint8Array(this.#data);
  }
  /** `across` is metres from the middle of a groomed run, whose ridges follow it. `deep` is 0 where it is groomed and 1 where
   * it is powder, `dye` is paint sprayed on the snow, `open` how much sky the place sees. */
  point(p: Vec3, n: Vec3, across: number, { deep, dye = 0, open = 1 }: { deep: number; dye?: number; open?: number }) {
    const id = this.#count++, byte = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255);
    this.#floats.set([...p, across], id * 6);
    this.#normals.set(n.map((x) => Math.round(x * 127)), id * POINT + 16);
    this.#looks.set([byte(deep), byte(dye), byte(open), 0], id * POINT + 20);
    return id;
  }
  quad(a: number, b: number, c: number, d: number) { this.triangles.push(a, b, c, c, b, d); }
  /** Ends a piece that is drawn or skipped as a whole. */
  cut(center: Vec3, radius: number) {
    this.pieces.push({ center, radius, first: this.#from, count: this.triangles.length - this.#from });
    this.#from = this.triangles.length;
  }
  get bytes() { return new Uint8Array(this.#data, 0, this.#count * POINT); }
}

/** Wind-blown snow, tiling: height, slope, and how crusted it is. */
const bakeDrifts = (c: ActorContext, size: number) => bakeTexture(c.gpu, {
  label: "drifts", width: size, height: size, format: "rgba8unorm", code: noiseWgsl + /* wgsl */ `
fn h(uv: vec2f) -> f32 {
  let warp = vec2f(tileFbm(uv * 3.0, 3.0, 4), tileFbm(uv * 3.0 + 1.7, 3.0, 4));
  // Long low waves across the wind, lumps, and grains.
  let wave = tileFbm(uv * vec2f(4.0, 11.0) + warp * vec2f(0.9, 2.2), 1.0 * 4.0, 3);
  let lump = tileFbm(uv * 9.0 + warp, 9.0, 4);
  return lump * 0.55 + abs(wave) * 0.25 + tileFbm(uv * 70.0, 70.0, 3) * 0.08;
}
fn bake(uv: vec2f) -> vec4f {
  let e = 1.0 / ${size}.0; let a = h(uv);
  let n = vec2f(h(uv + vec2f(e, 0.0)) - h(uv - vec2f(e, 0.0)), h(uv + vec2f(0.0, e)) - h(uv - vec2f(0.0, e))) * ${(size / 1024 * 9).toFixed(1)};
  return vec4f(clamp(0.5 + a, 0.0, 1.0), clamp(0.5 - n.x, 0.0, 1.0), clamp(0.5 - n.y, 0.0, 1.0), clamp(0.5 + tileFbm(uv * 5.0 + 4.0, 5.0, 5), 0.0, 1.0));
}` });

/** Light on snow. Landscape and powder share it. */
export const snowLightWgsl = /* wgsl */ `
const SNOW = vec3f(0.84, 0.87, 0.9);
/** Light goes into snow and comes out again a little way off, bluer the further it has been. */
fn snowLight(n: vec3f, flat: vec3f, shadow: f32, open: f32) -> vec3f {
  let L = frame.sun.xyz; let nl = dot(n, L); let soft = dot(flat, L);
  let wrap = vec3f(0.05, 0.075, 0.12);
  let sun = max((vec3f(mix(nl, soft, 0.18)) + wrap) / (1.0 + wrap), vec3f(0.0)) * pow(vec3f(shadow), vec3f(1.12, 1.0, 0.86));
  let sky = frame.ambient.rgb * (0.62 + 0.38 * n.y) * open;
  // White ground all round throws the light back and forth.
  let bounce = frame.sunColor.rgb * 0.3 * (0.075 + 0.16 * clamp(1.0 - flat.y, 0.0, 1.0)) * (0.35 + 0.65 * shadow) * open;
  return frame.sunColor.rgb * 0.3 * sun + sky + bounce;
}
`;

const wgsl = frameWgsl + worldShadowWgsl + airWgsl + snowLightWgsl + /* wgsl */ `
@group(0) @binding(1) var drifts: texture_2d<f32>;
@group(0) @binding(2) var tracks: texture_2d<f32>;
@group(0) @binding(3) var repeat: sampler;
@group(0) @binding(4) var worldMap: texture_depth_2d;
@group(0) @binding(5) var compare: sampler_comparison;
@group(0) @binding(6) var shadowMap: texture_depth_2d;
@group(0) @binding(7) var<uniform> focus: vec4f;
override FINE: bool = true;
` + tracksWgsl + /* wgsl */ `
struct Out { @builtin(position) clip: vec4f, @location(0) p: vec3f, @location(1) n: vec3f, @location(2) look: vec3f, @location(3) across: f32 }
@vertex fn vs(@location(0) p: vec3f, @location(1) across: f32, @location(2) n: vec4f, @location(3) look: vec4f) -> Out {
  return Out(frame.viewProj * vec4f(p, 1.0), p, n.xyz, look.xyz, across);
}
@vertex fn depth(@location(0) p: vec3f) -> @builtin(position) vec4f { return frame.world * vec4f(p, 1.0); }
fn hash3(p: vec3f) -> vec3f { var q = fract(p * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yxx) * q.zyx); }
/** Flat crystals lying every way. One flashes where it happens to be tilted half way between the eye and the sun. */
fn glitter(p: vec3f, n: vec3f, H: vec3f, size: f32) -> f32 {
  let q = p / size; let i = floor(q); let r = hash3(i); let s = hash3(i + 71.0);
  let gap = length((fract(q) - 0.2 - 0.6 * r) * vec3f(1.0, 0.7, 1.0));
  let facet = normalize(n + (s - 0.5) * 1.5);
  return smoothstep(0.24, 0.06, gap) * smoothstep(0.9965, 0.9995, dot(facet, H));
}
fn riderShadow(p: vec3f, n: vec3f) -> f32 {
  let q = frame.shadow * vec4f(p + n * 0.01, 1.0); let uv = q.xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv < vec2f(0.01)) || any(uv > vec2f(0.99))) { return 1.0; }
  var s = 0.0; let texel = 1.6 / vec2f(textureDimensions(shadowMap));
  for (var i = 0; i < 8; i++) { let a = f32(i) * 2.4; s += textureSampleCompareLevel(shadowMap, compare, uv + vec2f(cos(a), sin(a)) * sqrt(f32(i) * 0.6 + 0.2) * texel, q.z + 0.0005); }
  return s / 8.0;
}
@fragment fn fs(v: Out) -> @location(0) vec4f {
  let away = frame.eye.xyz - v.p; let dist = length(away); let V = away / dist; let L = frame.sun.xyz;
  let pixel = max(length(dpdx(v.p)), length(dpdy(v.p)) * 0.6) + 1e-5;
  let flat = normalize(v.n); var n = flat; let deep = v.look.x; var open = v.look.z;
  // Long drifts far off, ripples and lumps near by. Powder keeps them, the groomer flattens them.
  let wide = textureSample(drifts, repeat, v.p.xz * 0.045); let near = textureSample(drifts, repeat, v.p.xz * 0.31 + wide.a * 0.2); let grain = textureSample(drifts, repeat, v.p.xz * 1.9);
  let rough = 0.18 + 0.82 * deep;
  var tilt = (wide.yz - 0.5) * 0.55 * deep + (near.yz - 0.5) * 0.52 * rough * smoothstep(70.0, 12.0, dist) + (grain.yz - 0.5) * 0.3 * smoothstep(13.0, 2.0, dist);
  // Corduroy, and the seams between one pass of the machine and the next.
  let groomed = 1.0 - smoothstep(0.05, 0.5, deep + (near.a - 0.5) * 0.5);
  let phase = v.across * 6.2831853 / 0.062; let show = groomed * clamp(0.02 / fwidth(v.across) - 0.35, 0.0, 1.0);
  let seam = abs(fract(v.across / 4.6 + 0.5 + 0.02 * (near.r - 0.5)) - 0.5) * 4.6;
  tilt.x += cos(phase) * 0.34 * show * (0.7 + 0.6 * near.a);
  tilt.x += groomed * (smoothstep(0.16, 0.05, seam) * 0.35) * smoothstep(90.0, 30.0, dist);
  // The line that was ridden.
  let inside = max(abs(v.p.x - focus.x), abs(v.p.z - focus.y)) / ${(SPAN / 2).toFixed(1)};
  var cut = 0.0; var shade = 1.0;
  if (inside < 0.98 && dist < 32.0) {
    let fade = smoothstep(0.98, 0.9, inside) * smoothstep(32.0, 24.0, dist); let e = max(1.0 * ${SPAN.toFixed(1)} / f32(textureDimensions(tracks).x), pixel * 0.7); let p = v.p.xz;
    cut = trackAt(p) * fade;
    let slope = vec2f(trackAt(p + vec2f(e, 0.0)) - trackAt(p - vec2f(e, 0.0)), trackAt(p + vec2f(0.0, e)) - trackAt(p - vec2f(0.0, e))) / (2.0 * e) * fade;
    // Broken snow is lumpy on the walls and in the spoil beside them.
    let torn = smoothstep(0.004, 0.03, abs(cut) + length(slope) * 0.03);
    tilt = mix(tilt, (grain.yz - 0.5) * 0.9 + (near.yz - 0.5) * 0.8, torn * 0.75) - clamp(slope, vec2f(-2.2), vec2f(2.2));
    // Walls shade the floor of the groove.
    let run = L.xz / max(L.y, 0.12); var hidden = 0.0;
    for (var i = 1; i <= 5; i++) { let s = f32(i) * 0.016; hidden = max(hidden, trackAt(p + run * s) * fade - cut - s); }
    shade = 1.0 - smoothstep(0.0, 0.022, hidden);
    open *= 1.0 - smoothstep(0.0, 0.2, -cut) * 0.45;
  }
  n = normalize(n + vec3f(tilt.x, 0.0, tilt.y));
  if (dot(n, V) < 0.02) { n = normalize(n + V * (0.02 - dot(n, V))); }
  let shadow = worldShadow(worldMap, compare, v.p, flat) * riderShadow(v.p, flat) * shade;
  var albedo = SNOW * (0.95 + 0.07 * wide.a) * mix(1.0, 0.94 + 0.1 * near.a, deep);
  // Deep in a groove the light has come through snow, and turns blue.
  albedo *= mix(vec3f(1.0), vec3f(0.78, 0.92, 1.08), smoothstep(0.02, 0.16, -cut));
  albedo = mix(albedo, vec3f(0.03, 0.16, 0.62), v.look.y * (0.55 + 0.4 * near.a));
  var c = albedo * snowLight(n, flat, shadow, open);
  // A low sun skates off the crust.
  let H = normalize(V + L); let nh = max(dot(n, H), 0.0); let vh = max(dot(V, H), 0.0); let nl = max(dot(n, L), 0.0);
  let crust = 0.36 + 0.2 * deep; let a2 = crust * crust * crust * crust; let d = nh * nh * (a2 - 1.0) + 1.0;
  c += frame.sunColor.rgb * min(a2 / (3.14159 * d * d) * (0.022 + 0.9 * pow(1.0 - vh, 5.0)) * 0.3, 1.4) * nl * shadow;
  if (FINE && dist < 42.0) {
    // Crystals keep the same size on the screen, so each distance has a set of its own and hands over to the next.
    let level = log2(max(pixel * 2.6, 0.0035) / 0.0035); let l = floor(level); let t = level - l;
    let size = 0.0035 * exp2(l);
    let flash = glitter(v.p, flat, H, size) * (1.0 - t) + glitter(v.p + 3.7, flat, H, size * 2.0) * t;
    c += frame.sunColor.rgb * flash * shadow * 1.35 * smoothstep(42.0, 20.0, dist);
  }
  return vec4f(air(c, v.p), 1.0);
}`;

export type Snowfield = Actor & {
  tracks: Tracks;
  /** Where the rider is, where the camera is, and where it looks. */
  look(rider: Vec3, eye: Vec3, forward: Vec3): void;
};

export async function snowfield(c: ActorContext, drift: Snowdrift): Promise<Snowfield> {
  const { device, hdr } = c.gpu;
  const [drifts, tracks] = await Promise.all([bakeDrifts(c, c.quality.name === "low" ? 512 : 1024), Tracks.create(c.gpu, c.quality.name === "high" ? 2048 : 1024)]);
  const upload = (data: Uint8Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: number) => {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const points = upload(drift.bytes, GPUBufferUsage.VERTEX), triangles = upload(new Uint32Array(drift.triangles), GPUBufferUsage.INDEX);
  const focus = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const module = device.createShaderModule({ label: "snow", code: wgsl });
  const make = (cast: boolean) => device.createRenderPipelineAsync({
    label: cast ? "snow shadow" : "snow", layout: "auto",
    vertex: { module, entryPoint: cast ? "depth" : "vs", buffers: [{ arrayStride: POINT, attributes: cast ? [{ shaderLocation: 0, offset: 0, format: "float32x3" }] : [
      { shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32" }, { shaderLocation: 2, offset: 16, format: "snorm8x4" }, { shaderLocation: 3, offset: 20, format: "unorm8x4" }] }] },
    fragment: cast ? undefined : { module, entryPoint: "fs", constants: { FINE: Number(c.quality.name !== "low") }, targets: [{ format: hdr }] },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater", ...(cast && { depthBias: -3, depthBiasSlopeScale: -2.5 }) },
    multisample: { count: cast ? 1 : c.samples },
  });
  const [lit, cast] = await Promise.all([make(false), make(true)]);
  const main = device.createBindGroup({ layout: lit.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: c.frame } }, { binding: 1, resource: drifts.createView() }, { binding: 2, resource: tracks.texture.createView() }, { binding: 3, resource: c.sampler },
    { binding: 4, resource: c.world.createView() }, { binding: 5, resource: c.shadowSampler }, { binding: 6, resource: c.shadow.createView() }, { binding: 7, resource: { buffer: focus } },
  ] });
  const dark = device.createBindGroup({ layout: cast.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: c.frame } }] });
  let at: Vec3 = [0, 0, 0], eye: Vec3 = [0, 0, 0], forward: Vec3 = [0, 0, 1];
  const draw = (pass: GPURenderPassEncoder, visible: (p: Piece) => boolean) => {
    pass.setVertexBuffer(0, points); pass.setIndexBuffer(triangles, "uint32");
    for (const p of drift.pieces) if (visible(p)) pass.drawIndexed(p.count, 1, p.first);
  };
  return {
    tracks,
    look(rider, from, towards) { at = rider; eye = from; forward = towards; },
    prepare(queue) {
      // Whole texels, so that the picture's edge never crawls.
      queue.writeBuffer(focus, 0, new Float32Array([at[0], at[2], 0, 0]));
      tracks.update(queue, at[0], at[2]);
    },
    shadow() {},
    world(pass) {
      pass.setPipeline(cast); pass.setBindGroup(0, dark);
      draw(pass, ({ center, radius }) => Math.hypot(center[0] - eye[0], center[2] - eye[2]) < radius + 85);
    },
    draw(pass) {
      pass.setPipeline(lit); pass.setBindGroup(0, main);
      draw(pass, ({ center, radius }) => (center[0] - eye[0]) * forward[0] + (center[1] - eye[1]) * forward[1] + (center[2] - eye[2]) * forward[2] > -radius);
    },
  };
}
