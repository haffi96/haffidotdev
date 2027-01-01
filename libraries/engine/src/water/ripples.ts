/**
 * Water that answers to what moves through it. A square of real waves and foam follows a craft: hulls push
 * it aside, blades pull it, the current carries it, and the trail stays behind until it dies away.
 */
import type { Gpu } from "../gpu/device.ts";

/** A capsule from a to b pressing on the surface. `push` is metres a second downwards, `foam` whitens. */
export type Press = { ax: number; az: number; bx: number; bz: number; radius: number; push: number; foam: number };
const CELLS = 256, CELL = 0.1, SIDE = CELLS * CELL, PRESSES = 8;

/** Reads the square. Needs `ripples` (texture), `rippleSampler` and `rippleAt` (xy: its low corner). */
export const ripplesWgsl = /* wgsl */ `
// Height, slope along x and z, foam.
fn ripple(p: vec2f) -> vec4f {
  let uv = (p - rippleAt.xy) / ${SIDE.toFixed(2)};
  let edge = max(abs(uv.x - 0.5), abs(uv.y - 0.5));
  if (edge >= 0.495) { return vec4f(0.0); }
  let e = 1.0 / ${CELLS}.0;
  let s = textureSampleLevel(ripples, rippleSampler, uv, 0.0);
  let x = textureSampleLevel(ripples, rippleSampler, uv + vec2f(e, 0.0), 0.0).r - textureSampleLevel(ripples, rippleSampler, uv - vec2f(e, 0.0), 0.0).r;
  let z = textureSampleLevel(ripples, rippleSampler, uv + vec2f(0.0, e), 0.0).r - textureSampleLevel(ripples, rippleSampler, uv - vec2f(0.0, e), 0.0).r;
  return vec4f(s.r, x / ${(2 * CELL).toFixed(3)}, z / ${(2 * CELL).toFixed(3)}, s.b) * (1.0 - smoothstep(0.38, 0.495, edge));
}
`;

const stepWgsl = (flow: string) => /* wgsl */ `
struct Step { at: vec2f, before: vec2f, dt: f32, count: f32, time: f32, fade: f32, presses: array<vec4f, ${PRESSES * 2}> }
@group(0) @binding(0) var<uniform> step: Step;
@group(0) @binding(1) var last: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var next: texture_storage_2d<rgba16float, write>;
${flow}
fn old(p: vec2f) -> vec4f {
  let uv = (p - step.before) / ${SIDE.toFixed(2)};
  if (any(uv < vec2f(0.004)) || any(uv > vec2f(0.996))) { return vec4f(0.0); }
  return textureSampleLevel(last, smp, uv, 0.0);
}
@compute @workgroup_size(8, 8) fn advance(@builtin(global_invocation_id) id: vec3u) {
  let p = step.at + (vec2f(id.xy) + 0.5) * ${CELL.toFixed(3)};
  let drift = flowAt(p);
  // Ask where this water was a moment ago.
  let q = p - drift * step.dt;
  let c = ${CELL.toFixed(3)};
  let s = old(q);
  let around = old(q + vec2f(c, 0.0)) + old(q - vec2f(c, 0.0)) + old(q + vec2f(0.0, c)) + old(q - vec2f(0.0, c));
  var v = s.g + (around.r - 4.0 * s.r) * ${(2.6 ** 2 / CELL ** 2).toFixed(1)} * step.dt;
  // Short waves tire sooner than long ones.
  v += (around.g * 0.25 - s.g) * 0.09;
  v *= exp(-step.dt * 0.55);
  var foam = mix(s.b, around.b * 0.25, 0.04);
  foam *= exp(-step.dt / mix(2.2, 5.5, smoothstep(0.1, 0.8, foam)));
  for (var i = 0; i < i32(step.count); i++) {
    let line = step.presses[i * 2]; let how = step.presses[i * 2 + 1];
    let along = line.zw - line.xy;
    let t = clamp(dot(p - line.xy, along) / max(dot(along, along), 1e-4), 0.0, 1.0);
    let d = distance(p, line.xy + along * t) / how.x;
    // Water pushed down in the middle has to rise round the rim.
    let dent = exp(-d * d) - 0.5 * exp(-(d - 1.5) * (d - 1.5) * 2.2);
    v -= how.y * dent * step.dt * 30.0;
    foam = max(foam, how.z * (1.0 - smoothstep(0.55, 1.45, d)));
  }
  v = clamp(v, -5.0, 5.0);
  let h = clamp(s.r * exp(-step.dt * 0.4) + v * step.dt, -0.5, 0.5);
  textureStore(next, id.xy, vec4f(h, v, clamp(foam, 0.0, 1.0), 1.0));
}`;

export class Ripples {
  readonly texture: GPUTexture;
  /** Low corner of the square, for shaders. */
  readonly at: GPUBuffer;
  #gpu: Gpu; #scratch: GPUTexture; #uniform: GPUBuffer; #pipeline: GPUComputePipeline; #group: GPUBindGroup;
  #data = new Float32Array(8 + PRESSES * 8);
  #corner: [number, number] = [0, 0];
  #owed = 0;

  private constructor(gpu: Gpu, pipeline: GPUComputePipeline, extra: GPUBindGroupEntry[]) {
    const { device } = gpu;
    this.#gpu = gpu;
    const make = (usage: number) => device.createTexture({ label: "ripples", size: [CELLS, CELLS], format: "rgba16float", usage });
    this.texture = make(GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
    this.#scratch = make(GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC);
    this.#uniform = device.createBuffer({ size: this.#data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.at = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.#pipeline = pipeline;
    this.#group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: this.#uniform } }, { binding: 1, resource: this.texture.createView() },
      { binding: 2, resource: device.createSampler({ minFilter: "linear", magFilter: "linear" }) }, { binding: 3, resource: this.#scratch.createView() }, ...extra,
    ] });
  }
  /** `flow` is shader code defining `fn flowAt(p: vec2f) -> vec2f`, metres a second. Its own bindings start at 4. */
  static async create(gpu: Gpu, flow = "fn flowAt(p: vec2f) -> vec2f { return vec2f(0.0); }", extra: GPUBindGroupEntry[] = []) {
    const module = gpu.device.createShaderModule({ label: "ripples", code: stepWgsl(flow) });
    return new Ripples(gpu, await gpu.device.createComputePipelineAsync({ label: "ripples", layout: "auto", compute: { module } }), extra);
  }

  /** Moves on by `dt` seconds with the square centred near x, z. A long gap, as after a cut, starts afresh. */
  step(dt: number, x: number, z: number, presses: Press[]) {
    if (dt < 0 || dt > 0.3) { this.#owed = 0; this.#run(1 / 60, x, z, [], 1e6); return; }
    this.#owed = Math.min(this.#owed + dt, 4 / 60);
    while (this.#owed >= 1 / 60 - 1e-5) { this.#owed -= 1 / 60; this.#run(1 / 60, x, z, presses, 0); }
  }

  #run(dt: number, x: number, z: number, presses: Press[], jump: number) {
    const { device } = this.#gpu, d = this.#data;
    const corner: [number, number] = [Math.round((x - SIDE / 2) / CELL) * CELL, Math.round((z - SIDE / 2) / CELL) * CELL];
    d.set([...corner, this.#corner[0] + jump, this.#corner[1], dt, Math.min(presses.length, PRESSES), 0, 0]);
    presses.slice(0, PRESSES).forEach((p, i) => d.set([p.ax, p.az, p.bx, p.bz, p.radius, p.push, p.foam, 0], 8 + i * 8));
    device.queue.writeBuffer(this.#uniform, 0, d);
    device.queue.writeBuffer(this.at, 0, new Float32Array([...corner, 0, 0]));
    this.#corner = corner;
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.#pipeline); pass.setBindGroup(0, this.#group);
    pass.dispatchWorkgroups(CELLS / 8, CELLS / 8); pass.end();
    encoder.copyTextureToTexture({ texture: this.#scratch }, { texture: this.texture }, [CELLS, CELLS]);
    device.queue.submit([encoder.finish()]);
  }
}
