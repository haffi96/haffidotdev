/** VP9 in a simple IVF container. Integer timestamps avoid dropped/duplicated
 * frames when readback or encoding runs slower than the game clock. */
export async function record(width: number, height: number, count: number, next: () => Promise<ImageData>) {
  const header = new ArrayBuffer(32);
  const view = new DataView(header);
  new Uint8Array(header).set([68, 75, 73, 70, 0, 0, 32, 0, 86, 80, 57, 48]);
  view.setUint16(12, width, true);
  view.setUint16(14, height, true);
  view.setUint32(16, 60, true);
  view.setUint32(20, 1, true);
  view.setUint32(24, count, true);
  const parts: BlobPart[] = [header];
  let error: DOMException | undefined;
  const encoder = new VideoEncoder({
    error(e) { error = e; },
    output(chunk) {
      const packet = new ArrayBuffer(12 + chunk.byteLength);
      const data = new DataView(packet);
      data.setUint32(0, chunk.byteLength, true);
      data.setBigUint64(4, BigInt(Math.round(chunk.timestamp * 60 / 1e6)), true);
      chunk.copyTo(new Uint8Array(packet, 12));
      parts.push(packet);
    },
  });
  encoder.configure({ codec: "vp09.00.51.08", width, height, framerate: 60, bitrate: 32e6, latencyMode: "realtime" });
  const ctx = new OffscreenCanvas(width, height).getContext("2d")!;
  try {
    for (let i = 0; i < count; i++) {
      ctx.putImageData(await next(), 0, 0);
      const frame = new VideoFrame(ctx.canvas, { timestamp: Math.round(i * 1e6 / 60) });
      encoder.encode(frame, { keyFrame: i % 120 === 0 });
      frame.close();
      if (encoder.encodeQueueSize > 6) await encoder.flush();
    }
    await encoder.flush();
    if (parts.length !== count + 1) throw new Error("Incomplete recording");
    return new Blob(parts);
  } finally {
    if (encoder.state !== "closed") encoder.close();
    if (error) throw error;
  }
}
