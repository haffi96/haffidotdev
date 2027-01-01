/** What has been ridden into the snow. A picture of the ground round the rider, seen from above, that wraps round at its
 * edges: as the rider moves on, the strip behind is wiped and used again for what lies ahead. */
import type { Gpu } from "../gpu/device.ts";

/** One stretch of groove. */
export type Groove = {
  ax: number; az: number; bx: number; bz: number;
  /** Half its width, and how deep it is pressed, metres. */
  half: number; depth: number;
  /** Snow thrown up on its left (1), its right (-1) or both sides (0), and how much of it there is, metres. */
  lean: number; rim: number;
};
/** Metres across the picture, and the deepest groove it can hold. */
export const SPAN = 44, DEEP = 0.25;
const MOST = 600, FLOATS = 8;

/** Reads the picture: height of the snow against untouched ground, metres. Needs `tracks` and `repeat`. */
export const tracksWgsl = /* wgsl */ `
fn trackAt(p: vec2f) -> f32 {
  let t = textureSampleLevel(tracks, repeat, p / ${SPAN.toFixed(1)}, 0.0);
  return (t.g * 0.4 - t.r) * ${DEEP};
}
`;

/** `soft` is the narrowest slope the picture can hold, metres. Anything sharper would show its grid. */
const wgsl = (soft: number) => /* wgsl */ `
const SOFT = ${soft.toFixed(4)};
struct Groove { line: vec4f, shape: vec4f }
@group(0) @binding(0) var<uniform> grooves: array<Groove, ${MOST}>;
struct Out { @builtin(position) clip: vec4f, @location(0) at: vec2f, @location(1) @interpolate(flat) shape: vec4f, @location(2) @interpolate(flat) reach: vec2f }
fn placed(p: vec2f, copy: u32) -> vec4f {
  // The strip may hang over an edge of the picture, so it is drawn four times, each a whole picture apart.
  let uv = p / ${SPAN.toFixed(1)}; let first = floor(uv);
  let q = uv + vec2f(f32(copy & 1u), f32(copy >> 1u));
  return vec4f(q * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
@vertex fn vs(@builtin(vertex_index) i: u32, @builtin(instance_index) id: u32) -> Out {
  let g = grooves[id / 4u]; let corner = vec2f(f32(i & 1u), f32(i >> 1u));
  // Measured from the picture that the first end falls in, which keeps the numbers small.
  let home = floor(min(g.line.xy, g.line.zw) / ${SPAN.toFixed(1)}) * ${SPAN.toFixed(1)} + ${SPAN.toFixed(1)};
  let a = g.line.xy - home; let b = g.line.zw - home;
  let d = b - a; let long = max(length(d), 1e-4); let along = d / long; let left = vec2f(along.y, -along.x);
  let wide = g.shape.x + 4.0 * SOFT; let over = min(0.06, g.shape.x);
  let s = mix(-over, long + over, corner.x); let t = mix(-wide, wide, corner.y);
  return Out(placed(a + along * s + left * t, id & 3u), vec2f(s, t), g.shape, vec2f(long, over));
}
@fragment fn fs(v: Out) -> @location(0) vec4f {
  let s = v.at.y / v.shape.x; let side = select(-1.0, 1.0, s > 0.0);
  let end = smoothstep(-v.reach.y, 0.0, v.at.x) * (1.0 - smoothstep(v.reach.x, v.reach.x + v.reach.y, v.at.x));
  // Deepest under the edge that is held, with a soft lip of pushed snow outside it.
  let tilt = mix(1.0, 0.5 + 0.5 * s * v.shape.z * -1.0, abs(v.shape.z));
  let past = abs(v.at.y) - v.shape.x;
  let floor_ = (1.0 - smoothstep(-SOFT, 0.6 * SOFT, past)) * clamp(tilt, 0.15, 1.0);
  let e = (past - 1.5 * SOFT) / (SOFT + 0.1 * v.shape.x);
  let heap = exp(-e * e) * mix(1.0, step(0.0, -side * v.shape.z), abs(v.shape.z));
  return vec4f(floor_ * v.shape.y / ${DEEP}, heap * v.shape.w / ${DEEP} * 2.5, end, 1.0) * end;
}
struct Wipe { rect: vec4f }
@group(0) @binding(1) var<uniform> wipe: Wipe;
@vertex fn wiped(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = mix(wipe.rect.xy, wipe.rect.zw, vec2f(f32(i & 1u), f32(i >> 1u)));
  return vec4f(p * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
@fragment fn nothing() -> @location(0) vec4f { return vec4f(0.0); }
`;

export class Tracks {
  readonly texture: GPUTexture;
  readonly #device: GPUDevice;
  readonly #buffer: GPUBuffer;
  readonly #data = new Float32Array(MOST * FLOATS);
  readonly #draw: GPURenderPipeline;
  readonly #wipe: GPURenderPipeline;
  readonly #group: GPUBindGroup;
  readonly #strips: { buffer: GPUBuffer; group: GPUBindGroup }[];
  #waiting: Groove[] = [];
  /** Middle of the ground that the picture shows now. */
  #x = 0; #z = 0;
  #fresh = true;

  private constructor(gpu: Gpu, size: number, draw: GPURenderPipeline, wipe: GPURenderPipeline) {
    const { device } = gpu;
    this.#device = device; this.#draw = draw; this.#wipe = wipe;
    this.texture = device.createTexture({ label: "tracks", size: [size, size], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    this.#buffer = device.createBuffer({ size: this.#data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.#group = device.createBindGroup({ layout: draw.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.#buffer } }] });
    this.#strips = Array.from({ length: 4 }, () => {
      const buffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      return { buffer, group: device.createBindGroup({ layout: wipe.getBindGroupLayout(0), entries: [{ binding: 1, resource: { buffer } }] }) };
    });
  }
  static async create(gpu: Gpu, size = 2048) {
    const { device } = gpu;
    const module = device.createShaderModule({ label: "tracks", code: wgsl(Math.max(0.02, (1.4 * SPAN) / size)) });
    const most: GPUBlendComponent = { operation: "max", srcFactor: "one", dstFactor: "one" };
    const make = (vertex: string, fragment: string, blend?: GPUBlendState) => device.createRenderPipelineAsync({
      label: `tracks ${vertex}`, layout: "auto", primitive: { topology: "triangle-strip" }, vertex: { module, entryPoint: vertex },
      fragment: { module, entryPoint: fragment, targets: [{ format: "rgba8unorm", blend }] },
    });
    const [draw, wipe] = await Promise.all([make("vs", "fs", { color: most, alpha: most }), make("wiped", "nothing")]);
    return new Tracks(gpu, size, draw, wipe);
  }

  press(groove: Groove) { if (this.#waiting.push(groove) > MOST) this.#waiting.shift(); }
  /** Smooths everything over. */
  clear() { this.#fresh = true; this.#waiting.length = 0; }

  /** Draws what was pressed since last time, with the picture centred on a place. */
  update(queue: GPUQueue, x: number, z: number) {
    const clean = this.#fresh || Math.abs(x - this.#x) > SPAN * 0.4 || Math.abs(z - this.#z) > SPAN * 0.4;
    const strips: [number, number, number, number][] = [];
    // The strip that the far edge has just moved over still shows what was left there a whole picture ago.
    const sweep = (from: number, to: number, upright: boolean) => {
      if (from === to) return;
      const edge = (at: number) => (at + Math.sign(to - from) * SPAN / 2) / SPAN;
      let a = Math.min(edge(from), edge(to)), b = Math.max(edge(from), edge(to));
      const whole = Math.floor(a); a -= whole; b -= whole;
      for (const [p, q] of b > 1 ? [[a, 1], [0, b - 1]] as const : [[a, b]] as const) strips.push(upright ? [p, 0, q, 1] : [0, p, 1, q]);
    };
    if (!clean) { sweep(this.#x, x, true); sweep(this.#z, z, false); }
    this.#x = x; this.#z = z; this.#fresh = false;
    if (!clean && !strips.length && !this.#waiting.length) return;
    this.#waiting.forEach((g, i) => this.#data.set([g.ax, g.az, g.bx, g.bz, g.half, g.depth, g.lean, g.rim], i * FLOATS));
    if (this.#waiting.length) queue.writeBuffer(this.#buffer, 0, this.#data, 0, this.#waiting.length * FLOATS);
    strips.forEach((s, i) => queue.writeBuffer(this.#strips[i]!.buffer, 0, new Float32Array(s)));
    const encoder = this.#device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ label: "tracks", colorAttachments: [{ view: this.texture.createView(), loadOp: clean ? "clear" : "load", storeOp: "store" }] });
    pass.setPipeline(this.#wipe);
    strips.forEach((_, i) => { pass.setBindGroup(0, this.#strips[i]!.group); pass.draw(4); });
    if (this.#waiting.length) {
      pass.setPipeline(this.#draw); pass.setBindGroup(0, this.#group);
      pass.draw(4, this.#waiting.length * 4);
    }
    pass.end();
    queue.submit([encoder.finish()]);
    this.#waiting.length = 0;
  }
}
