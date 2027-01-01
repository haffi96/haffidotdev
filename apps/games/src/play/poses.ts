import type { Gpu } from "@haffi/engine/gpu/device";
import { add, lookAt, mat4Mul, normalize, ortho, scale, type Vec3 } from "@haffi/engine/math";
import { QUALITY, Renderer } from "@haffi/engine/renderer";
import { CAST, RIDER_IDS } from "@haffi/engine/rider/cast";
import { Rider } from "@haffi/engine/rider/rider";
import { paddleOnBoard, popUp, standOnBoard, Tail } from "@haffi/engine/rider/ride";
import { Pose } from "@haffi/engine/rider/skeleton";
import { emeraldBay } from "../surf/location.ts";
import { loadModel } from "@haffi/engine/rider/mesh";

export const stages = ["Paddle", "Pop-up", "Carve", "Landing"] as const;

function poseAt({ pose, board }: Rider, stage: typeof stages[number]) {
  const { position, rotation } = board;
  if (stage === "Paddle") {
    paddleOnBoard(pose, position, rotation, 1, 1);
  } else {
    standOnBoard(pose, {
      board: position, boardRotation: rotation, up: [0, 1, 0], side: 1,
      crouch: stage === "Landing" ? 0.85 : 0.4, lean: stage === "Carve" ? 0.7 : 0,
      look: [0, 1, 8], trail: undefined, time: 1,
      motion: stage === "Landing" ? { land: 0.23, impact: 1 } : undefined,
    });
    if (stage === "Pop-up") {
      const prone = new Pose(pose.skeleton, pose.style);
      paddleOnBoard(prone, position, rotation, 1, 0, 1);
      popUp(pose, prone, rotation, 0.51);
    }
  }
  const tail = new Tail();
  for (let i = 0; i < 60; i++) tail.update(pose, position, 1 / 60);
}

/** Use the actual skinned depth pass, including hair. A fixed world scale
 * keeps rider height differences visible without any lighting or colour cues. */
export async function poseSheet(gpu: Gpu, stage: typeof stages[number]) {
  const renderer = await Renderer.create(gpu, { quality: QUALITY.low, look: emeraldBay, output: "rgba8unorm" });
  const { device } = gpu;
  const size = 192;
  const directions: Vec3[] = [[0, 0.14, 1], [1, 0.14, 0], [0, 0.14, -1], [-1, 0.14, 0]];
  const canvas = new OffscreenCanvas(size * directions.length, size * RIDER_IDS.length);
  const ctx = canvas.getContext("2d")!;
  const depth = device.createTexture({ size: [size, size], format: "depth32float",
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const bytesPerRow = size * 4;
  const read = device.createBuffer({ size: bytesPerRow * size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const target: Vec3 = [0, stage === "Paddle" ? 0.18 : 0.59, 0];
  for (const [row, id] of RIDER_IDS.entries()) {
    const rider = await Rider.create(renderer.context, CAST[id], await loadModel(id));
    poseAt(rider, stage);
    rider.prepare(device.queue);
    for (const [col, direction] of directions.entries()) {
      const eye = add(target, scale(direction, 4));
      const matrix = mat4Mul(ortho(1.12, 0.1, 10), lookAt(eye, target));
      device.queue.writeBuffer(renderer.context.frame, 64, new Float32Array(matrix));
      device.queue.writeBuffer(renderer.context.frame, 192, new Float32Array(normalize(direction)));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [],
        depthStencilAttachment: { view: depth.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" } });
      rider.shadow(pass);
      pass.end();
      encoder.copyTextureToBuffer({ texture: depth, aspect: "depth-only" }, { buffer: read, bytesPerRow }, [size, size]);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const pixels = new Float32Array(read.getMappedRange());
      const image = ctx.createImageData(size, size);
      let drawn = 0;
      for (let i = 0; i < pixels.length; i++) {
        const on = pixels[i]! > 0;
        if (on) drawn++;
        image.data.fill(on ? 22 : 242, i * 4, i * 4 + 3);
        image.data[i * 4 + 3] = 255;
      }
      read.unmap();
      if (!drawn) throw new Error("Empty silhouette for " + id);
      ctx.putImageData(image, col * size, row * size);
    }
  }
  depth.destroy();
  read.destroy();
  return canvas.convertToBlob({ type: "image/png" });
}
