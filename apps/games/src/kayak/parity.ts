import { height } from "./course.ts";
import { surface } from "./gorge.ts";
import { trainWgsl } from "./river.wgsl.ts";

/** Probe the actual river mesh across the entire course without a boat wake. */
export async function riverParity(device: GPUDevice, time: number) {
  const vertices = surface().points;
  const points = vertices.length / 11;
  const size = points * 4;
  const input = device.createBuffer({ size: 4 * size, usage: GPUBufferUsage.STORAGE, mappedAtCreation: true });
  const packed = new Float32Array(input.getMappedRange());
  for (let i = 0; i < points; i++) {
    for (let j = 0; j < 4; j++) packed[i * 4 + j] = vertices[i * 11 + j]!;
  }
  input.unmap();
  const output = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    const module = device.createShaderModule({
      code: trainWgsl + /* wgsl */ `
        @group(0) @binding(0) var<storage, read> vertices: array<vec4f>;
        @group(0) @binding(1) var<storage, read_write> heights: array<f32>;
        override TIME: f32;
        @compute @workgroup_size(64) fn probe(@builtin(global_invocation_id) id: vec3u) {
          if (id.x >= arrayLength(&vertices)) { return; }
          let p = vertices[id.x];
          heights[id.x] = riverHeight(p, waveTrain(p, TIME).x);
        }`,
    });
    const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module, constants: { TIME: time } } });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [input, output].map((buffer, binding) => ({ binding, resource: { buffer } })),
    }));
    pass.dispatchWorkgroups(Math.ceil(points / 64));
    pass.end();
    encoder.copyBufferToBuffer(output, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const drawn = new Float32Array(read.getMappedRange());
    let worstMm = 0, sum = 0;
    for (let i = 0; i < points; i++) {
      const y = height(vertices[i * 11]!, vertices[i * 11 + 2]!, time);
      const error = Math.abs(drawn[i]! - y) * 1000;
      worstMm = Math.max(worstMm, error);
      sum += error;
    }
    return { breakName: "cascade" as const, time, points, worstMm, meanMm: sum / points };
  } finally {
    for (const buffer of [input, output, read]) buffer.destroy();
  }
}
