/** Snow in the air. Every flake is thrown once by the processor and then flies by itself on the graphics card, so a turn
 * leaves a curtain hanging where the board was and not where it is now. */
import { bakeTexture, frameWgsl, worldShadowWgsl } from "../gpu/device.ts";
import { noiseWgsl } from "../gpu/noise.wgsl.ts";
import { particlesWgsl } from "../gpu/particles.wgsl.ts";
import { random, type Vec3 } from "../math.ts";
import type { Actor, ActorContext } from "../renderer.ts";
import { airWgsl } from "../world/landscape.ts";

const FLOATS = 8;
const wgsl = frameWgsl + worldShadowWgsl + airWgsl + particlesWgsl + /* wgsl */ `
@group(0) @binding(1) var noise: texture_2d<f32>;
@group(0) @binding(2) var repeat: sampler;
@group(0) @binding(3) var worldMap: texture_depth_2d;
@group(0) @binding(4) var compare: sampler_comparison;
struct Out { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) tint: vec4f, @location(2) @interpolate(flat) seed: vec2f, @location(3) p: vec3f }
@vertex fn vs(@location(0) start: vec4f, @location(1) speed: vec4f, @builtin(vertex_index) j: u32) -> Out {
  let none = Out(vec4f(2.0, 2.0, 2.0, 1.0), vec2f(), vec4f(), vec2f(), vec3f());
  // The sign of the size says whether it is a clump or a cloud.
  let seed = fract(speed.w * 7919.0); let cloud = speed.w < 0.0; let size = abs(speed.w);
  let life = select(0.55 + 0.75 * seed, 1.1 + 1.5 * seed, cloud);
  let age = frame.wave.w - start.w; let t = age / life;
  if (start.w < 0.0 || t < 0.0 || t >= 1.0) { return none; }
  let part = ballistic(start.xyz, speed.xyz, age, vec3f(0.5, 0.05, 0.3), select(vec3f(0.0, -9.81, 0.0), vec3f(0.0, -1.5, 0.0), cloud), select(1.1, 3.1, cloud));
  let radius = select(size, size * (1.0 + 4.2 * sqrt(t)), cloud);
  let right = normalize(frame.right.xyz); let up = normalize(frame.up.xyz);
  let corner = vec2f(f32(j & 1u), f32(j >> 1u)) * 2.0 - 1.0;
  let axis = select(streakAxis(part.velocity, right, up, radius, 0.006), vec2f(cos(seed * 6.3), sin(seed * 6.3)) * radius, cloud);
  let d = corner.x * axis + corner.y * vec2f(-axis.y, axis.x) * radius / max(length(axis), 1e-4);
  let p = part.position; let away = frame.eye.xyz - p; let dist = length(away);
  let back = max(dot(-away / dist, frame.sun.xyz), 0.0);
  let sun = worldShadow(worldMap, compare, p, vec3f(0.0, 1.0, 0.0));
  // Ice scatters forwards: a curtain against the sun burns white.
  let light = vec3f(0.86, 0.9, 0.95) * (frame.ambient.rgb * 0.85 + frame.sunColor.rgb * 0.3 * sun * (0.55 + 0.35 * back + 1.7 * pow(back, 7.0)));
  let fade = smoothstep(0.0, 0.05, t) * pow(1.0 - t, select(0.5, 1.5, cloud)) * smoothstep(radius + 0.15, radius * 2.5 + select(0.9, 2.4, cloud), dist);
  return Out(frame.viewProj * vec4f(p + d.x * right + d.y * up, 1.0), corner, vec4f(light, fade * select(0.9, 0.34, cloud)), vec2f(seed, f32(cloud)), p);
}
@fragment fn fs(v: Out) -> @location(0) vec4f {
  let r = length(v.uv); let n = textureSample(noise, repeat, v.uv * 0.13 + v.seed.x * 7.0); let m = textureSample(noise, repeat, v.uv * 0.3 - v.seed.x * 3.0);
  let clump = smoothstep(1.0, 0.5, r + (m.r - 0.5) * 0.7);
  let puff = smoothstep(1.0, 0.0, r) * smoothstep(0.1, 0.75, n.r * 0.75 + m.a * 0.35 + 0.25 - r * 0.35);
  let a = mix(clump, puff, v.seed.y);
  if (a < 0.004) { discard; }
  return vec4f(air(v.tint.rgb * mix(0.8 + 0.35 * m.r, 0.9 + 0.2 * n.r, v.seed.y), v.p), a * v.tint.a);
}`;

const bakeFluff = (c: ActorContext) => bakeTexture(c.gpu, { label: "fluff", width: 256, height: 256, format: "rgba8unorm", code: noiseWgsl + /* wgsl */ `
fn bake(uv: vec2f) -> vec4f { let a = 0.5 + tileFbm(uv * 5.0, 5.0, 5) * 1.1; let b = 0.5 + tileFbm(uv * 11.0 + 3.0, 11.0, 4) * 1.1; return vec4f(a, b, a * b, b); }` });

export type Powder = Actor & {
  /** Throws one piece at a moment on the frame's clock. Size is its radius in metres; a cloud swells and hangs, a clump flies and falls. */
  throw(at: Vec3, velocity: Vec3, time: number, size: number, cloud: boolean): void;
  /** A number from 0 to 1, from a sequence that is the same every time. */
  roll(): number;
  clear(): void;
  /** Share of the usual amount that this device can draw. */
  share: number;
};

export async function powder(c: ActorContext, most = 7000): Promise<Powder> {
  const { device, hdr } = c.gpu;
  const count = Math.round(most * c.quality.scatter);
  const fluff = await bakeFluff(c);
  const module = device.createShaderModule({ label: "powder", code: wgsl });
  const pipeline = await device.createRenderPipelineAsync({
    label: "powder", layout: "auto", primitive: { topology: "triangle-strip" },
    vertex: { module, buffers: [{ arrayStride: FLOATS * 4, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }, { shaderLocation: 1, offset: 16, format: "float32x4" }] }] },
    fragment: { module, targets: [{ format: hdr, blend: { color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" }, alpha: {} } }] },
    depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater" }, multisample: { count: c.samples },
  });
  const buffer = device.createBuffer({ size: count * FLOATS * 4, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: c.frame } }, { binding: 1, resource: fluff.createView() }, { binding: 2, resource: c.sampler },
    { binding: 3, resource: c.world.createView() }, { binding: 4, resource: c.shadowSampler },
  ] });
  const data = new Float32Array(count * FLOATS).fill(-1);
  let next = 0, from = count, to = 0, all = true;
  const roll = random(77);
  return {
    share: c.quality.scatter, roll,
    throw(at, velocity, time, size, cloud) {
      // A little jitter in the size also tells pieces thrown together apart.
      data.set([...at, time, ...velocity, size * (0.9 + 0.2 * roll()) * (cloud ? -1 : 1)], next * FLOATS);
      from = Math.min(from, next); to = Math.max(to, next + 1);
      next = (next + 1) % count;
    },
    clear() { data.fill(-1); all = true; },
    prepare(queue) {
      if (all) { from = 0; to = count; all = false; }
      if (to > from) queue.writeBuffer(buffer, from * FLOATS * 4, data, from * FLOATS, (to - from) * FLOATS);
      from = count; to = 0;
    },
    shadow() {},
    draw() {},
    over(pass) { pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.setVertexBuffer(0, buffer); pass.draw(4, count); },
  };
}
