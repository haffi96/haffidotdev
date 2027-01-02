/** Small rigid attachments, batched into one draw regardless of their number
 * of moving parts. Each part follows its own joint or physical object. */
import { frameWgsl, skyLookupWgsl, worldShadowWgsl } from "../gpu/device.ts";
import { add, cross, normalize, qRotate, scale, sub, type Quat, type Vec3 } from "../math.ts";
import type { Actor, ActorContext } from "../renderer.ts";

type Transform = { position: Vec3; rotation: Quat };
const tau = 2 * Math.PI;
/** Where between two values the colour changes, if it does. */
const edge = (a: number, b: number, at: (x: number) => Vec3): number[] => {
  const same = (p: Vec3, q: Vec3) => p[0] === q[0] && p[1] === q[1] && p[2] === q[2];
  const first = at(a);
  if (same(first, at(b))) return [];
  for (let i = 0; i < 14; i++) { const mid = (a + b) / 2; if (same(first, at(mid))) a = mid; else b = mid; }
  return [(a + b) / 2];
};
export class Equipment {
  vertices: number[] = [];
  indices: number[] = [];

  /** A series of closed cross sections along a path. Wind the sections
   * counterclockwise when looking back along the path. */
  loft(part: number, steps: number, around: number, point: (t: number, angle: number) => Vec3,
    colour: Vec3 | ((t: number, angle: number) => Vec3), shine = .3) {
    const start = this.vertices.length / 11;
    const paint = typeof colour === "function" ? colour : () => colour;
    const ts = Array.from({ length: steps + 1 }, (_, i) => i / steps), angles = Array.from({ length: around }, (_, i) => tau * i / around);
    if (typeof colour === "function") {
      // A pair of rings on either side of every change of colour keeps painted edges sharp.
      const both = [ts, angles] as const;
      const edges = [ts.slice(0, -1).flatMap((t, i) => angles.flatMap((a) => edge(t, ts[i + 1]!, (x) => paint(x, a)))),
        angles.flatMap((a, i) => ts.flatMap((t) => edge(a, angles[i + 1] ?? tau, (x) => paint(t, x))))];
      edges.forEach((found, k) => {
        const gap = k ? 0.004 : 0.0006;
        const kept: number[] = [];
        for (const e of found.sort((x, y) => x - y)) if (e - (kept.at(-1) ?? -1) > gap * 6) kept.push(e);
        both[k]!.push(...kept.flatMap((e) => [e - gap, e + gap]));
        both[k]!.sort((x, y) => x - y);
      });
    }
    ts.forEach((t, i) => angles.forEach((angle, j) => {
      const tangent = sub(point(t, angle + .005), point(t, angle - .005));
      const along = sub(point(Math.min(1, t + .001), angle), point(Math.max(0, t - .001), angle));
      this.vertices.push(...point(t, angle), ...normalize(cross(tangent, along)), ...paint(t, angle), part, shine);
      if (i === ts.length - 1) return;
      const n = angles.length, a = start + i * n + j, b = start + i * n + (j + 1) % n;
      this.indices.push(a, b, a + n, b, b + n, a + n);
    }));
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

const shader = frameWgsl + worldShadowWgsl + skyLookupWgsl + /* wgsl */ `
struct Part { x: vec4f, y: vec4f, z: vec4f, origin: vec4f };  // x.w is 1 for parts left out of the picture
@group(0) @binding(1) var<storage,read> parts: array<Part>;
@group(0) @binding(2) var shadowMap: texture_depth_2d;
@group(0) @binding(3) var compare: sampler_comparison;
@group(0) @binding(4) var worldMap: texture_depth_2d;
@group(0) @binding(5) var skyMap: texture_2d<f32>;
@group(0) @binding(6) var skySampler: sampler;
fn hash(p: vec3f) -> f32 { var q = fract(p * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
fn noise(p: vec3f) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3f(1.,0.,0.)), u.x), mix(hash(i + vec3f(0.,1.,0.)), hash(i + vec3f(1.,1.,0.)), u.x), u.y),
    mix(mix(hash(i + vec3f(0.,0.,1.)), hash(i + vec3f(1.,0.,1.)), u.x), mix(hash(i + vec3f(0.,1.,1.)), hash(i + vec3f(1.)), u.x), u.y), u.z);
}
struct In { @location(0) p: vec3f, @location(1) n: vec3f, @location(2) colour: vec3f, @location(3) partData: vec2f }
struct Out {
  @builtin(position) clip: vec4f, @location(0) p: vec3f, @location(1) n: vec3f,
  @location(2) colour: vec3f, @location(3) shine: f32, @location(4) own: vec3f, @location(5) @interpolate(flat) part: u32
}
fn axes(b: Part) -> mat3x3f { return mat3x3f(b.x.xyz, b.y.xyz, b.z.xyz); }
@vertex fn vs(v: In) -> Out {
  let b = parts[u32(v.partData.x)];
  let p = axes(b) * v.p + b.origin.xyz;
  return Out(select(frame.viewProj * vec4f(p, 1.), vec4f(0., 0., -1., 1.), b.x.w > .5), p, axes(b) * v.n, v.colour, v.partData.y, v.p, u32(v.partData.x));
}
@vertex fn depth(v: In) -> @builtin(position) vec4f {
  let b = parts[u32(v.partData.x)];
  return frame.shadow * vec4f(axes(b) * v.p + b.origin.xyz, 1.);
}
@fragment fn fs(v: Out) -> @location(0) vec4f {
  let pixel = max(length(fwidth(v.own)), 1e-5);
  var n = normalize(v.n);
  let eye = normalize(frame.eye.xyz - v.p);
  let rim = 1. - abs(clamp(dot(eye, n), -1., 1.));
  if (parts[0].origin.w > .5) {
    if ((u32(v.clip.x) + u32(v.clip.y)) % 2u == 0u) { discard; }
    return vec4f(mix(vec3f(.045,.43,.51), vec3f(.57,.93,.95), rim * rim * rim), 1.);
  }
  let b = axes(parts[v.part]); let sun = frame.sun.xyz;
  // Dull things are woven or rubber. Shiny things are moulded plastic with scuffs along their length.
  let woven = 1. - smoothstep(.1, .2, v.shine);
  let near = clamp(.0016 / pixel - .2, 0., 1.);
  let weave = v.own * 620.;
  let thread = vec3f(sin(weave.y + 1.57 * step(0., sin(weave.x * .5))), sin(weave.x), sin(weave.z));
  let wrinkle = vec3f(noise(v.own * 23.), noise(v.own * 23. + 9.), noise(v.own * 23. + 21.)) - .5;
  let scuff = smoothstep(.62, .84, noise(v.own * vec3f(260., 260., 17.))) * smoothstep(.45, .7, noise(v.own * 9. + 3.));
  let cell = floor(v.own * 105.); let at = fract(v.own * 105.) - .5;
  let o = (vec3f(hash(cell), hash(cell + 3.), hash(cell + 7.)) - .5) * .55;
  let size = .1 + .26 * hash(cell + 11.);
  let bead = (1. - woven) * clamp(.004 / pixel - .3, 0., 1.) * step(.58, hash(cell + 19.)) * smoothstep(size, size * .6, length(at - o));
  let grain = thread * .16 * near * woven + wrinkle * mix(.022, .34, woven) + normalize(at - o + vec3f(1e-4)) * bead * .55;
  n = normalize(n + b * grain);
  let rough = clamp(mix(.62 - v.shine * .72, .84, woven) + scuff * .22 * (1. - woven) - bead * .16, .1, .95);
  let q = frame.shadow * vec4f(v.p + normalize(v.n) * .004, 1.);
  let uv = q.xy * vec2f(.5,-.5) + .5;
  var visible = 0.; let texel = 1.3 / vec2f(textureDimensions(shadowMap));
  for (var i = 0; i < 4; i++) { visible += .25 * textureSampleCompareLevel(shadowMap, compare, uv + (vec2f(f32(i & 1), f32(i >> 1)) * 2. - 1.) * texel, q.z + .0002); }
  visible *= worldShadow(worldMap, compare, v.p, n);
  let nl = max(0., dot(sun, n)); let nv = max(abs(dot(n, eye)), .04);
  let h = normalize(sun + eye); let nh = max(dot(n, h), 0.); let a2 = rough * rough * rough * rough;
  let d = nh * nh * (a2 - 1.) + 1.;
  let glint = a2 / (3.14159 * d * d) * (.04 + .96 * pow(1. - max(dot(eye, h), 0.), 5.)) * .25 / ((nl * .7 + .3) * (nv * .7 + .3)) * nl;
  // Sky above, water and land below. Wet fabric is darker.
  let low = mix(vec3f(.05,.13,.14), frame.horizon.rgb * .3, .4);
  let ambient = mix(low, frame.ambient.rgb, .5 + .5 * n.y);
  let albedo = v.colour * mix(1. - scuff * .12, .74 + .2 * noise(v.own * 60.), woven);
  var c = albedo * (ambient + frame.sunColor.rgb * .3 * nl * visible);
  // Thin bright fabric and plastic pass a little light.
  c += albedo * frame.sunColor.rgb * .05 * max(dot(-eye, sun), 0.) * (1. - nl) * visible;
  let r = reflect(-eye, n);
  let env = mix(low * 1.2, skyColor(normalize(vec3f(r.x, abs(r.y) + .02, r.z)), 2. + rough * 6.), smoothstep(-.2, .25, r.y));
  c += env * (.04 + (1. - rough) * .96 * pow(1. - nv, 5.)) * mix(1., .35, woven);
  c += frame.sunColor.rgb * min(glint, 4.) * visible;
  c += albedo * ambient * woven * pow(1. - nv, 3.) * .5;
  return vec4f(c, 1.);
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

export async function equipment(c: ActorContext, mesh: Equipment, ghost = false): Promise<Actor & { update(parts: Transform[]): void; /** Leaves parts out of the picture, but not out of the shadow. */ hide(parts: readonly number[]): void }> {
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
    if (!shadow) entries.push({ binding: 2, resource: c.shadow.createView() }, { binding: 3, resource: c.shadowSampler }, { binding: 4, resource: c.world.createView() },
      { binding: 5, resource: c.sky.createView() }, { binding: 6, resource: c.skySampler });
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
    hide(parts) { for (let i = 0; i <= highest; i++) data[16 * i + 3] = Number(parts.includes(i)); },
    prepare(queue) { queue.writeBuffer(transforms, 0, data); },
    shadow: ghost ? () => {} : render(depth, true),
    draw: render(lit, false),
  };
}
