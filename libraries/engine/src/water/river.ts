/** A river drawn from a survey of its channel: clear water over stones, mirrored banks, foam the current carries. */
import { bakeTexture, frameWgsl, skyLookupWgsl, worldShadowWgsl } from "../gpu/device.ts";
import { halves } from "../gpu/half.ts";
import { noiseWgsl } from "../gpu/noise.wgsl.ts";
import type { Vec3 } from "../math.ts";
import type { ActorContext } from "../renderer.ts";
import { airWgsl, bakePebbles } from "../world/landscape.ts";
import { Ripples, ripplesWgsl, type Press } from "./ripples.ts";
import { bakeFoam } from "./water.ts";

export type Survey = {
  start: number; end: number;
  /** Samples across and along the channel, and how far past each bank they run. */
  across: number; along: number; margin: number;
  center(z: number): number; halfWidth(z: number): number; level(z: number): number;
  /** Four numbers a sample. Height above `level`, depth, current along x and z. */
  shape: Float32Array;
  /** Slope along x and z, foam made on the spot, roughness 0 to 1. */
  state: Float32Array;
  /** Travelling waves: wave numbers along x and z, speed, height in still and in broken water. */
  trains: readonly (readonly [number, number, number, number, number])[];
  /** Share of light lost per metre, and the colour that suspended silt sends back. */
  absorb: Vec3; silt: Vec3; stones: readonly [Vec3, Vec3];
};

/** How far a submerged eye sees, and in how many steps the silt thickens up to there. */
const VEIL = 15, SHEETS = 20;
const f = (x: number) => x.toFixed(5);
const rgb = (v: Vec3) => `vec3f(${v.map(f).join(", ")})`;
const channelWgsl = (s: Survey, table: number, shape: number, smp: number) => /* wgsl */ `
@group(0) @binding(${table}) var channel: texture_2d<f32>;
@group(0) @binding(${shape}) var shapeMap: texture_2d<f32>;
@group(0) @binding(${smp}) var bilinear: sampler;
// Middle of the channel, half its width, level.
fn reach(z: f32) -> vec3f {
  let t = clamp((z - ${f(s.start)}) / ${f(s.end - s.start)}, 0.0, 1.0) * ${s.along - 1}.0;
  let i = min(i32(t), ${s.along - 2});
  return mix(textureLoad(channel, vec2i(i % 1024, i / 1024), 0).xyz, textureLoad(channel, vec2i((i + 1) % 1024, (i + 1) / 1024), 0).xyz, t - f32(i));
}
fn mapAt(p: vec2f, r: vec3f) -> vec2f {
  let u = (p.x - r.x) / (r.y + ${f(s.margin)}) * 0.5 + 0.5;
  let v = (p.y - ${f(s.start)}) / ${f(s.end - s.start)};
  return (vec2f(u * ${s.across - 1}.0, v * ${s.along - 1}.0) + 0.5) / vec2f(${s.across}.0, ${s.along}.0);
}
`;

/** Fine ripples: height, slope and a broad gust pattern. */
const bakeChop = (c: ActorContext) => bakeTexture(c.gpu, { label: "chop", width: 512, height: 512, format: "rgba8unorm", code: noiseWgsl + /* wgsl */ `
fn h(uv: vec2f) -> f32 {
  let w = vec2f(tileFbm(uv * 4.0, 4.0, 3), tileFbm(uv * 4.0 + 1.3, 4.0, 3)) * 0.12;
  return tileFbm((uv + w) * 6.0, 6.0, 3) + (0.4 - abs(tileFbm((uv + w) * 9.0 + 4.0, 9.0, 4)) * 1.6) * 0.5;
}
fn bake(uv: vec2f) -> vec4f {
  let e = 1.0 / 512.0; let a = h(uv);
  let n = vec2f(h(uv + vec2f(e, 0.0)) - a, h(uv + vec2f(0.0, e)) - a) * 9.0;
  return vec4f(clamp(0.5 + a * 0.7, 0.0, 1.0), clamp(0.5 + n.x, 0.0, 1.0), clamp(0.5 + n.y, 0.0, 1.0), 0.5 + tileFbm(uv * 3.0 + 9.0, 3.0, 4) * 0.9);
}` });

const wgsl = (s: Survey) => frameWgsl + worldShadowWgsl + airWgsl + channelWgsl(s, 1, 2, 3) + skyLookupWgsl + /* wgsl */ `
@group(0) @binding(4) var stateMap: texture_2d<f32>;
@group(0) @binding(5) var skyMap: texture_2d<f32>;
@group(0) @binding(6) var skySampler: sampler;
@group(0) @binding(7) var repeat: sampler;
@group(0) @binding(8) var chopMap: texture_2d<f32>;
@group(0) @binding(9) var foamMap: texture_2d<f32>;
@group(0) @binding(10) var pebbleMap: texture_2d<f32>;
@group(0) @binding(11) var shadowMap: texture_depth_2d;
@group(0) @binding(12) var compare: sampler_comparison;
@group(0) @binding(13) var worldMap: texture_depth_2d;
@group(0) @binding(14) var mirrorMap: texture_2d<f32>;
@group(0) @binding(15) var ripples: texture_2d<f32>;
@group(0) @binding(16) var rippleSampler: sampler;
@group(0) @binding(17) var<uniform> rippleAt: vec4f;
// Off on slower devices: fewer layers of ripple, foam and light on the bed.
override FINE: bool = true;
` + ripplesWgsl + /* wgsl */ `
// Light scattered by the silt towards a submerged eye: brightest looking up and into the sun.
fn murky(ray: vec3f, depth: f32) -> vec3f {
  let sun = -refract(-frame.sun.xyz, vec3f(0.0, 1.0, 0.0), 0.75);
  return ${rgb(s.silt)} * (frame.sunColor.rgb * (0.16 + 0.22 * pow(max(dot(ray, sun), 0.0), 3.0)) + frame.ambient.rgb * 0.6) * (0.45 + 0.75 * smoothstep(-0.8, 0.9, ray.y)) * exp(-${rgb(s.absorb)} * depth);
}
struct Out { @builtin(position) clip: vec4f, @location(0) p: vec3f, @location(1) map: vec2f, @location(2) lift: f32 }
// Slope and height of the travelling waves. Those too short for the mesh at this distance are left to shading.
fn trains(p: vec2f, rough: f32, fade: f32) -> vec3f {
  var s = vec3f(0.0); let t = frame.wave.w;
  ${s.trains.map(([x, z, speed, calm, wild]) => `{ let a = p.x * ${f(x)} + p.y * ${f(z)} - t * ${f(speed)}; let h = (${f(calm)} + ${f(wild)} * rough) * fade; s += vec3f(cos(a) * h * ${f(x)}, cos(a) * h * ${f(z)}, sin(a) * h); }`).join("\n  ")}
  return s;
}
@vertex fn vs(@location(0) grid: vec2f) -> Out {
  let z = clamp(frame.board.z + grid.y, ${f(s.start)}, ${f(s.end)});
  let r = reach(z);
  let p = vec2f(r.x + grid.x * (r.y + ${f(s.margin - 0.2)}), z);
  let uv = mapAt(p, r);
  let shape = textureSampleLevel(shapeMap, bilinear, uv, 0.0);
  let rough = textureSampleLevel(stateMap, bilinear, uv, 0.0).a;
  let away = length(vec2f(p.x, z) - frame.eye.xz);
  let wave = trains(p, rough, 1.0 - smoothstep(40.0, 110.0, away));
  let y = r.z + shape.r + wave.z + ripple(p).x;
  return Out(frame.viewProj * vec4f(p.x, y, p.y, 1.0), vec3f(p.x, y, p.y), uv, wave.z);
}

// Two copies of a pattern drift with the water, each fading out before it stretches too far.
fn carried(map: texture_2d<f32>, p: vec2f, flow: vec2f, scale: f32, period: f32, dx: vec2f, dy: vec2f) -> vec4f {
  let t = frame.wave.w / period; let a = fract(t); let b = fract(t + 0.5);
  let first = textureSampleGrad(map, repeat, (p - flow * (a - 0.5) * period) * scale + floor(t) * 0.37, dx * scale, dy * scale);
  let second = textureSampleGrad(map, repeat, (p - flow * (b - 0.5) * period) * scale + floor(t + 0.5) * 0.37 + 0.5, dx * scale, dy * scale);
  return mix(first, second, abs(2.0 * a - 1.0));
}
fn nearShadow(p: vec3f) -> f32 {
  let q = frame.shadow * vec4f(p, 1.0); let uv = q.xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || q.z < 0.0) { return 1.0; }
  var s = 0.0;
  for (var i = 0; i < 4; i++) { s += textureSampleCompareLevel(shadowMap, compare, uv + (vec2f(f32(i & 1), f32(i >> 1)) - 0.5) * 2.4 / vec2f(textureDimensions(shadowMap)), q.z + 0.002); }
  return s * 0.25;
}

@fragment fn fs(v: Out) -> @location(0) vec4f {
  let p = v.p; let dx = dpdx(p.xz); let dy = dpdy(p.xz);
  let toEye = frame.eye.xyz - p; let dist = length(toEye); let V = toEye / dist; let L = frame.sun.xyz;
  let shape = textureSampleLevel(shapeMap, bilinear, v.map, 0.0);
  let state = textureSampleLevel(stateMap, bilinear, v.map, 0.0);
  let flow = shape.ba; let rough = state.a; let fast = length(flow);
  let near = ripple(p.xz);
  let wave = trains(p.xz, rough, 1.0);
  let broad = carried(chopMap, p.xz, flow, 0.115, 1.7, dx, dy);
  var fine = vec4f(0.5);
  if (FINE || dist < 30.0) { fine = carried(chopMap, p.xz, flow, 0.43, 0.8, dx, dy); }
  let chop = (broad.gb - 0.5) * (0.55 + 1.5 * rough) + (fine.gb - 0.5) * (0.4 + 1.0 * rough) * mix(0.5, 1.2, broad.a);
  let flat = 1.0 - smoothstep(25.0, 130.0, dist) * 0.6;
  let slope = state.xy + wave.xy + near.yz * 1.15 + chop * flat;
  let N = normalize(vec3f(-slope.x, 1.0, -slope.y));
  let sun = worldShadow(worldMap, compare, p, vec3f(0.0, 1.0, 0.0));
  let shadow = sun * nearShadow(p);
  let nv = clamp(dot(N, V), 0.0, 1.0);

  // Below: follow the bent ray down to the stones, losing red on the way in and again on the way out.
  let depth = max(shape.g + v.lift, 0.0);
  let ray = refract(-V, N, 0.75);
  let path = depth / max(-ray.y, 0.42);
  let below = p.xz + ray.xz * path;
  let bed = textureSampleGrad(pebbleMap, repeat, below * 0.27, dx * 0.27, dy * 0.27);
  let bars = textureSampleGrad(chopMap, repeat, below * 0.05, dx * 0.05, dy * 0.05).a;
  var web = 0.35;
  if (FINE) { web = max(textureSampleGrad(foamMap, repeat, below * 0.23 + N.xz * 0.16 + frame.wave.w * vec2f(0.021, 0.034), dx * 0.23, dy * 0.23).z
    * textureSampleGrad(foamMap, repeat, below * 0.19 - N.xz * 0.12 - frame.wave.w * vec2f(0.027, 0.016), dx * 0.19, dy * 0.19).z * 3.4, 0.0); }
  let sunken = mix(${rgb(s.stones[0])}, ${rgb(s.stones[1])}, clamp(bed.a * 0.75 + (bars - 0.5) * 0.9, 0.0, 1.0)) * (0.3 + 0.9 * bed.r);
  let bedN = normalize(vec3f(bed.g - 0.5, 0.8, bed.b - 0.5));
  let absorb = ${rgb(s.absorb)};
  let down = exp(-absorb * depth * 1.3);
  let lightBelow = frame.sunColor.rgb * 0.3 * shadow * max(dot(bedN, L), 0.0) * (0.62 + web * smoothstep(0.1, 0.6, depth)) + frame.ambient.rgb * 0.62;
  let through = exp(-absorb * path);
  let glow = frame.sunColor.rgb * (0.045 + 0.15 * sun) * (0.75 + 0.25 * shadow) + frame.ambient.rgb * 0.55;
  // Wave faces turned to the light carry it towards the eye.
  let lean = 1.0 + 2.2 * max(dot(normalize(vec3f(N.x, 0.0, N.z) + vec3f(0.0001)), -L), 0.0) * (1.0 - N.y) * 6.0 * (0.3 + 0.7 * rough);
  var body = sunken * lightBelow * down * through + ${rgb(s.silt)} * glow * (1.0 - exp(-path * vec3f(0.5, 0.62, 0.58))) * lean;

  // Foam: kept patches from the survey, the craft's own trail, and crests that topple.
  let made = state.b * (0.72 + 0.4 * broad.a);
  let crest = smoothstep(0.1, 0.34, v.lift + (broad.r - 0.5) * 0.14) * rough * 0.7;
  let amount = clamp(max(max(made, crest), near.w), 0.0, 1.0);
  let lace0 = carried(foamMap, p.xz, flow, 0.16, 1.3, dx, dy); var lace1 = lace0;
  if (amount > 0.02 && (FINE || dist < 25.0)) { lace1 = carried(foamMap, p.xz, flow, 0.47, 0.7, dx, dy); }
  let lace = lace0.x * 0.5 + lace1.x * 0.34 + lace1.y * 0.16;
  let cover = smoothstep(0.98 - amount, 1.3 - amount * 0.86, lace + 0.05) * smoothstep(0.02, 0.14, amount);
  let air0 = smoothstep(0.1, 0.9, amount) * (0.5 + 0.5 * lace0.w);
  body = mix(body, (frame.ambient.rgb * 0.34 + frame.sunColor.rgb * 0.07 * (0.25 + 0.75 * shadow)) * vec3f(0.42, 0.9, 0.86), air0 * 0.66);

  // Above: banks from the mirrored picture, sky where it has none.
  let size = vec2f(frame.right.w, frame.right.w * length(frame.up.xyz) / length(frame.right.xyz));
  let R0 = reflect(-V, N);
  let R = normalize(vec3f(R0.x, max(R0.y, 0.02), R0.z));
  let away = normalize(frame.forward.xz); let bend = vec2f(dot(N.xz, vec2f(-away.y, away.x)), dot(N.xz, away));
  let at = clamp(v.clip.xy / size + bend * vec2f(0.1, 0.19) * (0.35 + 0.65 * smoothstep(40.0, 4.0, dist)), vec2f(0.002), vec2f(0.998));
  var mirrored = textureSampleLevel(mirrorMap, bilinear, at, 0.0);
  if (FINE) { mirrored = 0.5 * (mirrored + textureSampleLevel(mirrorMap, bilinear, clamp(at + vec2f(0.0, 0.012), vec2f(0.002), vec2f(0.998)), 0.0)); }
  let sky = skyColor(R, 2.5 + 2.0 * rough);
  // Without a mirrored picture, steep banks still darken low reflections.
  let guess = mix(frame.horizon.rgb * vec3f(0.14, 0.2, 0.17), sky, smoothstep(0.1, 0.42, R.y));
  let high = select(sky * (1.0 - mirrored.a) + mirrored.rgb, guess, textureDimensions(mirrorMap).x < 2u);
  let fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0) / (1.0 + 1.6 * (rough + 0.25) * (1.0 - nv) * 2.0);
  var c = mix(body, high, fresnel);
  let H = normalize(V + L); let nh = max(dot(N, H), 0.0); let a2 = 0.0016 + 0.004 * rough + 0.006 * smoothstep(10.0, 90.0, dist);
  let d = nh * nh * (a2 - 1.0) + 1.0;
  c += frame.sunColor.rgb * min(a2 / (3.14159 * d * d) * (0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0)) * 0.35, 5.0) * shadow;

  let lump = normalize(vec3f(-slope.x - (lace1.y - 0.5) * 0.9, 1.0, -slope.y - (lace1.x - 0.5) * 0.9));
  let white = vec3f(0.86, 0.9, 0.91) * (frame.sunColor.rgb * 0.27 * shadow * (0.3 + 0.7 * max(dot(lump, L), 0.0)) + frame.ambient.rgb * (0.66 + 0.2 * lump.y)) * (0.72 + 0.34 * lace1.y);
  c = mix(c, white, cover * mix(0.72, 0.97, amount));
  return vec4f(air(c, p), 1.0);
}

// From underneath: the sky crowds into a bright window overhead. Past its edge the surface only mirrors the murk.
@fragment fn under(v: Out) -> @location(0) vec4f {
  let p = v.p; let V = normalize(frame.eye.xyz - p); let L = frame.sun.xyz;
  let flow = textureSampleLevel(shapeMap, bilinear, v.map, 0.0).ba;
  let state = textureSampleLevel(stateMap, bilinear, v.map, 0.0);
  let near = ripple(p.xz); let dx = dpdx(p.xz); let dy = dpdy(p.xz);
  let broad = carried(chopMap, p.xz, flow, 0.115, 1.7, dx, dy); let fine = carried(chopMap, p.xz, flow, 0.43, 0.8, dx, dy);
  let slope = state.xy + trains(p.xz, state.a, 1.0).xy + near.yz * 1.15 + (broad.gb + fine.gb - 1.0) * (0.5 + state.a);
  let N = normalize(vec3f(slope.x, -1.0, slope.y));
  let nv = clamp(dot(N, V), 0.0, 1.0);
  let clear = 1.0 - 1.777 * (1.0 - nv * nv);
  let out = normalize(-V * 1.333 - N * (sqrt(max(clear, 0.0)) - 1.333 * nv));
  let sun = worldShadow(worldMap, compare, p, vec3f(0.0, 1.0, 0.0));
  let sky = skyColor(normalize(vec3f(out.x, max(out.y, 0.05), out.z)), 2.0) + frame.sunColor.rgb * sun * (0.5 * pow(max(dot(out, L), 0.0), 24.0) + 0.05);
  let amount = clamp(max(state.b, near.w), 0.0, 1.0);
  let lace = carried(foamMap, p.xz, flow, 0.16, 1.3, dx, dy);
  let cover = smoothstep(0.98 - amount, 1.4 - amount, lace.x + 0.05) * smoothstep(0.02, 0.14, amount);
  let c = mix(mix(murky(vec3f(-V.x, V.y, -V.z), 0.3), sky * vec3f(0.5, 0.86, 0.9), smoothstep(0.0, 0.22, clear)), frame.ambient.rgb * 0.5 + frame.sunColor.rgb * sun * 0.1, cover * 0.8);
  return vec4f(c, 1.0);
}

// Silt between a submerged eye and everything else, as sheets one behind another. The surface, seen from either
// side, hides the sheets beyond it, so all that is left to ask is on which side of it each ray sets out.
struct Veil { @builtin(position) clip: vec4f, @location(0) ray: vec3f, @location(1) under: f32, @location(2) @interpolate(flat) span: vec2f }
fn surface(p: vec2f) -> f32 {
  let r = reach(p.y); let uv = mapAt(p, r);
  return r.z + textureSampleLevel(shapeMap, bilinear, uv, 0.0).r + trains(p, textureSampleLevel(stateMap, bilinear, uv, 0.0).a, 1.0).z + ripple(p).x;
}
@vertex fn veil(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Veil {
  let q = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  let far = ${VEIL}.0 * pow(0.008, f32(k) / ${SHEETS - 1}.0); let next = select(far * ${(0.008 ** (1 / (SHEETS - 1))).toFixed(5)}, 0.0, k == ${SHEETS - 1}u);
  let ray = frame.forward.xyz + q.x * frame.right.xyz + q.y * frame.up.xyz; let near = frame.eye.xyz + ray * 0.08;
  return Veil(vec4f(q * far, 0.08, far), ray, surface(near.xz) - near.y, vec2f(far, select(far - next, 99.0, k == 0u)));
}
@fragment fn silt(v: Veil) -> @location(0) vec4f {
  let far = length(v.ray); let deep = max(v.under - v.ray.y * v.span.x, 0.0);
  // Thicker towards the bottom, where no bed is drawn.
  return vec4f(murky(v.ray / far, min(deep, 1.6)), (1.0 - exp(-v.span.y * far * (0.28 + 0.24 * deep))) * smoothstep(-0.004, 0.004, v.under));
}`;

export async function riverWater(c: ActorContext, s: Survey) {
  const { device, hdr } = c.gpu;
  const row = (i: number) => s.start + (s.end - s.start) * i / (s.along - 1);
  const tall = Math.ceil(s.along / 1024), table = new Float32Array(1024 * tall * 4);
  for (let i = 0; i < s.along; i++) table.set([s.center(row(i)), s.halfWidth(row(i)), s.level(row(i)), 0], i * 4);
  const store = (label: string, width: number, height: number, format: GPUTextureFormat, data: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>) => {
    const texture = device.createTexture({ label, size: [width, height], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture }, data, { bytesPerRow: width * 4 * data.BYTES_PER_ELEMENT }, [width, height]);
    return texture.createView();
  };
  const channel = store("channel", 1024, tall, "rgba32float", table);
  const shape = store("river shape", s.across, s.along, "rgba16float", halves(s.shape));
  const state = store("river state", s.across, s.along, "rgba16float", halves(s.state));
  const clampTo = device.createSampler({ minFilter: "linear", magFilter: "linear" });

  // Rows crowd together near the craft and spread out upstream and down.
  const high = c.quality.name === "high", nx = high ? 112 : 72, nz = high ? 420 : 260;
  const grid = new Float32Array(nx * nz * 2), index = new Uint32Array((nx - 1) * (nz - 1) * 6);
  for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const t = j / (nz - 1) * 2 - 0.55;
    grid.set([i / (nx - 1) * 2 - 1, Math.sinh(t * 3.1) / 3.1 * 15], (j * nx + i) * 2);
    if (!i || !j) continue;
    const a = j * nx + i;
    index.set([a - nx - 1, a - nx, a - 1, a - 1, a - nx, a], k); k += 6;
  }
  const buffer = (data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: number) => {
    const b = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, data);
    return b;
  };
  const points = buffer(grid, GPUBufferUsage.VERTEX), triangles = buffer(index, GPUBufferUsage.INDEX);
  const module = device.createShaderModule({ label: "river", code: wgsl(s) });
  const flow = channelWgsl(s, 4, 5, 6) + "fn flowAt(p: vec2f) -> vec2f { return textureSampleLevel(shapeMap, bilinear, mapAt(p, reach(p.y)), 0.0).ba; }";
  const pipe = (label: string, vertexEntry: string, entryPoint: string, rest: Partial<GPURenderPipelineDescriptor> = {}, blend?: GPUBlendState) => device.createRenderPipelineAsync({
    label, layout: "auto", multisample: { count: c.samples },
    vertex: { module, entryPoint: vertexEntry, buffers: blend ? [] : [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" }] }] },
    fragment: { module, entryPoint, constants: entryPoint === "fs" ? { FINE: Number(high) } : {}, targets: [{ format: hdr, blend }] },
    depthStencil: { format: "depth32float", depthWriteEnabled: !blend, depthCompare: "greater" }, ...rest,
  });
  const over: GPUBlendComponent = { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" };
  const [pipeline, below, veil, chop, foam, pebbles, ripples] = await Promise.all([
    pipe("river", "vs", "fs"), pipe("river from below", "vs", "under", { primitive: { cullMode: "back" } }), pipe("silt", "veil", "silt", {}, { color: over, alpha: {} }),
    bakeChop(c), bakeFoam(c.gpu, 1024), bakePebbles(c.gpu, high ? 1024 : 512),
    Ripples.create(c.gpu, flow, [{ binding: 4, resource: channel }, { binding: 5, resource: shape }, { binding: 6, resource: clampTo }]),
  ]);
  const resources: GPUBindingResource[] = [{ buffer: c.frame }, channel, shape, clampTo, state, c.sky.createView(), c.skySampler, c.sampler,
    chop.createView(), foam.createView(), pebbles.createView(), c.shadow.createView(), c.shadowSampler, c.world.createView(), c.mirror.createView(),
    ripples.texture.createView(), clampTo, { buffer: ripples.at }];
  const bind = (p: GPURenderPipeline, skip: number[] = []) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: resources.map((resource, binding) => ({ binding, resource })).filter((e) => !skip.includes(e.binding)) });
  const group = bind(pipeline), belowGroup = bind(below, [10, 11, 14]), veilGroup = bind(veil, [5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  return {
    foam,
    step(dt: number, x: number, z: number, presses: Press[]) { ripples.step(dt, x, z, presses); },
    /** `submerged` also shows the surface from underneath, for an eye at or below it. */
    draw(pass: GPURenderPassEncoder, submerged = false) {
      pass.setVertexBuffer(0, points); pass.setIndexBuffer(triangles, "uint32");
      if (submerged) { pass.setPipeline(below); pass.setBindGroup(0, belowGroup); pass.drawIndexed(index.length); }
      pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.drawIndexed(index.length);
    },
    /** Silt in front of everything a submerged eye sees. Drawn last. */
    murk(pass: GPURenderPassEncoder) { pass.setPipeline(veil); pass.setBindGroup(0, veilGroup); pass.draw(3, SHEETS); },
  };
}
