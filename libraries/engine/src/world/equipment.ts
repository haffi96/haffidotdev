import { sunlightWgsl, materialWgsl } from "../gpu/light.wgsl.ts";
/** Small rigid attachments, batched into one draw regardless of their number
 * of moving parts. Each part follows its own joint or physical object. */
import { frameWgsl } from "../gpu/device.ts";
import { add, cross, normalize, qRotate, scale, sub, type Quat, type Vec3 } from "../math.ts";
import type { Actor, ActorContext } from "../renderer.ts";

type Transform = { position: Vec3; rotation: Quat };
const tau = 2 * Math.PI;
export class Equipment {
  vertices: number[] = [];
  indices: number[] = [];

  /** A series of closed cross sections along a path. Wind the sections
   * counterclockwise when looking back along the path. */
  loft(part: number, steps: number, around: number, point: (t: number, angle: number) => Vec3,
    colour: Vec3 | ((t: number, angle: number) => Vec3), shine = .3) {
    const start = this.vertices.length / 11;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      for (let j = 0; j < around; j++) {
        const angle = tau * j / around;
        const tangent = sub(point(t, angle + .005), point(t, angle - .005));
        const along = sub(point(Math.min(1, t + .001), angle), point(Math.max(0, t - .001), angle));
        const normal = normalize(cross(tangent, along));
        const paint = typeof colour === "function" ? colour(t, angle) : colour;
        this.vertices.push(...point(t, angle), ...normal, ...paint, part, shine);
        if (i === steps) continue;
        const a = start + i * around + j, b = start + i * around + (j + 1) % around;
        this.indices.push(a, b, a + around, b, b + around, a + around);
      }
    }
  }

  oval(part: number, center: Vec3, radii: Vec3, colour: Vec3, shine = .25, sides = 18) {
    this.loft(part, Math.ceil(sides / 2), sides, (t, a) => {
      const e = (t - .5) * (Math.PI - .002);
      return add(center, [Math.cos(a) * Math.cos(e) * radii[0], Math.sin(a) * Math.cos(e) * radii[1], Math.sin(e) * radii[2]]);
    }, colour, shine);
  }

  tube(part: number, a: Vec3, b: Vec3, r: number, colour: Vec3, shine = .25) {
    const d = sub(b, a);
    const x = normalize(cross(d, Math.abs(normalize(d)[1]) > .9 ? [1, 0, 0] : [0, 1, 0]));
    const y = normalize(cross(d, x));
    this.loft(part, 1, 12, (t, angle) => add(add(a, scale(d, t)),
      add(scale(x, r * Math.cos(angle)), scale(y, r * Math.sin(angle)))), colour, shine);
  }
}

const shader = frameWgsl + sunlightWgsl + materialWgsl + /* wgsl */ `
struct Part { x: vec4f, y: vec4f, z: vec4f, origin: vec4f };
@group(0) @binding(1) var<storage,read> parts: array<Part>;
@group(0) @binding(2) var shadowMap: texture_depth_2d;
@group(0) @binding(3) var compare: sampler_comparison;
struct In { @location(0) p: vec3f, @location(1) n: vec3f, @location(2) colour: vec3f, @location(3) partData: vec2f }
struct Out {
  @builtin(position) clip: vec4f, @location(0) p: vec3f, @location(1) n: vec3f,
  @location(2) colour: vec3f, @location(3) shine: f32
}
fn axes(b: Part) -> mat3x3f { return mat3x3f(b.x.xyz, b.y.xyz, b.z.xyz); }
fn local(v: In) -> vec3f {
  if (v.partData.y >= 0.) { return v.p; }
  let t = smoothstep(.04,-.08,v.p.y);
  let gust = sin(frame.wave.w*12.+v.p.x*21.+t*2.) * t * clamp(frame.board.w*.13,0.,1.);
  return v.p+vec3f(.012*gust,.003*gust,-.013*gust);
}
@vertex fn vs(v: In) -> Out {
  let b = parts[u32(v.partData.x)];
  let p = axes(b) * local(v) + b.origin.xyz;
  return Out(frame.viewProj * vec4f(p, 1.), p, axes(b) * v.n, v.colour, abs(v.partData.y));
}
@vertex fn depth(v: In) -> @builtin(position) vec4f {
  let b = parts[u32(v.partData.x)];
  return frame.shadow * vec4f(axes(b) * local(v) + b.origin.xyz, 1.);
}
@fragment fn fs(v: Out) -> @location(0) vec4f {
  let n = normalize(v.n);
  let eye = normalize(frame.eye.xyz - v.p);
  let fresnel = pow(1. - abs(clamp(dot(eye,n), -1., 1.)), 3.);
  if (parts[0].origin.w > .5) {
    if ((u32(v.clip.x) + u32(v.clip.y)) % 2u == 0u) { discard; }
    return vec4f(mix(vec3f(.045,.43,.51), vec3f(.57,.93,.95), fresnel), 1.);
  }
  let q = frame.shadow * vec4f(v.p + n * .003, 1.);
  let uv = q.xy * vec2f(.5,-.5) + .5;
  let visible = textureSampleCompareLevel(shadowMap, compare, uv, q.z + .0002);
  let rough = clamp(.74 - v.shine*.82, .19, .77);
  let colour = material(v.p,n,v.colour,rough,visible * sunlight(v.p),.96);
  return vec4f(colour, 1.);
}
`;

const pipelines = new WeakMap<ActorContext, ReturnType<typeof compile>>();
async function compile(c: ActorContext) {
  const { device, hdr } = c.gpu;
  const module = device.createShaderModule({ label: "equipment", code: shader });
  const pipeline = (shadow: boolean) => device.createRenderPipelineAsync({
    label: shadow ? "equipment shadow" : "equipment",
    layout: "auto", vertex: {
      module, entryPoint: shadow ? "depth" : "vs",
      buffers: [{ arrayStride: 44, attributes: [0, 12, 24, 36].map((offset, shaderLocation) =>
        ({ offset, shaderLocation, format: shaderLocation === 3 ? "float32x2" : "float32x3" })) }],
    },
    fragment: shadow ? undefined : { module, targets: [{ format: hdr }] },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
    multisample: { count: shadow ? 1 : c.samples },
  });
  return Promise.all([pipeline(false), pipeline(true)]);
}

export async function equipment(c: ActorContext, mesh: Equipment, ghost = false): Promise<Actor & { update(parts: Transform[]): void }> {
  const { device } = c.gpu;
  if (!pipelines.has(c)) pipelines.set(c, compile(c));
  const [lit, depth] = await pipelines.get(c)!;
  const upload = (data: Uint32Array<ArrayBuffer> | Float32Array<ArrayBuffer>, usage: number) => {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const vertices = upload(new Float32Array(mesh.vertices), GPUBufferUsage.VERTEX);
  const indices = upload(new Uint32Array(mesh.indices), GPUBufferUsage.INDEX);
  const count = mesh.indices.length;
  let highest = 0;
  for (let i = 9; i < mesh.vertices.length; i += 11) highest = Math.max(highest, mesh.vertices[i]!);
  const data = new Float32Array((highest + 1) * 16);
  const transforms = upload(data, GPUBufferUsage.STORAGE);
  const render = (p: GPURenderPipeline, shadow: boolean) => {
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: c.frame } }, { binding: 1, resource: { buffer: transforms } },
    ];
    if (!shadow) entries.push({ binding: 2, resource: c.shadow.createView() }, { binding: 3, resource: c.shadowSampler },
      { binding: 9, resource: c.landscape.createView() }, { binding: 10, resource: c.shadowSampler });
    const group = device.createBindGroup({ layout: p.getBindGroupLayout(0), entries });
    return (pass: GPURenderPassEncoder) => {
      pass.setPipeline(p);
      pass.setBindGroup(0, group);
      pass.setVertexBuffer(0, vertices);
      pass.setIndexBuffer(indices, "uint32");
      pass.drawIndexed(count);
    };
  };
  return {
    update(parts) {
      parts.forEach(({ position, rotation }, i) => {
        data.set(qRotate(rotation, [1, 0, 0]), 16 * i);
        data.set(qRotate(rotation, [0, 1, 0]), 16 * i + 4);
        data.set(qRotate(rotation, [0, 0, 1]), 16 * i + 8);
        data.set(position, 16 * i + 12);
      });
      data[15] = Number(ghost);
    },
    prepare(queue) { queue.writeBuffer(transforms, 0, data); },
    shadow: ghost ? () => {} : render(depth, true),
    draw: render(lit, false),
  };
}
