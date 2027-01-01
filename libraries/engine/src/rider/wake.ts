/** The wake and spray that the board and the trailing hand leave. */
import { frameWgsl } from "../gpu/device.ts";
import { particlesWgsl } from "../gpu/particles.wgsl.ts";
import { add, dot, mad, random, scale, type Vec3 } from "../math.ts";
import type { Actor, ActorContext } from "../renderer.ts";
import { surfacePoint, type Breaker } from "../surface/breaker.ts";
import type { Press, Ripples } from "../water/ripples.ts";

const DROPS = 3600;
const DROP = 8;

const shared = frameWgsl + /* wgsl */ `
fn hash2(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn noise2(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2f(1, 0)), w.x), mix(hash2(i + vec2f(0, 1)), hash2(i + vec2f(1, 1)), w.x), w.y);
}
`;

const dropWgsl = shared + particlesWgsl + /* wgsl */ `
struct Out { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) tint: vec4f, @location(2) seed: f32, @location(3) rag: f32 }
@vertex fn vs(@builtin(vertex_index) i: u32, @location(0) start: vec4f, @location(1) velocity: vec4f) -> Out {
  let age = frame.wave.w - start.w;
  let size = abs(velocity.w);
  let sheet = velocity.w < 0.0;
  // Beads, torn rags of water, and mist.
  let mist = step(0.085, size); let rag = step(0.024, size) * (1.0 - mist);
  let life = select(mix(0.75, 1.0, mist), 0.36, sheet);
  let k = age / life;
  let drag = select(mix(0.7, 3.4, mist), 1.1, sheet);
  let wind = vec3f(0.0, 0.0, -frame.wave.y * 0.5);
  let particle = ballistic(start.xyz, velocity.xyz, age, wind, vec3f(0.0, -9.81, 0.0), drag);
  let p = particle.position;
  let c = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
  let grow = size * mix(1.0, 1.0 + 2.2 * sqrt(max(k, 0.0)), mist);
  // Expose droplets along their ballistic path. Mist stays soft and round.
  let right = normalize(frame.right.xyz);
  let up = normalize(frame.up.xyz);
  // The film from a loaded rail stretches along its trajectory and separates
  // into thinner fingers. Use the camera-relative path for the fine droplets.
  let across = particle.velocity - vec3f(min(frame.board.w, 18.0) * 0.48, 0.0, 0.0);
  let axis = streakAxis(select(across, particle.velocity, sheet), right, up, grow,
    select((1.0 - mist) * mix(0.004, 0.007, rag), 0.017 * smoothstep(0.0, 0.05, age) * (1.0 - k), sheet));
  let offset = axis * c.x + normalize(vec2f(-axis.y, axis.x)) * grow * c.y;
  let world = p + right * offset.x + up * offset.y;
  let toEye = frame.eye.xyz - p; let dist = length(toEye);
  let back = pow(max(dot(-toEye / dist, frame.sun.xyz), 0.0), 4.0);
  let lit = frame.ambient.rgb * 0.7 + frame.sunColor.rgb * (vec3f(0.035, 0.05, 0.052) + vec3f(0.12, 0.17, 0.17) * back);
  let alpha = select(mix(mix(0.58, 0.31, rag), 0.044, mist), 0.3, sheet) * (1.0 - k) * smoothstep(grow + 0.25, grow * 2.0 + 0.9 + 0.9 * rag, dist);
  var o: Out;
  o.clip = frame.viewProj * vec4f(world, 1.0);
  // Tested for depth as if nearer the eye by its own size, so that the water does not slice it.
  let nearer = frame.viewProj * vec4f(world + toEye / dist * min(grow * 1.4, dist * 0.5), 1.0);
  o.clip.z = nearer.z / nearer.w * o.clip.w;
  if (k < 0.0 || k > 1.0) { o.clip = vec4f(2.0, 2.0, 2.0, 1.0); }
  o.uv = c; o.tint = vec4f(lit, alpha); o.seed = start.w * 7.0 + velocity.x; o.rag = select(rag, 2.0, sheet);
  return o;
}
@fragment fn fs(v: Out) -> @location(0) vec4f {
  if (v.rag > 1.5) {
    let q = v.uv * vec2f(2.9, 3.2) + v.seed;
    let vein = noise2(q) * 0.58 + noise2(q * 2.7) * 0.42;
    let edge = 1.0 - dot(v.uv, v.uv);
    let a = smoothstep(0.0, 0.32, edge) * smoothstep(0.54, 0.92, vein + edge * 0.33) * v.tint.a;
    return vec4f(v.tint.rgb * (0.61 + 1.05 * vein) * a, a);
  }
  let r = length(v.uv);
  let grain = mix(vec2f(1.0), vec2f(0.55, 1.5), v.rag);
  let n = noise2(v.uv * 2.6 * grain + v.seed) * 0.6 + noise2(v.uv * 6.0 * grain + v.seed) * 0.4;
  let a = mix(smoothstep(0.0, 0.5, 1.0 - r - n * 0.42), smoothstep(0.0, 0.9, (1.0 - r * r) * 1.25 - n * 0.85), v.rag) * v.tint.a;
  // A small hot core in each bead. Airborne mist stays soft.
  let glint = (1.0 - v.rag) * smoothstep(0.38, 0.0, length(v.uv - vec2f(0.0, 0.21))) * smoothstep(0.04, 0.42, v.tint.a);
  return vec4f(v.tint.rgb * a * (1.0 + 2.8 * glint), a);
}`;

/** A wake lives on the water, not on the wave: it is kept in the coordinates that the sea had when it was flat,
 * so that foam climbs the face with the water it was whipped into. */
export class Trail {
  readonly ripples: Ripples;
  /** Added to a breaker's own water coordinate, as the water shader does. */
  origin = 0;
  #last = new Map<string, readonly [number, number]>();
  #heading: [number, number] = [-1, 0];
  constructor(ripples: Ripples) { this.ripples = ripples; }

  clear() { this.#last.clear(); this.ripples.step(1, 0, 0, []); }

  /** Each craft presses along the path since the last step. Places are in flat-sea metres. */
  step(dt: number, parts: { name: string; at: readonly [number, number] | undefined; radius: number; push: number; foam: number }[]) {
    const presses: Press[] = [];
    for (const { name, at, radius, push, foam } of parts) {
      const from = this.#last.get(name);
      if (!at) { this.#last.delete(name); continue; }
      this.#last.set(name, at);
      if (!from || Math.hypot(at[0] - from[0], at[1] - from[1]) > 3) continue;
      if (!presses.length && dt > 0) for (const i of [0, 1] as const) this.#heading[i] += ((at[i] - from[i]) / dt / 12 - this.#heading[i]) * Math.min(1, dt * 4);
      presses.push({ ax: from[0], az: from[1], bx: at[0], bz: at[1], radius, push, foam });
    }
    const lead = parts.find((p) => p.at)?.at ?? [...this.#last.values()][0];
    if (!lead) { if (this.#rest) this.ripples.step(dt, ...this.#rest, []); return; }
    // Most of the square lies behind the board, where the wake is.
    const reach = 9 / Math.max(1, Math.hypot(...this.#heading));
    this.#rest = [lead[0] - this.#heading[0] * reach, lead[1] - this.#heading[1] * reach];
    this.ripples.step(dt, ...this.#rest, presses);
  }
  #rest?: [number, number];
}

export class Wake implements Actor {
  #wave: Breaker;
  #trail: Trail | undefined;
  #s = surfacePoint();
  #next = 0;
  #random = random(904);
  #drops = new Float32Array(DROPS * DROP).fill(-1e3);
  #dirty = false;
  readonly #density: number;
  #buffer: GPUBuffer;
  #pipeline: GPURenderPipeline;
  #group: GPUBindGroup;

  private constructor(c: ActorContext, wave: Breaker, pipeline: GPURenderPipeline) {
    const { device } = c.gpu;
    this.#density = c.quality.scatter;
    this.#wave = wave;
    this.#trail = c.trail;
    this.#buffer = device.createBuffer({ size: this.#drops.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.#pipeline = pipeline;
    this.#group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: c.frame } }] });
  }

  static async create(c: ActorContext, wave: Breaker) {
    const { device, hdr } = c.gpu;
    const over: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
    const module = device.createShaderModule({ label: "rail spray", code: dropWgsl });
    return new Wake(c, wave, await device.createRenderPipelineAsync({
      label: "rail spray", layout: "auto", multisample: { count: c.samples },
      vertex: { module, buffers: [{
        arrayStride: DROP * 4, stepMode: "instance",
        attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }, { shaderLocation: 1, offset: 16, format: "float32x4" }],
      }] },
      fragment: { module, targets: [{ format: hdr, blend: { color: over, alpha: over } }] },
      primitive: { topology: "triangle-strip" },
      depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater" },
    }));
  }

  clear(keepFoam = false) {
    if (!keepFoam) this.#trail?.clear();
    this.#next = 0;
    this.#random = random(904);
    this.#drops.fill(-1e3);
    this.#dirty = true;
  }

  #water(at: Vec3, u: number): [number, number] {
    this.#s.u = u;
    this.#wave.nearest(at, this.#s);
    return [at[0], this.#s.material + (this.#trail?.origin ?? 0)];
  }

  /** Leaves foam where the tail is. `force` is how hard the board works the water, 0 to 1. */
  mark(tail: Vec3 | undefined, u: number, force: number, dt: number, hand?: { position: Vec3; u: number }) {
    this.#trail?.step(dt, [
      { name: "board", at: tail && this.#water(tail, u), radius: 0.2 + force * 0.2, push: 0.34 + force * 0.5, foam: 0.62 + force * 0.38 },
      { name: "hand", at: hand && this.#water(hand.position, hand.u), radius: 0.11, push: 0.16, foam: 0.6 },
    ]);
  }

  /** The same on open water, where a place is simply where it is. */
  paddle(tail: Vec3, speed: number, dt: number) {
    this.#trail?.step(dt, [{ name: "board", at: [tail[0], tail[2]], radius: 0.24, push: Math.min(0.3, speed * 0.05), foam: Math.min(0.55, speed * 0.12) }]);
  }

  /** Throws `count` drops from around `from`, spread over the `path` covered since the last frame. `mist` is the share that hangs as fine spray. With `side`, none starts behind `from` as seen along it, which keeps the deck dry. */
  splash(from: Vec3, velocity: Vec3, count: number, spread: number, path: Vec3, mist: number, radius = 0.12, side?: Vec3) {
    // Stochastic rounding keeps the emission rate independent of frame rate.
    // A seeded stream makes the same scripted ride repeatable.
    const next = this.#random;
    const drops = Math.floor(count * this.#density + next());
    const r = () => next() * 2 - 1;
    for (let i = 0; i < drops; i++) {
      const v = add(scale(velocity, 0.49 + next() * 0.76), [r() * spread, next() * spread, r() * spread]);
      const kind = next();
      // A negative radius tags film torn from the rail. Finger and paddle
      // splashes are too small to form a sheet.
      const sheet = radius >= 0.1 && kind >= mist && kind < mist + 0.105;
      const size = sheet ? -0.028 - next() * 0.044 : kind < mist ? 0.096 + next() * 0.1
        : kind < mist + 0.36 ? 0.018 + next() * 0.023 : 0.0025 + next() ** 4 * 0.008;
      const back = next();
      let off: Vec3 = [r() * radius, next() * radius * 0.5, r() * radius];
      const inward = side ? Math.min(0, dot(off, side)) : 0;
      if (side) off = mad(off, side, -2 * inward);
      this.#drops.set([from[0] + off[0] - path[0] * back, from[1] + off[1] - path[1] * back, from[2] + off[2] - path[2] * back, this.#wave.time - next() * 0.016, v[0], v[1], v[2], size], this.#next * DROP);
      this.#next = (this.#next + 1) % DROPS;
    }
    this.#dirty = true;
  }

  prepare(queue: GPUQueue) {
    if (this.#dirty) queue.writeBuffer(this.#buffer, 0, this.#drops);
    this.#dirty = false;
  }
  shadow() {}
  draw() {}
  over(pass: GPURenderPassEncoder) {
    pass.setPipeline(this.#pipeline);
    pass.setBindGroup(0, this.#group);
    pass.setVertexBuffer(0, this.#buffer);
    pass.draw(4, DROPS);
  }
}
