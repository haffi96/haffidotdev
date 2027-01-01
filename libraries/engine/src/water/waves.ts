/**
 * Wind on water: a real spectrum of waves, summed on the GPU every frame.
 *
 * Two square tiles hold 65,000 waves each, one from metres down to a stride, the other from a stride down to ripples.
 * Every wave runs at the speed water gives it, long ones faster than short ones, which is what makes a sea look alive.
 * The result is slope along x, slope along y, height, and how far the crests pinch together.
 */
import type { Gpu } from "../gpu/device.ts";
import { random } from "../math.ts";

const N = 256;
const LEVELS = 7;
/** Side of each tile, metres, the band of wave numbers it carries, and how steep its waves are (root mean square). */
export const TILES = [
  { side: 41, from: 0, to: 6.2, steep: 0.12 },
  { side: 6.1, from: 6.2, to: 1e9, steep: 0.13 },
] as const;
const WIND = { speed: 6.2, along: [0.86, -0.51] as const };

/** The sea at time zero: for every wave its size and phase, and the conjugate of the one running the other way. */
const spectrum = () => {
  const next = random(90210);
  const out = new Float32Array(N * N * 4 * TILES.length);
  const longest = WIND.speed ** 2 / 9.81;
  TILES.forEach(({ side, from, to, steep }, tile) => {
    const base = tile * N * N * 4;
    const h = new Float32Array(N * N * 2);
    let variance = 0;
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const kx = ((x < N / 2 ? x : x - N) * 2 * Math.PI) / side;
        const ky = ((y < N / 2 ? y : y - N) * 2 * Math.PI) / side;
        const k = Math.hypot(kx, ky);
        const g = Math.sqrt(-2 * Math.log(1 - next()));
        const a = next() * 2 * Math.PI;
        if (k <= from || k > to || !k || x === N / 2 || y === N / 2) continue;
        const along = (kx * WIND.along[0] + ky * WIND.along[1]) / k;
        // Long waves follow the wind. Short ones run every way.
        const spread = 0.16 + (along > 0 ? along ** 2 : 0.12 * along ** 2);
        const size = Math.sqrt((Math.exp(-1 / (k * longest) ** 2) / k ** 4) * spread);
        const i = (y * N + x) * 2;
        h[i] = g * Math.cos(a) * size;
        h[i + 1] = g * Math.sin(a) * size;
        variance += 2 * k * k * (h[i]! ** 2 + h[i + 1]! ** 2);
      }
    const scale = steep / Math.sqrt(variance);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const i = (y * N + x) * 2;
        const j = (((N - y) % N) * N + ((N - x) % N)) * 2;
        out.set([h[i]! * scale, h[i + 1]! * scale, h[j]! * scale, -h[j + 1]! * scale], base + i * 2);
      }
  });
  return out;
};

const code = /* wgsl */ `
const N = ${N}u;
const SIDES = array<f32, ${TILES.length}>(${TILES.map((t) => t.side.toFixed(2)).join(", ")});
@group(0) @binding(0) var<uniform> time: vec4f;
@group(0) @binding(1) var<storage, read> still: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> sea: array<vec4f>;
@group(0) @binding(3) var result: texture_storage_2d_array<rgba16float, write>;
fn turn(a: vec2f, b: vec2f) -> vec2f { return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }

@compute @workgroup_size(8, 8) fn run(@builtin(global_invocation_id) id: vec3u) {
  let i = id.z * N * N + id.y * N + id.x;
  let n = vec2f(vec2i(id.xy) - select(vec2i(0), vec2i(${N}), id.xy >= vec2u(${N / 2}u)));
  let k = n * 6.2831853 / SIDES[id.z];
  let size = max(length(k), 1e-4);
  // Gravity drives long waves, surface tension the finest ripples.
  let phase = sqrt(9.81 * size + 7.4e-5 * size * size * size) * time.x;
  let e = vec2f(cos(phase), sin(phase));
  let s = still[i];
  let h = turn(s.xy, e) + turn(s.zw, vec2f(e.x, -e.y));
  let sx = vec2f(-h.y, h.x) * k.x;
  let sy = vec2f(-h.y, h.x) * k.y;
  // Two real answers fit in one complex sum.
  sea[i] = vec4f(sx.x - sy.y, sx.y + sy.x, h.x - size * h.y, h.y + size * h.x);
}

var<workgroup> line: array<vec4f, ${N}>;
fn gather(lane: u32, at: u32, first: u32, step: u32) {
  for (var j = 0u; j < 4u; j++) { let i = lane * 4u + j; line[reverseBits(i) >> 24u] = sea[first + i * step]; }
}
fn butterfly(lane: u32, stage: u32) {
  let reach = 1u << stage;
  for (var j = 0u; j < 2u; j++) {
    let b = lane * 2u + j;
    let low = b & (reach - 1u);
    let i = ((b >> stage) << (stage + 1u)) | low;
    let angle = 3.14159265 * f32(low) / f32(reach);
    let w = vec2f(cos(angle), sin(angle));
    let a = line[i]; let c = line[i + reach];
    let d = vec4f(turn(c.xy, w), turn(c.zw, w));
    line[i] = a + d; line[i + reach] = a - d;
  }
}
@compute @workgroup_size(64) fn rows(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) at: vec3u) {
  let first = at.y * N * N + at.x * N;
  gather(lane, at.x, first, 1u);
  for (var s = 0u; s < 8u; s++) { workgroupBarrier(); butterfly(lane, s); }
  workgroupBarrier();
  for (var j = 0u; j < 4u; j++) { let i = lane * 4u + j; sea[first + i] = line[i]; }
}
@compute @workgroup_size(64) fn columns(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) at: vec3u) {
  gather(lane, at.x, at.y * N * N + at.x, N);
  for (var s = 0u; s < 8u; s++) { workgroupBarrier(); butterfly(lane, s); }
  workgroupBarrier();
  for (var j = 0u; j < 4u; j++) { let i = lane * 4u + j; textureStore(result, vec2u(at.x, i), at.y, line[i]); }
}`;

const shrinkCode = /* wgsl */ `
@group(0) @binding(0) var fine: texture_2d_array<f32>;
@group(0) @binding(1) var coarse: texture_storage_2d_array<rgba16float, write>;
@compute @workgroup_size(8, 8) fn shrink(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(coarse))) { return; }
  let p = id.xy * 2u;
  textureStore(coarse, id.xy, id.z, 0.25 * (textureLoad(fine, p, id.z, 0) + textureLoad(fine, p + vec2u(1, 0), id.z, 0)
    + textureLoad(fine, p + vec2u(0, 1), id.z, 0) + textureLoad(fine, p + vec2u(1, 1), id.z, 0)));
}`;

type Pass = { pipeline: GPUComputePipeline; group: GPUBindGroup; size: [number, number, number] };

export class Waves {
  readonly texture: GPUTexture;
  readonly #device: GPUDevice;
  readonly #time: GPUBuffer;
  readonly #passes: Pass[];

  private constructor(device: GPUDevice, texture: GPUTexture, time: GPUBuffer, passes: Pass[]) {
    this.#device = device;
    this.texture = texture;
    this.#time = time;
    this.#passes = passes;
  }

  static async create({ device }: Gpu) {
    const texture = device.createTexture({
      label: "wind waves", size: [N, N, TILES.length], format: "rgba16float", mipLevelCount: LEVELS,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    const still = spectrum();
    const buffer = (size: number, usage: number) => device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    const time = buffer(16, GPUBufferUsage.UNIFORM);
    const calm = buffer(still.byteLength, GPUBufferUsage.STORAGE);
    const sea = buffer(still.byteLength, GPUBufferUsage.STORAGE);
    device.queue.writeBuffer(calm, 0, still);
    const [module, shrinker] = [device.createShaderModule({ label: "wind waves", code }), device.createShaderModule({ label: "shrink waves", code: shrinkCode })];
    const make = (m: GPUShaderModule, entryPoint: string) => device.createComputePipelineAsync({ label: entryPoint, layout: "auto", compute: { module: m, entryPoint } });
    const [start, rows, columns, half] = await Promise.all([make(module, "run"), make(module, "rows"), make(module, "columns"), make(shrinker, "shrink")]);
    const level = (i: number) => texture.createView({ dimension: "2d-array", baseMipLevel: i, mipLevelCount: 1 });
    const group = (pipeline: GPUComputePipeline, resources: Record<number, GPUBindingResource>) =>
      device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: Object.entries(resources).map(([b, resource]) => ({ binding: Number(b), resource })) });
    const tiles = TILES.length;
    const passes: Pass[] = [
      { pipeline: start, group: group(start, { 0: { buffer: time }, 1: { buffer: calm }, 2: { buffer: sea } }), size: [N / 8, N / 8, tiles] },
      { pipeline: rows, group: group(rows, { 2: { buffer: sea } }), size: [N, tiles, 1] },
      { pipeline: columns, group: group(columns, { 2: { buffer: sea }, 3: level(0) }), size: [N, tiles, 1] },
    ];
    for (let i = 1; i < LEVELS; i++) {
      const across = Math.ceil((N >> i) / 8);
      passes.push({ pipeline: half, group: group(half, { 0: level(i - 1), 1: level(i) }), size: [across, across, tiles] });
    }
    return new Waves(device, texture, time, passes);
  }

  run(pass: GPUComputePassEncoder, time: number) {
    this.#device.queue.writeBuffer(this.#time, 0, new Float32Array([time, 0, 0, 0]));
    for (const { pipeline, group, size } of this.#passes) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(...size);
    }
  }
}
