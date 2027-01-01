/** Device setup, one-off texture baking, and the shader code every pass shares. */
export type Gpu = {
  device: GPUDevice;
  adapter: GPUAdapter;
  /** Format of the HDR scene image. */
  hdr: GPUTextureFormat;
  timing: boolean;
};

export class Unsupported extends Error {}

export const openGpu = async (): Promise<Gpu> => {
  const ask = () => navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  let adapter = await ask();
  // The browser's graphics process can still be starting. Give it a moment before giving up.
  for (let i = 0; !adapter && navigator.gpu && i < 4; i++) {
    await new Promise((done) => setTimeout(done, 250));
    adapter = await ask();
  }
  if (!adapter) throw new Unsupported("This browser cannot run WebGPU.");
  const want: GPUFeatureName[] = ["rg11b10ufloat-renderable", "timestamp-query"];
  const requiredFeatures = want.filter((feature) => adapter.features.has(feature));
  const device = await adapter.requestDevice({ requiredFeatures });
  return {
    device,
    adapter,
    hdr: device.features.has("rg11b10ufloat-renderable") ? "rg11b10ufloat" : "rgba16float",
    timing: device.features.has("timestamp-query"),
  };
};

export const FRAME_FLOATS = 100;

/** Per-frame constants. `Renderer` fills the buffer in this order. */
export const frameWgsl = /* wgsl */ `
struct Frame {
  viewProj: mat4x4f,
  shadow: mat4x4f,
  eye: vec4f,       // xyz, exposure
  right: vec4f,     // xyz scaled by tan(half width), viewport width
  up: vec4f,        // xyz scaled by tan(half height), width of a pixel one metre away
  forward: vec4f,   // xyz, water on the lens (0 to 1)
  sun: vec4f,       // direction to the sun, focus x of the water mesh
  sunColor: vec4f,  // rgb, speed of the break along the crest
  ambient: vec4f,   // sky light from above, lens immersion
  horizon: vec4f,   // haze colour, haze density
  wave: vec4f,      // front, celerity, 1 / phase length, time
  board: vec4f,     // board position, speed
  ocean: vec4f,     // swell height, advance, breaker weight, water texture origin
  entry: vec4f,     // open-water X offset, world Z, sheet column and local Z at contact
  world: mat4x4f,   // the wide shadow map that scenery casts into
  mirror: vec4f,    // height of the mirror plane, 1 while drawing the reflection, width of a wide shadow texel in metres, heading
}
@group(0) @binding(0) var<uniform> frame: Frame;
`;

/** Sunlight past the scenery, 0 to 1. Any surface can ask, whoever cast the shadow. */
export const worldShadowWgsl = /* wgsl */ `
fn worldShadow(map: texture_depth_2d, compare: sampler_comparison, p: vec3f, n: vec3f) -> f32 {
  let texel = frame.mirror.z;
  let q = frame.world * vec4f(p + n * texel * 1.6, 1.0);
  let uv = q.xy * vec2f(0.5, -0.5) + 0.5;
  let edge = max(abs(uv.x - 0.5), abs(uv.y - 0.5));
  if (edge > 0.497 || q.z < 0.0 || q.z > 1.0) { return 1.0; }
  let size = 1.0 / vec2f(textureDimensions(map));
  var s = 0.0;
  // A turned ring of taps. Hardware filtering softens each one further.
  for (var i = 0; i < 5; i++) {
    let a = f32(i) * 2.4;
    s += textureSampleCompareLevel(map, compare, uv + vec2f(cos(a), sin(a)) * sqrt(f32(i) * 0.5) * size, q.z + 0.0006);
  }
  return mix(s * 0.2, 1.0, smoothstep(0.42, 0.497, edge));
}
`;

export const skyLookupWgsl = /* wgsl */ `
const PI = 3.14159265;
// Panorama: azimuth across, elevation up with most rows near the horizon.
fn skyUv(d: vec3f) -> vec2f {
  let e = asin(clamp(d.y, -1.0, 1.0)) / (PI * 0.5);
  return vec2f(atan2(d.x, d.z) / (2.0 * PI) + 0.5, 1.0 - sqrt(max(e, 0.0)));
}
fn skyColor(d: vec3f, lod: f32) -> vec3f {
  return textureSampleLevel(skyMap, skySampler, skyUv(d), lod).rgb;
}
`;

const fullscreen = /* wgsl */ `
struct V { @builtin(position) position: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return V(vec4f(p * 2.0 - 1.0, 0.0, 1.0), vec2f(p.x, 1.0 - p.y));
}
`;
export const fullscreenWgsl = fullscreen;

/** Draws a fragment shader into a texture once, then builds its mip chain. The shader defines `fn bake(uv) -> vec4f`. */
export const bakeTexture = async (
  { device }: Gpu,
  options: { label: string; width: number; height: number; format: GPUTextureFormat; code: string; tiles?: number; /** Bound from 0 up. */ resources?: GPUBindingResource[] },
): Promise<GPUTexture> => {
  const { label, width, height, format, code, tiles = 1, resources } = options;
  const mips = Math.floor(Math.log2(Math.min(width, height)));
  const texture = device.createTexture({
    label, size: [width, height], format, mipLevelCount: mips,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const make = (source: string) => {
    const module = device.createShaderModule({ label, code: fullscreen + source });
    return device.createRenderPipelineAsync({
      label, layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] },
    });
  };
  const [draw, shrink] = await Promise.all([
    make(code + `@fragment fn fs(v: V) -> @location(0) vec4f { return bake(v.uv); }`),
    make(`@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
@fragment fn fs(v: V) -> @location(0) vec4f { return textureSampleLevel(source, smp, v.uv, 0.0); }`),
  ]);
  const bound = resources && device.createBindGroup({ layout: draw.getBindGroupLayout(0), entries: resources.map((resource, binding) => ({ binding, resource })) });
  const view = (level: number) => texture.createView({ baseMipLevel: level, mipLevelCount: 1 });
  // Large bakes are split into bands so that no single submission holds the GPU for long.
  for (let i = 0; i < tiles; i++) {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: view(0), loadOp: i ? "load" : "clear", storeOp: "store" }],
    });
    pass.setPipeline(draw);
    if (bound) pass.setBindGroup(0, bound);
    const y = Math.floor((height * i) / tiles);
    pass.setScissorRect(0, y, width, Math.floor((height * (i + 1)) / tiles) - y);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    if (tiles > 1) await device.queue.onSubmittedWorkDone();
  }
  const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear", addressModeU: "repeat" });
  const encoder = device.createCommandEncoder();
  for (let level = 1; level < mips; level++) {
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: view(level), loadOp: "clear", storeOp: "store" }],
    });
    pass.setPipeline(shrink);
    pass.setBindGroup(0, device.createBindGroup({
      layout: shrink.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: view(level - 1) }, { binding: 1, resource: sampler }],
    }));
    pass.draw(3);
    pass.end();
  }
  device.queue.submit([encoder.finish()]);
  return texture;
};
