import { bakeTexture } from "@haffi/engine/gpu/device";
import { noiseWgsl } from "@haffi/engine/gpu/noise.wgsl";
import { scenery } from "@haffi/engine/world/scenery";
import { current, height } from "./course.ts";
import { normalize, qRotate } from "@haffi/engine/math";
import type { Actor, ActorContext, Look } from "@haffi/engine/renderer";
import { bakeFoam } from "@haffi/engine/water/water";
import { banks, forest, jets, mountains, surface } from "./gorge.ts";
import type { KayakFrame } from "./physics.ts";
import { riverWgsl } from "./river.wgsl.ts";

export const riverLook: Look = {
  grade: [1.03, 1.01, .98, 1.26],
  sun: normalize([0.52, 0.72, 0.67]),
  zenith: [0.038, 0.19, 0.48], horizon: [0.36, 0.54, 0.69], dusk: [0.95, 0.87, 0.72],
  glow: [1.9, 1.54, 1.13], sunColor: [8.6, 7.1, 5.5], ambient: [0.32, 0.52, 0.65],
  cloudCover: 0.59, seed: 5.52, haze: 0.0041, exposure: 0.87,
};

// Bake rounded cobbles and the gravel between them. A continuous material
// in metres lets the refraction ray move independently of surface ripples.
function stones(c: ActorContext) {
  const size = c.detail === 1 ? 1024 : 512;
  return bakeTexture(c.gpu, { label: "Riverbed", width: size, height: size, format: "rgba8unorm",
    code: noiseWgsl + `
    fn bake(uv: vec2f) -> vec4f {
      let warp = tileFbm(uv*13.,13.,4);
      let p = uv*27. + vec2f(warp,warp*.53)*.28;
      let cell = floor(p);
      var nearest = 8.;
      var tint = vec3f();
      var gravel = vec2f();
      for (var i=0; i<9; i++) {
        let o = vec2f(f32(i%3),f32(i/3))-1.;
        let h = hash2(wrap2(cell+o,27.));
        let q = (fract(p)-o-.17-h*.66)*vec2f(1.+h.y*.48,1.);
        let d = length(q) / (.26+.37*h.x);
        if (d < nearest) {
          nearest=d;
          gravel=q;
          tint=mix(vec3f(.145,.158,.138),vec3f(.61,.48,.31),h.x*h.y);
        }
      }
      let f = tileFbm(uv*129.,129.,3);
      let sand = vec3f(.065,.049,.036) * (1.+f);
      let light = (.49+.54*sqrt(max(0.,1.-nearest*nearest)) + dot(gravel,vec2f(.71,.54)) + .34*f);
      return vec4f(mix(sand,tint*light,smoothstep(1.,.72,nearest)),1.);
    }` });
}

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
  const [land, wet, foam, bed, cast, mirror, spray] = await Promise.all([
    compile("terrain", "rock", false), compile("stream", "water", true), bakeFoam(c.gpu, 512), stones(c),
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
  const particles = jets(device, c.detail);
  const water = group(wet, { 8: bed.createView(), ...shared, ...sun, 11: c.mirror.createView(), 12: c.skySampler, 1: c.sky.createView(), 2: c.skySampler, 5: c.shadow.createView(), 6: c.shadowSampler });
  const trees = await scenery(c,forest(c.detail),2,[32,144]);
  const mountain = mountains().bake(device);
  const canyon = banks(c.detail).bake(device);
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
      trees.cast(pass,z);
      pass.setPipeline(cast);
      pass.setBindGroup(0, shade);
      canyon(pass, z);
    },
    reflect(pass) {
      trees.reflect(pass,z);
      pass.setPipeline(mirror);
      pass.setBindGroup(0, reflected);
      canyon(pass, z);
    },
    draw(pass) {
      trees.draw(pass,z);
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
