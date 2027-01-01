/** Everything that flies or falls: paddle splash, bow spray, ledge mist and the side waterfalls. Each drop
 * works out where it is from the clock alone, so a paused or replayed moment looks the same. */
import { frameWgsl, worldShadowWgsl } from "@haffi/engine/gpu/device";
import { particlesWgsl } from "@haffi/engine/gpu/particles.wgsl";
import { lerp, random, type Vec3 } from "@haffi/engine/math";
import type { ActorContext } from "@haffi/engine/renderer";
import { airWgsl } from "@haffi/engine/world/landscape";
import { bedHeight, center, drops, halfWidth, level, rapid, rocks } from "./course.ts";
import { cascades } from "./gorge.ts";

/** Where drops start: position, then strength. Hull spray has strength -1 and blades -2. */
function emitters(share: number) {
  const seeds: number[] = [];
  const roll = random(907);
  const many = (n: number) => Math.round(n * share);
  for (let i = 0; i < many(1000); i++) seeds.push(0, 0, 0, -1);
  for (let i = 0; i < many(900); i++) seeds.push(0, 0, 0, -2);
  for (const r of rocks) for (let i = 0; i < many(70); i++) {
    const a = Math.PI + Math.PI * roll(), x = r.x + Math.cos(a) * r.radius, z = r.z + Math.sin(a) * r.radius;
    seeds.push(x, bedHeight(x, z), z, 0.3 + rapid(z) * 0.45);
  }
  for (const drop of drops) for (let i = 0; i < many(1500); i++) {
    const t = roll() ** 1.4, z = drop.z + drop.length * (0.72 + t * 1.9);
    const x = center(z) + halfWidth(z) * (2 * roll() - 1);
    seeds.push(x, bedHeight(x, z) + 0.05, z, (0.62 + 0.14 * drop.height) * (1 - t * 0.55));
  }
  for (const fall of cascades) for (let i = 0; i < many(260); i++) {
    const z = fall.z + (roll() + roll() - 1) * 1.9, x = center(fall.z) + fall.side * (halfWidth(fall.z) - 0.5 + (roll() - 0.5) * 2);
    seeds.push(x, bedHeight(x, z), z, 1.15);
  }
  return new Float32Array(seeds);
}

/** Three loose sheets per waterfall: position, then distance across, metres fallen and which sheet. */
function curtains() {
  const points: number[] = [], triangles: number[] = [];
  for (const { z, side, height } of cascades) for (let sheet = 0; sheet < 3; sheet++) {
    const rows = 22, columns = 6;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) {
      const v = j / rows, u = i / columns * 2 - 1, drop = height * v ** 1.55;
      // Leaves the lip moving outwards, strikes a shelf half way down and spreads.
      const shelf = 0.5 * Math.max(0, Math.min(1, (v - 0.46) * 12));
      const out = 2.6 - 1.5 * Math.sqrt(v) - shelf - sheet * 0.2 * v - u * u * 0.18;
      const wide = lerp(0.75, 1.55, v) * (1 + sheet * 0.14);
      const p: Vec3 = [center(z) + side * (halfWidth(z) + out - 1.1), level(z) + height - drop, z + u * wide];
      const id = points.push(...p, u, drop, sheet) / 6 - 1;
      if (i && j) triangles.push(id - columns - 2, id - columns - 1, id - 1, id - 1, id - columns - 1, id);
    }
  }
  return { points: new Float32Array(points), triangles: new Uint16Array(triangles) };
}

export const boatWgsl = /* wgsl */ `
struct Boat { direction: vec2f, stroke: vec2f, gate: f32, contact: f32, landing: f32, reverse: f32 }
`;

const wgsl = frameWgsl + worldShadowWgsl + airWgsl + particlesWgsl + boatWgsl + /* wgsl */ `
@group(0) @binding(1) var<uniform> boat: Boat;
@group(0) @binding(2) var noise: texture_2d<f32>;
@group(0) @binding(3) var repeat: sampler;
@group(0) @binding(4) var worldMap: texture_depth_2d;
@group(0) @binding(5) var compare: sampler_comparison;
fn rnd(x: f32) -> f32 { var p = fract(x * vec3f(0.1031, 0.1197, 0.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
struct Drop { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) tint: vec4f, @location(2) seed: vec2f, @location(3) p: vec3f }

@vertex fn spray(@location(0) source: vec4f, @builtin(instance_index) i: u32, @builtin(vertex_index) j: u32) -> Drop {
  let none = Drop(vec4f(2.0, 2.0, 2.0, 1.0), vec2f(), vec4f(), vec2f(), vec3f());
  let hull = source.w < 0.0; let blade = source.w < -1.5;
  if (!hull && abs(source.z - frame.board.z) > 75.0) { return none; }
  let seed = f32(i) + 7.0; let kind = rnd(seed + 50.0);
  // Three sizes: beads, torn rags of water, and mist.
  let mist = kind > select(0.8, 0.94, hull); let rag = !mist && kind > select(0.5, 0.72, hull);
  let life = (0.45 + rnd(seed) * 0.5) * select(1.0, 2.6, mist && !hull);
  let clock = frame.wave.w / life + rnd(seed + 100.0);
  let t = fract(clock); let id = seed + floor(clock) * 41.3; let age = t * life;
  let a = rnd(id + 1.0); let b = rnd(id + 2.0); let c = rnd(id + 3.0); let e = rnd(id + 4.0);
  var p = source.xyz; var v = vec3f(); var strength = source.w; var show = 1.0;
  let ahead = boat.direction; let left = vec2f(ahead.y, -ahead.x); let speed = frame.board.w;
  if (blade) {
    let side = select(-1.0, 1.0, boat.stroke.x >= 0.0);
    let phase = max(boat.stroke.x, boat.stroke.y);
    // Most of it is thrown as the blade digs in, and flung as it leaves.
    let dig = smoothstep(0.08, 0.16, phase) * (1.0 - smoothstep(0.2, 0.34, phase));
    let exit = smoothstep(0.5, 0.58, phase) * (1.0 - smoothstep(0.66, 0.8, phase));
    strength = boat.contact * (dig * 0.8 + exit) * smoothstep(0.02, 0.12, phase);
    let along = mix(0.62, -0.5, clamp(phase * 1.5, 0.0, 1.0)) * (1.0 - 2.0 * boat.reverse);
    let at = ahead * (along + (a - 0.5) * 0.3) + left * side * (0.74 + b * 0.16);
    // Stay with the place where the drop was born, not with the moving boat.
    p = frame.board.xyz + vec3f(at.x, -0.04, at.y) - vec3f(ahead.x, 0.0, ahead.y) * speed * age;
    v = vec3f(0.0, 1.0 + 2.6 * c * c, 0.0) + vec3f(left.x, 0.0, left.y) * side * (0.3 + 1.5 * a) - vec3f(ahead.x, 0.0, ahead.y) * mix(-0.6, 1.8, e);
  } else if (hull) {
    let side = sign(a - 0.5);
    let plunge = boat.landing;
    strength = boat.contact * (0.42 * smoothstep(5.0, 10.0, speed) * step(0.35, rnd(seed + 9.0)) + 1.6 * plunge);
    let at = ahead * mix(1.22, 0.1, b * b) + left * side * (0.1 + 0.24 * b);
    p = frame.board.xyz + vec3f(at.x, -0.03, at.y) - vec3f(ahead.x, 0.0, ahead.y) * speed * age * 0.75;
    v = vec3f(left.x, 0.0, left.y) * side * (0.7 + 1.5 * c + plunge * 2.6) + vec3f(0.0, 0.9 + 1.7 * e + plunge * 4.2 * c, 0.0) + vec3f(ahead.x, 0.0, ahead.y) * plunge * 2.5 * e;
  } else {
    let s = strength;
    v = vec3f((a - 0.5) * 3.4, 1.6 + 3.6 * b * b, 0.6 + 3.2 * c) * s;
    if (mist) { v = vec3f((a - 0.5) * 1.6, 0.5 + 0.9 * b, 0.8 + 0.8 * c); }
    show = smoothstep(0.0, 0.25, s);
  }
  show *= smoothstep(0.04, 0.42, strength);
  if (show < 0.01) { return none; }
  let fall = select(vec3f(0.0, -9.81, 0.0), vec3f(0.0, -0.35, 0.0), mist);
  let part = ballistic(p, v, age, vec3f(0.3, 0.0, 0.5), fall, select(0.8, 1.3, mist));
  let grow = clamp(strength, 0.3, 1.3);
  let radius = select(select(0.0025 + 0.0085 * e * e * e, (0.02 + 0.05 * e * e) * (0.7 + 0.9 * t) * select(1.7, 1.0, hull), rag), (0.28 + t * 1.15) * select(grow, 0.42, hull), mist);
  let right = normalize(frame.right.xyz); let up = normalize(frame.up.xyz);
  // Smear along the path that the moving camera sees.
  let seen = part.velocity - vec3f(ahead.x, 0.0, ahead.y) * speed;
  let axis = streakAxis(seen, right, up, radius, select(select(0.011, select(0.014, 0.034, hull), rag), 0.0, mist));
  let corner = vec2f(f32(j & 1u), f32(j >> 1u)) * 2.0 - 1.0;
  let d = corner.x * axis + corner.y * vec2f(-axis.y, axis.x) * radius / max(0.0001, length(axis));
  let at = part.position;
  let away = frame.eye.xyz - at; let dist = length(away);
  let back = pow(max(dot(-away / dist, frame.sun.xyz), 0.0), 4.0);
  let sun = worldShadow(worldMap, compare, at, vec3f(0.0, 1.0, 0.0));
  let light = frame.ambient.rgb * 0.8 + frame.sunColor.rgb * sun * (0.2 + 0.55 * back);
  let fade = smoothstep(0.0, 0.08, t) * pow(1.0 - t, select(0.7, 1.3, mist)) * (1.0 - smoothstep(50.0, 75.0, abs(source.z * f32(!hull) + frame.board.z * f32(hull) - frame.board.z)))
    * smoothstep(radius + 0.2, radius * 3.0 + 1.0, dist);
  let alpha = show * fade * select(select(0.85, select(0.55, 0.24, hull), rag), select(0.12, 0.08, hull), mist);
  return Drop(frame.viewProj * vec4f(at + d.x * right + d.y * up, 1.0), corner, vec4f(light, alpha), vec2f(a * 9.0 + t * 0.15, select(select(0.0, 1.0, rag), 2.0, mist)), at);
}
@fragment fn droplet(v: Drop) -> @location(0) vec4f {
  let r = length(v.uv); let n = textureSample(noise, repeat, v.uv * 0.09 + v.seed.x); let m = textureSample(noise, repeat, v.uv * 0.11 - v.seed.x * 1.7);
  var a = smoothstep(1.0, 0.35, r);
  var glint = 0.75 + 1.1 * smoothstep(0.5, 0.0, length(v.uv - vec2f(-0.15, 0.3)));
  if (v.seed.y > 0.5) { a = smoothstep(0.0, 0.75, (1.0 - r * r) * 1.05 - (1.0 - m.w) * 0.62 - (1.0 - m.y) * 0.34) * 0.8; glint = 0.75 + 0.5 * m.y; }
  if (v.seed.y > 1.5) { a = smoothstep(1.0, 0.0, r) * (0.35 + 0.9 * n.w) * (0.6 + 0.6 * m.w); glint = 1.0; }
  return vec4f(air(v.tint.rgb * glint, v.p), a * v.tint.a);
}

struct Sheet { @builtin(position) clip: vec4f, @location(0) p: vec3f, @location(1) at: vec3f }
@vertex fn curtain(@location(0) p: vec3f, @location(1) at: vec3f) -> Sheet {
  let sway = sin(frame.wave.w * 1.7 + p.y * 0.8 + at.z * 2.0) * 0.05 * at.y * 0.3;
  let q = p + vec3f(0.0, 0.0, sway);
  return Sheet(frame.viewProj * vec4f(q, 1.0), q, at);
}
@fragment fn falling(v: Sheet) -> @location(0) vec4f {
  // Falling water speeds up, so the pattern stretches with the square root of the drop.
  let fallen = sqrt(v.at.y * 2.0 / 9.81 + 0.02);
  let t = frame.wave.w; let s = v.at.z;
  let lanes = textureSample(noise, repeat, vec2f(v.at.x * 0.13 + s * 0.31, fallen * 0.34 - t * 0.33));
  let threads = textureSample(noise, repeat, vec2f(v.at.x * 0.55 + s * 0.17, fallen * 0.62 - t * 0.66));
  let edge = 1.0 - smoothstep(0.45 + 0.3 * lanes.w, 0.98, abs(v.at.x));
  let body = lanes.x * 0.6 + threads.x * 0.45 + threads.y * 0.22;
  let a = edge * smoothstep(0.36 + 0.13 * s + 0.1 * min(v.at.y * 0.1, 1.0), 0.84, body) * smoothstep(0.0, 0.35, v.at.y + 0.1);
  let sun = worldShadow(worldMap, compare, v.p, vec3f(0.0, 1.0, 0.0));
  let eye = normalize(v.p - frame.eye.xyz); let back = pow(max(dot(eye, frame.sun.xyz), 0.0), 3.0);
  let c = vec3f(0.82, 0.9, 0.94) * (frame.ambient.rgb * 0.75 + frame.sunColor.rgb * sun * (0.15 + 0.3 * back)) * (0.55 + 0.7 * threads.y);
  return vec4f(air(c, v.p), a * 0.93);
}`;

export async function createSpray(c: ActorContext, boat: GPUBuffer, noise: GPUTexture) {
  const { device, hdr } = c.gpu;
  const module = device.createShaderModule({ label: "whitewater", code: wgsl });
  const blend: GPUBlendState = { color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" }, alpha: {} };
  const make = (vertex: string, fragment: string, buffers: GPUVertexBufferLayout[], topology: GPUPrimitiveTopology) => device.createRenderPipelineAsync({
    layout: "auto", label: vertex, primitive: { topology }, vertex: { module, entryPoint: vertex, buffers },
    fragment: { module, entryPoint: fragment, targets: [{ format: hdr, blend }] },
    depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater" }, multisample: { count: c.samples },
  });
  const [spray, curtain] = await Promise.all([
    make("spray", "droplet", [{ arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] }], "triangle-strip"),
    make("curtain", "falling", [{ arrayStride: 24, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32x3" }] }], "triangle-list"),
  ]);
  const upload = (data: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>, usage: number) => {
    const b = device.createBuffer({ size: Math.ceil(data.byteLength / 4) * 4, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, data);
    return b;
  };
  const seeds = emitters(c.quality.scatter), sheets = curtains();
  const sources = upload(seeds, GPUBufferUsage.VERTEX), points = upload(sheets.points, GPUBufferUsage.VERTEX), triangles = upload(sheets.triangles, GPUBufferUsage.INDEX);
  const shared: Record<number, GPUBindingResource> = { 0: { buffer: c.frame }, 1: { buffer: boat }, 2: noise.createView(), 3: c.sampler, 4: c.world.createView(), 5: c.shadowSampler };
  const group = (pipeline: GPURenderPipeline, skip: number[] = []) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
    entries: Object.entries(shared).filter(([k]) => !skip.includes(Number(k))).map(([k, resource]) => ({ binding: Number(k), resource })) });
  const drops = group(spray), water = group(curtain, [1]);
  return (pass: GPURenderPassEncoder) => {
    pass.setPipeline(curtain); pass.setBindGroup(0, water); pass.setVertexBuffer(0, points); pass.setIndexBuffer(triangles, "uint16"); pass.drawIndexed(sheets.triangles.length);
    pass.setPipeline(spray); pass.setBindGroup(0, drops); pass.setVertexBuffer(0, sources); pass.draw(4, seeds.length / 4);
  };
}
