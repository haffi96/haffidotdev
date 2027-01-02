import { frameWgsl, worldShadowWgsl } from "@haffi/engine/gpu/device";
import { clamp, normalize, qRotate, type Vec3 } from "@haffi/engine/math";
import type { Actor, ActorContext, Look } from "@haffi/engine/renderer";
import type { Press } from "@haffi/engine/water/ripples";
import { riverWater } from "@haffi/engine/water/river";
import { airWgsl, landscape } from "@haffi/engine/world/landscape";
import { center, halfWidth, height, level, trains } from "./course.ts";
import { dressing, END, MAP, slalom, START, survey, terrain } from "./gorge.ts";
import type { KayakFrame } from "./physics.ts";
import { boatWgsl, createSpray } from "./spray.ts";

/** Early morning in the mountains. The sun clears one wall, and mist still lies on the water. */
export const riverLook: Look = {
  sun: normalize([0.56, 0.52, 0.64]),
  zenith: [0.03, 0.135, 0.36], horizon: [0.34, 0.5, 0.64], dusk: [1.0, 0.78, 0.54],
  glow: [2.0, 1.4, 0.82], sunColor: [11.6, 9.0, 6.1], ambient: [0.47, 0.6, 0.75],
  cloudCover: 0.5, seed: 5.52, haze: 0.00085, exposure: 1.16, contrast: 1.04, saturation: 1.08, warmth: 0.02,
};

const slalomWgsl = frameWgsl + worldShadowWgsl + airWgsl + boatWgsl + /* wgsl */ `
@group(0) @binding(1) var<uniform> boat: Boat;
@group(0) @binding(2) var worldMap: texture_depth_2d;
@group(0) @binding(3) var compare: sampler_comparison;
struct Out { @builtin(position) clip: vec4f, @location(0) p: vec3f, @location(1) n: vec3f, @location(2) tint: vec3f }
fn swung(p: vec4f, hang: f32) -> vec3f {
  let t = frame.wave.w; let low = hang * hang * step(hang, 8.0);
  return p.xyz + vec3f(sin(t * 1.3 + p.w * 2.1), 0.0, sin(t * 1.1 + p.w * 1.3 + 1.0)) * 0.006 * low;
}
@vertex fn vs(@location(0) p: vec4f, @location(1) n: vec4f, @location(2) colour: vec3f) -> Out {
  var tint = colour;
  if (p.w < boat.gate) { tint = mix(tint, vec3f(dot(tint, vec3f(0.33))), 0.5) * 0.6; }
  // The next pair stands out from the rest without glowing.
  if (p.w == boat.gate) { tint *= 1.35; }
  let q = swung(p, n.w);
  return Out(frame.viewProj * vec4f(q, 1.0), q, n.xyz, tint);
}
@vertex fn depthOnly(@location(0) p: vec4f, @location(1) n: vec4f) -> @builtin(position) vec4f { return frame.world * vec4f(swung(p, n.w), 1.0); }
fn lit(v: Out) -> vec3f {
  let n = normalize(v.n); let L = frame.sun.xyz; let V = normalize(frame.eye.xyz - v.p);
  let shadow = worldShadow(worldMap, compare, v.p, n);
  var c = v.tint * (frame.sunColor.rgb * 0.3 * (max(dot(n, L), 0.0) + 0.12 * max(dot(-V, L), 0.0)) * shadow + frame.ambient.rgb * (0.66 + 0.34 * n.y));
  c += frame.sunColor.rgb * pow(max(dot(n, normalize(V + L)), 0.0), 60.0) * 0.07 * shadow;
  return air(c, v.p);
}
@fragment fn fs(v: Out) -> @location(0) vec4f { return vec4f(lit(v), 1.0); }
@fragment fn mirrored(v: Out) -> @location(0) vec4f { if (v.p.y < frame.mirror.x) { discard; } return vec4f(lit(v), 1.0); }`;

async function createSlalom(c: ActorContext, boat: GPUBuffer) {
  const { device, hdr } = c.gpu;
  const module = device.createShaderModule({ label: "slalom", code: slalomWgsl });
  const { points, triangles } = slalom();
  const upload = (data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: number) => {
    const b = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, data);
    return b;
  };
  const vertices = upload(points, GPUBufferUsage.VERTEX), indices = upload(triangles, GPUBufferUsage.INDEX);
  const attributes: GPUVertexAttribute[] = [{ shaderLocation: 0, offset: 0, format: "float32x4" }, { shaderLocation: 1, offset: 16, format: "float32x4" }, { shaderLocation: 2, offset: 32, format: "float32x3" }];
  const make = (entry: string, fragment: string | undefined, format: GPUTextureFormat, count: number) => device.createRenderPipelineAsync({
    label: `slalom ${entry}`, layout: "auto", vertex: { module, entryPoint: entry, buffers: [{ arrayStride: 44, attributes: fragment ? attributes : attributes.slice(0, 2) }] },
    fragment: fragment ? { module, entryPoint: fragment, targets: [{ format }] } : undefined,
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" }, multisample: { count },
  });
  const [main, mirror, cast] = await Promise.all([make("vs", "fs", hdr, c.samples), make("vs", "mirrored", "rgba16float", 1), make("depthOnly", undefined, hdr, 1)]);
  const group = (pipeline: GPURenderPipeline, frame: GPUBuffer, lit = true) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: frame } }, ...(lit ? [{ binding: 1, resource: { buffer: boat } }, { binding: 2, resource: c.world.createView() }, { binding: 3, resource: c.shadowSampler }] : []),
  ] });
  const draw = (pipeline: GPURenderPipeline, bound: GPUBindGroup) => (pass: GPURenderPassEncoder) => {
    pass.setPipeline(pipeline); pass.setBindGroup(0, bound);
    pass.setVertexBuffer(0, vertices); pass.setIndexBuffer(indices, "uint32"); pass.drawIndexed(triangles.length);
  };
  return { draw: draw(main, group(main, c.frame)), mirror: draw(mirror, group(mirror, c.mirrorFrame)), world: draw(cast, group(cast, c.frame, false)) };
}

export async function createRiver(c: ActorContext): Promise<Actor & { update(s: KayakFrame): void; look(eye: Vec3, target: Vec3): number }> {
  const { device } = c.gpu;
  const boat = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const data = new Float32Array(12);
  const [land, water, poles] = await Promise.all([
    landscape(c, { root: "/scenery", grounds: terrain(), placements: dressing(), palette: {
      stone: [0.15, 0.155, 0.165], warm: [0.25, 0.2, 0.15], soil: [0.11, 0.075, 0.045], moss: [0.055, 0.088, 0.02],
      leaves: [0.92, 1.0, 0.85], bounce: [0.1, 0.16, 0.14], wind: 1, tide: 0.55,
    } }),
    riverWater(c, { start: START, end: END, ...MAP, center, halfWidth, level, ...survey(), trains,
      absorb: [0.58, 0.17, 0.13], silt: [0.01, 0.062, 0.084], stones: [[0.09, 0.085, 0.075], [0.36, 0.29, 0.2]] }),
    createSlalom(c, boat),
  ]);
  const spray = await createSpray(c, boat, water.foam);
  let airborne = false, landed = -1, previous = 0, submerged = false;
  return {
    update(s) {
      const dt = s.elapsed - previous;
      // Scrubbing backwards or starting a new run clears the previous splash.
      if (dt < 0 || dt > 0.2) landed = -1;
      else if (airborne && !s.airborne) {
        landed = s.elapsed;
        const [x, , z] = s.position;
        data.set([x, height(x, z, landed), z], 8);
      }
      previous = s.elapsed; airborne = s.airborne;
      const dir = qRotate(s.rotation, [0, 0, 1]), len = Math.hypot(dir[0], dir[2]) || 1;
      const [x, , z] = s.position, dx = dir[0] / len, dz = dir[2] / len;
      const contact = airborne ? 0 : 1, landing = landed < 0 ? 0 : Math.max(0, 1 - 1.6 * (s.elapsed - landed));
      data.set([dx, dz, s.left, s.right, s.nextGate, contact, landing, Number(s.back)]);
      data[11] = landed < 0 ? -1 : s.elapsed - landed;
      const presses: Press[] = [];
      if (contact) {
        const push = clamp(s.speed * 0.016, 0, 0.16), white = clamp((s.speed - 3.2) * 0.2, 0, 0.9);
        presses.push({ ax: x - dx * 0.75, az: z - dz * 0.75, bx: x + dx * 0.75, bz: z + dz * 0.75, radius: 0.36, push: push * 0.5 + landing * 0.5, foam: landing * 0.95 });
        presses.push({ ax: x + dx * 1.05, az: z + dz * 1.05, bx: x + dx * 1.2, bz: z + dz * 1.2, radius: 0.24 + landing * 0.5, push: push * 1.6 + landing, foam: Math.max(white, landing) });
        presses.push({ ax: x - dx * 1.1, az: z - dz * 1.1, bx: x - dx * 1.3, bz: z - dz * 1.3, radius: 0.2, push: -push, foam: white * 0.85 });
        const phase = Math.max(s.left, s.right), side = s.left >= 0 ? 1 : -1;
        if (phase > 0.08 && phase < 0.66) {
          const along = (0.62 - Math.min(1, phase * 1.5) * 1.12) * (s.back ? -1 : 1);
          const bx = x + dx * along + dz * side * 0.8, bz = z + dz * along - dx * side * 0.8;
          presses.push({ ax: bx - dz * 0.1, az: bz + dx * 0.1, bx: bx + dz * 0.1, bz: bz - dx * 0.1, radius: 0.15, push: 0.3 * Math.sin(phase * 4.7), foam: 0.5 + 0.4 * Math.sin(phase * 4.7) });
        }
      }
      water.step(dt, x + dx * -3, z - 3, presses);
    },
    look(eye, target) {
      // The corners of the picture dip under a little before its middle does.
      submerged = eye[1] < height(eye[0], eye[2], previous) + 0.15;
      land.look(eye, normalize([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]));
      // Mirror about the water a little ahead, where reflections show most.
      return height(target[0], eye[2] + 7) * 0.5 + level(eye[2] + 12) * 0.5;
    },
    prepare(queue) { land.prepare(queue); queue.writeBuffer(boat, 0, data); },
    shadow() {},
    world(pass) { land.world!(pass); poles.world(pass); },
    mirror(pass) { land.mirror!(pass); poles.mirror(pass); },
    draw(pass) { land.draw(pass); poles.draw(pass); water.draw(pass, submerged); },
    over(pass) { spray(pass); if (submerged) water.murk(pass); },
  };
}
