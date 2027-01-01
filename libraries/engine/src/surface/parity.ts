/** Measures how far the drawn wave is from the one physics feels. */
import { breakerWgsl } from "./breaker.wgsl.ts";
import { surfacePoint, type Breaker } from "./breaker.ts";
import { COLUMNS } from "./profile.ts";
import { FRAME_FLOATS, frameWgsl, type Gpu } from "../gpu/device.ts";
import { random } from "../math.ts";

export const measureParity = async ({ device }: Gpu, wave: Breaker, count = 20000) => {
  const module = device.createShaderModule({
    code: frameWgsl + breakerWgsl(0, 1) + /* wgsl */ `
@group(0) @binding(2) var<storage, read> asked: array<vec2f>;
@group(0) @binding(3) var<storage, read_write> answered: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&asked)) { return; }
  let q = asked[id.x];
  let s = sheetAt(q.x, q.y);
  answered[id.x * 2u] = vec4f(s.position, s.phase);
  answered[id.x * 2u + 1u] = vec4f(s.normal, s.light.z);
}`,
  });
  const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module } });
  const next = random(7);
  const asked = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    asked[i * 2] = wave.front - 60 + next() * 120;
    asked[i * 2 + 1] = 12 + next() * (COLUMNS - 26);
  }
  const frame = new Float32Array(FRAME_FLOATS);
  frame.set([wave.front, wave.options.celerity, 1 / wave.options.phaseLength, wave.time], 64);
  const make = (data: Float32Array<ArrayBuffer>, usage: number) => {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const size = count * 32;
  const out = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const resources = [make(frame, GPUBufferUsage.UNIFORM), make(wave.table, GPUBufferUsage.STORAGE), make(asked, GPUBufferUsage.STORAGE), out];
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: resources.map((buffer, binding) => ({ binding, resource: { buffer } })),
  }));
  pass.dispatchWorkgroups(Math.ceil(count / 64));
  pass.end();
  encoder.copyBufferToBuffer(out, 0, read, 0, size);
  device.queue.submit([encoder.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const got = new Float32Array(read.getMappedRange());
  const point = surfacePoint();
  let worst = 0;
  let sum = 0;
  let tilt = 0;
  for (let i = 0; i < count; i++) {
    wave.evaluate(asked[i * 2]!, asked[i * 2 + 1]!, point);
    const d = Math.hypot(...point.position.map((v, k) => v - got[i * 8 + k]!));
    worst = Math.max(worst, d);
    sum += d;
    const c = point.normal[0] * got[i * 8 + 4]! + point.normal[1] * got[i * 8 + 5]! + point.normal[2] * got[i * 8 + 6]!;
    tilt = Math.max(tilt, Math.acos(Math.min(1, c)));
  }
  resources.forEach((buffer) => buffer.destroy());
  read.destroy();
  return { points: count, worstMm: worst * 1000, meanMm: (sum / count) * 1000, worstNormalDeg: (tilt * 180) / Math.PI };
};
