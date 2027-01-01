/** Foam and spray left by the board and the trailing hand. */
import { frameWgsl } from "../gpu/device.ts";
import { particlesWgsl } from "../gpu/particles.wgsl.ts";
import { add, cross, dot, lerp, mad, mix3, normalize, random, scale, sub, type Vec3 } from "../math.ts";
import type { Actor, ActorContext } from "../renderer.ts";
import { surfacePoint, type Breaker } from "../surface/breaker.ts";
import { ROW_METRES, type SwellField, type WaveEntry } from "../surface/swell.ts";
import { TIP } from "../surface/profile.ts";

const LINKS = 44;
const EVERY = 1 / 36;
const DROPS = 1400;
const VERTEX = 6;
const DROP = 8;

const shared = frameWgsl + /* wgsl */ `
fn hash2(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn noise2(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2f(1, 0)), w.x), mix(hash2(i + vec2f(0, 1)), hash2(i + vec2f(1, 1)), w.x), w.y);
}
`;

const trailWgsl = shared + /* wgsl */ `
struct Out { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) age: f32, @location(2) hand: f32 }
@vertex fn vs(@builtin(instance_index) hand: u32, @location(0) position: vec3f, @location(1) uv: vec2f, @location(2) age: f32) -> Out {
  // Lifted a little towards the eye, so that the strip never sinks into the water mesh.
  let toEye = normalize(frame.eye.xyz - position);
  var clip = frame.viewProj * vec4f(position, 1.0);
  let nearer = frame.viewProj * vec4f(position + toEye * 0.075, 1.0);
  clip.z = nearer.z / nearer.w * clip.w;
  return Out(clip, uv, age, f32(hand));
}
@fragment fn fs(v: Out) -> @location(0) vec4f {
  // A turbulent ribbon, with pockets of clear water tearing open between the rails.
  let p = v.uv * vec2f(mix(5.2, 1.3, v.hand), 6.8);
  let swirl = noise2(p * 0.73);
  let q = p + vec2f(swirl, noise2(p.yx + 7.1)) * 0.6;
  let fizz = noise2(q * 2.8) * 0.46 + noise2(q * 7.5) * 0.34 + noise2(p * 12.5) * 0.2;
  let across = abs(v.uv.x + (swirl - 0.5) * 0.86);
  // Fingers stir a single soft line. The board leaves a ridge at each rail.
  let edge = (across - mix(0.49, 0.0, v.hand)) / mix(0.29, 0.54, v.hand);
  let churn = (0.33 + 0.39 * exp(-edge * edge)) * smoothstep(1.0, 0.44, across);
  let bubbles = smoothstep(0.68, 1.17, fizz * 0.89 + churn + (swirl - 0.5) * 0.46 - v.age * 0.65);
  let a = bubbles * smoothstep(0.98, 0.33, v.age) * smoothstep(0.0, 0.018, v.age) * 0.82;
  let lit = mix(vec3f(0.035, 0.22, 0.26), frame.ambient.rgb + frame.sunColor.rgb * vec3f(0.042, 0.069, 0.085), fizz);
  return vec4f(lit * a, a);
}`;

const dropWgsl = shared + particlesWgsl + /* wgsl */ `
struct Out { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) tint: vec4f, @location(2) seed: f32 }
@vertex fn vs(@builtin(vertex_index) i: u32, @location(0) start: vec4f, @location(1) velocity: vec4f) -> Out {
  let age = frame.wave.w - start.w;
  let size = abs(velocity.w);
  let mist = step(0.085, size);
  let life = mix(0.75, 1.0, mist);
  let k = age / life;
  let drag = mix(0.7, 3.4, mist);
  let wind = vec3f(0.0, 0.0, -frame.wave.y * 0.5);
  let particle = ballistic(start.xyz, velocity.xyz, age, wind, vec3f(0.0, -9.81, 0.0), drag);
  let p = particle.position;
  let c = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
  let grow = size * mix(1.0, 1.0 + 2.2 * sqrt(max(k, 0.0)), mist);
  // Expose droplets along their ballistic path. Mist stays soft and round.
  let right = normalize(frame.right.xyz);
  let up = normalize(frame.up.xyz);
  let axis = streakAxis(particle.velocity, right, up, grow, (1.0 - mist) * 0.007);
  let offset = axis * c.x + normalize(vec2f(-axis.y, axis.x)) * grow * c.y;
  let world = p + right * offset.x + up * offset.y;
  let toEye = frame.eye.xyz - p; let dist = length(toEye);
  let back = pow(max(dot(-toEye / dist, frame.sun.xyz), 0.0), 4.0);
  let lit = frame.ambient.rgb * 0.7 + frame.sunColor.rgb * (vec3f(0.035, 0.05, 0.052) + vec3f(0.12, 0.17, 0.17) * back);
  let alpha = mix(0.47, 0.025, mist) * (1.0 - k) * smoothstep(grow + 0.25, grow * 2.0 + 0.9, dist);
  var o: Out;
  o.clip = frame.viewProj * vec4f(world, 1.0);
  // Tested for depth as if nearer the eye by its own size, so that the water does not slice it.
  let nearer = frame.viewProj * vec4f(world + toEye / dist * min(grow * 1.4, dist * 0.5), 1.0);
  o.clip.z = nearer.z / nearer.w * o.clip.w;
  if (k < 0.0 || k > 1.0) { o.clip = vec4f(2.0, 2.0, 2.0, 1.0); }
  o.uv = c; o.tint = vec4f(lit, alpha); o.seed = start.w * 7.0 + velocity.x;
  return o;
}
@fragment fn fs(v: Out) -> @location(0) vec4f {
  let r = length(v.uv);
  let n = noise2(v.uv * 2.6 + v.seed) * 0.6 + noise2(v.uv * 6.0 + v.seed) * 0.4;
  let a = smoothstep(0.0, 0.5, 1.0 - r - n * 0.42) * v.tint.a;
  // A small hot core in each bead. Airborne mist stays soft.
  let glint = smoothstep(0.38, 0.0, length(v.uv - vec2f(0.0, 0.21))) * smoothstep(0.04, 0.42, v.tint.a);
  return vec4f(v.tint.rgb * a * (1.0 + 2.8 * glint), a);
}`;

class Trail {
  points: { x: number; u: number; born: number; along: number; width: number }[] = [];
  last = -1;
  touching = false;
  links = 0;
}

export class Wake implements Actor {
  #wave: Breaker;
  #field: ActorContext["trail"];
  #entry?: WaveEntry;
  #board = new Trail();
  #hand = new Trail();
  #s = surfacePoint();
  #next = 0;
  #random = random(904);
  #strip = new Float32Array(2 * LINKS * 2 * VERTEX);
  #drops = new Float32Array(DROPS * DROP).fill(-1e3);
  #dirty = false;
  #buffers: { strip: GPUBuffer; drops: GPUBuffer };
  #pipelines: { strip: GPURenderPipeline; drops: GPURenderPipeline };
  #groups: { strip: GPUBindGroup; drops: GPUBindGroup };

  private constructor(c: ActorContext, wave: Breaker, strip: GPURenderPipeline, drops: GPURenderPipeline) {
    const { device } = c.gpu;
    this.#wave = wave;
    this.#field = c.trail;
    const usage = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST;
    this.#buffers = {
      strip: device.createBuffer({ size: this.#strip.byteLength, usage }), drops: device.createBuffer({ size: this.#drops.byteLength, usage }),
    };
    this.#pipelines = { strip, drops };
    const group = (p: GPURenderPipeline) =>
      device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: c.frame } }] });
    this.#groups = { strip: group(strip), drops: group(drops) };
  }

  static async create(c: ActorContext, wave: Breaker) {
    const { device, hdr } = c.gpu;
    const over: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
    const make = (label: string, code: string, layout: GPUVertexBufferLayout) => {
      const module = device.createShaderModule({ label, code });
      return device.createRenderPipelineAsync({
        label, layout: "auto", multisample: { count: c.samples }, vertex: { module, buffers: [layout] },
        fragment: { module, targets: [{ format: hdr, blend: { color: over, alpha: over } }] },
        primitive: { topology: "triangle-strip" },
        depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater" },
      });
    };
    const [strip, drops] = await Promise.all([
      make("wake", trailWgsl, {
        arrayStride: VERTEX * 4,
        attributes: [
          { shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32x2" },
          { shaderLocation: 2, offset: 20, format: "float32" },
        ],
      }),
      make("rail spray", dropWgsl, {
        arrayStride: DROP * 4, stepMode: "instance",
        attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }, { shaderLocation: 1, offset: 16, format: "float32x4" }],
      }),
    ]);
    return new Wake(c, wave, strip, drops);
  }

  clear(keepFoam = false) {
    this.#entry = undefined;
    if (!keepFoam) this.#board = new Trail();
    this.#hand = new Trail();
    this.#next = 0;
    this.#random = random(904);
    this.#drops.fill(-1e3);
    this.#dirty = true;
  }

  /** Leaves foam where the tail is. `force` is how hard the board works the water, 0 to 1. */
  mark(tail: Vec3 | undefined, u: number, force: number, dt: number, hand?: { position: Vec3; u: number }) {
    // Once the curl is fully formed, advect the remaining paddle foam with it.
    const entry = this.#entry;
    if (entry) {
      for (const p of this.#board.points) {
        p.x -= entry.dx;
        p.u = entry.u + (entry.z - p.u) / ROW_METRES;
      }
      this.#entry = undefined;
    }
    // Only the fingertip has already been projected onto the wave.
    if (tail) {
      this.#s.u = u;
      this.#wave.nearest(tail, this.#s);
      u = this.#s.u;
    }
    this.#mark(this.#board, tail, u, 0.31 + force * 0.42, LINKS * EVERY, dt, 0);
    this.#mark(this.#hand, hand?.position, hand?.u ?? 0, 0.075, 0.36, dt, this.#board.links);
  }

  /** Convert the existing foam strip from face columns back to ocean metres. */
  leaveFace(entry: WaveEntry) {
    for (const p of this.#board.points) {
      p.x += entry.dx;
      p.u = entry.z + (entry.u - p.u) * ROW_METRES;
    }
    this.#hand = new Trail();
  }

  /** On open water each trail point stays at its world X,Z as the swell passes. */
  paddle(sea: SwellField, tail: Vec3, speed: number, dt: number, entry?: WaveEntry) {
    this.#entry = entry;
    const t = entry?.weight ?? 0;
    this.#mark(this.#board, speed > 0.4 ? tail : undefined, tail[2],
      lerp(0.15 + 0.024 * speed, 0.36, t), lerp(0.68, LINKS * EVERY, t), dt, 0, sea);
  }

  #mark(trail: Trail, point: Vec3 | undefined, u: number, width: number, life: number, dt: number, start: number, sea?: SwellField) {
    if (trail === this.#board) this.#field.data.fill(0);
    if (!point && !trail.links) return;
    const { time } = this.#wave;
    if (!sea) for (const p of trail.points) {
      // The water carries the mark up the face.
      this.#wave.evaluate(p.x, p.u, this.#s);
      p.x += this.#s.flow[0] * dt;
      p.u += (dot(this.#s.flow, this.#s.up) / Math.max(this.#s.stretch, 0.02)) * dt;
    }
    trail.points = trail.points.filter((p) => time - p.born < life && (sea || p.u < TIP - 4));
    // Old wash drifts away after release. Never bridge a gap with fresh foam.
    if (point && !trail.touching) {
      trail.points.length = 0;
      trail.last = -1;
    }
    trail.touching = !!point;
    if (point && time - trail.last >= EVERY) {
      trail.last = time;
      const along = (trail.points[0]?.along ?? 0) + 0.4;
      trail.points.unshift({ x: point[0], u, born: time, along, width });
      if (trail.points.length > LINKS - 2) trail.points.pop();
    }
    let o = start * 2 * VERTEX;
    const put = (at: Vec3, side: Vec3, half: number, along: number, age: number) => {
      for (const m of [-1, 1]) {
        const p = mad(at, side, half * m);
        this.#strip.set([p[0], p[1], p[2], m, along, age], o);
        o += VERTEX;
      }
    };
    // The newest end stays at the point of contact.
    const along = (trail.points[0]?.along ?? 0) + ((time - trail.last) / EVERY) * 0.4;
    const links = point ? [{ x: point[0], u, born: time, along, width }, ...trail.points] : trail.points;
    const places = links.map((p) => {
      if (sea) {
        const { position, normal } = sea.sample(p.x, p.u);
        const e = this.#entry;
        if (!e) return { p: position, n: normal, link: p };
        // Same row correspondence as the water mesh near the board.
        const dz = p.u - e.z;
        position[0] -= e.dx;
        position[2] = e.localZ + dz;
        const s = this.#wave.evaluate(position[0], e.u - dz / ROW_METRES, this.#s);
        return { p: mix3(position, s.position, e.weight), n: normalize(mix3(normal, s.normal, e.weight)), link: p };
      }
      this.#wave.evaluate(p.x, p.u, this.#s);
      return { p: [...this.#s.position] as Vec3, n: this.#s.normal, link: p };
    });
    places.forEach(({ p, n, link }, i) => {
      const a = places[Math.max(0, i - 2)]!.p;
      const b = places[Math.min(places.length - 1, i + 2)]!.p;
      const width = (places[Math.max(0, i - 1)]!.link.width + link.width + places[Math.min(places.length - 1, i + 1)]!.link.width) / 3;
      const side = normalize(cross(n, sub(b, a)));
      const age = (time - link.born) / life;
      if (trail === this.#board && i % 2 === 0) this.#field.set(i / 2, p, width * (.72 + age * 2.2));
      // Taper the ends where contact began or ended.
      const end = Math.min(1, (places.length - 1 - i) / 3, point ? 1 : i / 3);
      put(mad(p, n, 0.03), side, width * (0.8 + 2.8 * age) * end, link.along, age);
    });
    trail.links = places.length;
  }

  /** Throws `count` drops from around `from`, spread over the `path` covered since the last frame. `mist` is the share that hangs as fine spray. */
  splash(from: Vec3, velocity: Vec3, count: number, spread: number, path: Vec3, mist: number, radius = 0.12) {
    // Stochastic rounding keeps the emission rate independent of frame rate.
    // A seeded stream makes the same scripted ride repeatable.
    const next = this.#random;
    const drops = Math.floor(count + next());
    const r = () => next() * 2 - 1;
    for (let i = 0; i < drops; i++) {
      const v = add(scale(velocity, 0.45 + next() * 0.75), [r() * spread, next() * spread, r() * spread]);
      const size = next() < mist ? 0.09 + next() * 0.07 : 0.002 + next() ** 4 * 0.011;
      const back = next();
      this.#drops.set([from[0] + r() * radius - path[0] * back, from[1] + next() * radius * 0.5 - path[1] * back, from[2] + r() * radius - path[2] * back, this.#wave.time - next() * 0.016, v[0], v[1], v[2], size], this.#next * DROP);
      this.#next = (this.#next + 1) % DROPS;
    }
    this.#dirty = true;
  }

  prepare(queue: GPUQueue) {
    const links = this.#board.links + this.#hand.links;
    if (links > 1) queue.writeBuffer(this.#buffers.strip, 0, this.#strip, 0, links * 2 * VERTEX);
    if (this.#dirty) queue.writeBuffer(this.#buffers.drops, 0, this.#drops);
    this.#dirty = false;
  }
  shadow() {}
  draw() {}
  over(pass: GPURenderPassEncoder) {
    if (this.#board.links > 1 || this.#hand.links > 1) {
      pass.setPipeline(this.#pipelines.strip);
      pass.setBindGroup(0, this.#groups.strip);
      pass.setVertexBuffer(0, this.#buffers.strip);
      if (this.#board.links > 1) pass.draw(this.#board.links * 2);
      if (this.#hand.links > 1) pass.draw(this.#hand.links * 2, 1, this.#board.links * 2, 1);
    }
    pass.setPipeline(this.#pipelines.drops);
    pass.setBindGroup(0, this.#groups.drops);
    pass.setVertexBuffer(0, this.#buffers.drops);
    pass.draw(4, DROPS);
  }
}
