import { current, height } from "./course.ts";
import { normalize, qRotate } from "@haffi/engine/math";
import type { Actor, ActorContext, Look } from "@haffi/engine/renderer";
import { bakeFoam } from "@haffi/engine/water/water";
import { banks, jets, mountains, surface } from "./gorge.ts";
import type { KayakFrame } from "./physics.ts";
import { riverWgsl } from "./river.wgsl.ts";

export const riverLook: Look = {
  grade: [1.02, 1.01, .97, 1.32],
  sun: normalize([0.71, 0.69, 0.58]),
  zenith: [0.038, 0.19, 0.48], horizon: [0.47, 0.68, 0.79], dusk: [0.95, 0.87, 0.72],
  glow: [1.9, 1.54, 1.13], sunColor: [8.6, 7.1, 5.5], ambient: [0.32, 0.52, 0.65],
  cloudCover: 0.59, seed: 5.52, haze: 0.003, exposure: 0.87,
};

export async function createRiver(c: ActorContext): Promise<Actor & { update(s: KayakFrame): void }> {
  const { device, hdr } = c.gpu;
  const module = device.createShaderModule({ label: "Whitewater", code: riverWgsl });
  const boat = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const data = new Float32Array(8);
  let z = 0;
  let airborne = false;
  let landed = -1;
  let previous = 0;
  const trail: { x: number; z: number; born: number; width: number }[] = [];
  const compile = (vertex: string, fragment: string, wet: boolean) => {
    const attributes: GPUVertexAttribute[] = [{ shaderLocation: 0, offset: 0, format: "float32x4" }];
    if (wet) attributes.push({ shaderLocation: 1, offset: 16, format: "float32x4" });
    attributes.push({ shaderLocation: attributes.length, offset: wet ? 32 : 16, format: "float32x3" });
    const mirror = vertex === "mirrored";
    const casting = vertex === "occluder";
    return device.createRenderPipelineAsync({
      layout: "auto", label: vertex,
      vertex: { module, entryPoint: vertex, buffers: [{ arrayStride: wet ? 44 : 28, attributes }] },
      fragment: casting ? undefined : { module, entryPoint: fragment, targets: [{ format: mirror ? "rgba16float" : hdr }] },
      depthStencil: { format: mirror ? "depth24plus" : "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
      multisample: { count: mirror || casting ? 1 : c.samples },
    });
  };
  const [land, wet, foam, cast, mirror, spray] = await Promise.all([
    compile("terrain", "rock", false), compile("stream", "water", true), bakeFoam(c.gpu, 512),
    compile("occluder", "", false), compile("mirrored", "rock", false),
    device.createRenderPipelineAsync({
      layout: "auto", label: "River spray", primitive: { topology: "triangle-strip" },
      vertex: { module, entryPoint: "spray", buffers: [{ arrayStride: 16, stepMode: "instance",
        attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] }] },
      fragment: { module, entryPoint: "droplets", targets: [{ format: hdr,
        blend: { color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" }, alpha: {} } }] },
      depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater" },
      multisample: { count: c.samples },
    }),
  ]);
  const group = (pipeline: GPURenderPipeline, resources: Record<number, GPUBindingResource>) =>
    device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: Object.entries(resources).map(([k, resource]) => ({ binding: Number(k), resource })),
    });
  const shared = { 0: { buffer: c.frame }, 3: foam.createView(), 4: c.sampler, 7: { buffer: boat } };
  const sun = { 9: c.landscape.createView(), 10: c.shadowSampler };
  const rock = group(land, { ...shared, ...sun });
  const reflected = group(mirror, { 0: shared[0], 3: shared[3], 4: shared[4], ...sun });
  const shade = group(cast, { 0: shared[0] });
  const drops = group(spray, shared);
  const particles = jets(device);
  const water = group(wet, { ...shared, ...sun, 11: c.mirror.createView(), 12: c.skySampler, 1: c.sky.createView(), 2: c.skySampler, 5: c.shadow.createView(), 6: c.shadowSampler });
  const mountain = mountains().bake(device);
  const canyon = banks().bake(device);
  const channel = surface().bake(device);
  return {
    update(s) {
      z = s.position[2];
      const dir = qRotate(s.rotation, [0, 0, 1]);
      const len = Math.hypot(dir[0], dir[2]) || 1;
      data[0] = dir[0] / len; data[1] = dir[2] / len;
      data[2] = s.left; data[3] = s.right;
      data[4] = s.nextGate;
      // Scrubbing backwards or starting a new run clears the previous splash.
      if (s.elapsed < previous || s.elapsed - previous > 0.2) landed = -1;
      else if (airborne && !s.airborne) landed = s.elapsed;
      const dt = s.elapsed - previous;
      if (dt < 0 || dt > .2) trail.length = 0;
      for (const mark of trail) {
        const flow = current(mark.x, mark.z);
        mark.x += flow[0] * dt;
        mark.z += flow[2] * dt;
      }
      if (!airborne && !s.airborne && s.speed > 1 && (!trail.length || s.elapsed - trail[0]!.born >= .064)) {
        trail.unshift({ x: s.position[0] - dir[0] * .61, z: z - dir[2] * .61, born: s.elapsed,
          width: .28 + Math.min(.25, .06 * Math.abs(s.bank) + .012 * s.speed) });
      }
      while (trail.length > 24 || (trail.length && s.elapsed - trail.at(-1)!.born >= 1.56)) trail.pop();
      c.trail.data.fill(0);
      trail.forEach(({x,z,born,width},i) =>
        c.trail.set(i,[x,height(x,z,s.elapsed),z],width + (s.elapsed-born)*.64));
      previous = s.elapsed;
      airborne = s.airborne;
      data[5] = airborne ? 0 : 1;
      data[6] = Math.max(0, 1 - 2 * (s.elapsed - landed));
      data[7] = Number(s.back);
    },
    prepare(queue) { queue.writeBuffer(boat, 0, data); },
    shadow() {},
    cast(pass) {
      pass.setPipeline(cast);
      pass.setBindGroup(0, shade);
      canyon(pass, z);
    },
    reflect(pass) {
      pass.setPipeline(mirror);
      pass.setBindGroup(0, reflected);
      canyon(pass, z);
    },
    draw(pass) {
      pass.setPipeline(land);
      pass.setBindGroup(0, rock);
      canyon(pass, z);
      mountain(pass);
      pass.setPipeline(wet);
      pass.setBindGroup(0, water);
      channel(pass, z);
    },
    over(pass) {
      pass.setPipeline(spray);
      pass.setBindGroup(0, drops);
      particles(pass);
    },
  };
}
