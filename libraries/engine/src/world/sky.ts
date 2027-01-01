/** Sky, sun and volumetric cumulus, baked once into a panorama that the sky pass and the water reflections share. */
import { bakeTexture, frameWgsl, fullscreenWgsl, skyLookupWgsl, type Gpu } from "../gpu/device.ts";
import { noiseWgsl } from "../gpu/noise.wgsl.ts";
import type { Vec3 } from "../math.ts";

export type SkyLook = {
  sun: Vec3;
  zenith: Vec3;
  horizon: Vec3;
  /** The horizon under the sun, where light has crossed the most air. */
  dusk: Vec3;
  /** Glow around the sun. */
  glow: Vec3;
  sunColor: Vec3;
  cloudCover: number;
  seed: number;
};

const vec = (v: Vec3) => `vec3f(${v.map((x) => x.toFixed(5)).join(", ")})`;

/** Lumps to build clouds from: billows, then three finer sizes of bubble. Repeats in every direction. */
const bakeBillows = async ({ device }: Gpu, size = 128) => {
  const texture = device.createTexture({
    label: "billows", size: [size, size, size], dimension: "3d", format: "rgba8unorm", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const module = device.createShaderModule({
    label: "billows",
    code: /* wgsl */ `
@group(0) @binding(0) var billows: texture_storage_3d<rgba8unorm, write>;
fn hash3(p: vec3f, period: f32) -> vec3f {
  var q = fract((p - floor(p / period) * period) * vec3f(0.1031, 0.1030, 0.0973) + 0.07);
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yxx) * q.zyx);
}
fn bubbles(p: vec3f, period: f32) -> f32 {
  let i = floor(p); let f = p - i; var d = 9.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let o = vec3f(f32(x), f32(y), f32(z)); let r = o + hash3(i + o, period) - f; d = min(d, dot(r, r));
  } } }
  return 1.0 - min(sqrt(d), 1.0);
}
fn smoothNoise(p: vec3f, period: f32) -> f32 {
  let i = floor(p); let f = p - i; let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  var c: array<f32, 8>;
  for (var k = 0; k < 8; k++) {
    let o = vec3f(f32(k & 1), f32((k >> 1) & 1), f32(k >> 2));
    c[k] = dot(normalize(hash3(i + o, period) - 0.5), f - o);
  }
  return mix(mix(mix(c[0], c[1], w.x), mix(c[2], c[3], w.x), w.y), mix(mix(c[4], c[5], w.x), mix(c[6], c[7], w.x), w.y), w.z);
}
@compute @workgroup_size(4, 4, 4) fn bake(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec3f(id) + 0.5) / ${size}.0;
  let a = bubbles(p * 4.0, 4.0); let b = bubbles(p * 8.0, 8.0); let c = bubbles(p * 16.0, 16.0); let d = bubbles(p * 32.0, 32.0);
  let soft = 0.5 + smoothNoise(p * 4.0, 4.0) * 0.62 + smoothNoise(p * 8.0, 8.0) * 0.31 + smoothNoise(p * 16.0, 16.0) * 0.155;
  let round = a * 0.625 + b * 0.25 + c * 0.125;
  // Smooth noise swollen by the bubbles: connected like mist, round like cauliflower.
  let billow = clamp((soft - (round - 1.0)) / (2.0 - round) * 0.55 + round * 0.55, 0.0, 1.0);
  textureStore(billows, id, vec4f(billow, a * 0.625 + b * 0.25 + c * 0.125, b * 0.625 + c * 0.25 + d * 0.125, c * 0.7 + d * 0.3));
}`,
  });
  const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module } });
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: texture.createView() }] }));
  pass.dispatchWorkgroups(size / 4, size / 4, size / 4);
  pass.end();
  device.queue.submit([encoder.finish()]);
  return texture;
};

export const bakeSky = async (gpu: Gpu, look: SkyLook, width: number) => {
  const billows = await bakeBillows(gpu);
  const smp = gpu.device.createSampler({ minFilter: "linear", magFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat" });
  const sky = await bakeTexture(gpu, {
    label: "sky", width, height: width / 4, format: "rgba16float", tiles: 24, resources: [billows.createView(), smp],
    code: noiseWgsl + /* wgsl */ `
@group(0) @binding(0) var billows: texture_3d<f32>;
@group(0) @binding(1) var smp: sampler;
const SUN = ${vec(look.sun)};
fn clear(d: vec3f) -> vec3f {
  let e = max(d.y, 0.0);
  let s = max(dot(d, SUN), 0.0);
  let round = dot(normalize(d.xz + vec2f(1e-5, 0.0)), normalize(SUN.xz));
  let toward = pow(max(0.5 + 0.5 * round, 0.0), 2.2);
  var c = mix(${vec(look.horizon)}, ${vec(look.zenith)}, 1.0 - exp(-e * 4.4));
  // Warm light lies in a band along the horizon, deepest under the sun.
  c = mix(c, ${vec(look.dusk)}, exp(-e * mix(11.0, 4.2, toward)) * (0.12 + 0.8 * toward));
  c += ${vec(look.glow)} * (0.16 * pow(s, 5.0) + 0.42 * pow(s, 28.0) + 1.5 * pow(s, 260.0));
  return c;
}
const BASE = 1100.0;
const TOP = 4200.0;
fn cover(p: vec2f) -> f32 {
  let a = valueNoise3(vec3f(p * 0.00013, ${look.seed.toFixed(2)}));
  let b = valueNoise3(vec3f(p * 0.00046, ${(look.seed + 7.3).toFixed(2)}));
  return smoothstep(${(0.78 - look.cloudCover * 0.5).toFixed(3)}, ${(1.02 - look.cloudCover * 0.3).toFixed(3)}, a * 0.68 + b * 0.44);
}
fn density(p: vec3f, c: f32, fine: bool) -> f32 {
  let h = (p.y - BASE) / (TOP - BASE);
  if (h < 0.0 || h > 1.0 || c < 0.02) { return 0.0; }
  // Flat below, towering where there is most cloud.
  let tower = 0.16 + 0.84 * c * c;
  // Wind shears the upper lobes. Turbulence eats into the flat condensation layer below.
  let curl = textureSampleLevel(billows, smp, p / 1840.0 + vec3f(0.4, 0.0, 0.2), 0.0);
  let base = 0.09 * curl.x + 0.055 * curl.z;
  let shape = smoothstep(base - 0.06, base + 0.065, h) * (1.0 - smoothstep(tower * 0.35, tower, h));
  let big = textureSampleLevel(billows, smp, (p + vec3f(h * 1550.0, curl.x * 530.0, h * 720.0)) / 4900.0, 0.0);
  var d = big.x * shape * (0.45 + 0.55 * c) - (1.0 - c) * 0.3 - ${(0.36 - 0.55 * Math.max(0, look.cloudCover - 1)).toFixed(3)};
  if (d <= 0.0) { return 0.0; }
  if (fine) {
    let small = textureSampleLevel(billows, smp, p / 1150.0 + 0.3, 0.0);
    let wisp = textureSampleLevel(billows, smp, p / 310.0, 0.0).z;
    // Edges fray downwards into wisps and swell upwards into knobs.
    let bite = small.x * 0.55 + small.z * 0.45;
    d -= (1.0 - smoothstep(0.0, 0.3, d)) * ((0.82 - bite) * 0.32 + (0.74 - wisp) * 0.09);
  }
  return clamp(d * 5.0, 0.0, 1.0);
}
fn big4(p: vec3f) -> f32 { return textureSampleLevel(billows, smp, vec3f(p.x, 900.0, p.z) / 3900.0, 0.0).x; }
fn scatter(c: f32, g: f32) -> f32 { return (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5); }
fn bake(uv: vec2f) -> vec4f {
  let az = (uv.x - 0.5) * 6.2831853;
  let el = pow(1.0 - uv.y, 2.0) * 1.5707963;
  let d = vec3f(sin(az) * cos(el), sin(el), cos(az) * cos(el));
  let sky = clear(d);
  let mu = dot(d, SUN);
  var col = vec3f(0.0); var through = 1.0;
  if (d.y > 0.012) {
    let t0 = BASE / d.y; let t1 = min(TOP / d.y, t0 + 26000.0);
    let n = ${width >= 8192 ? 116 : width >= 4096 ? 96 : 72}.0;
    let step = (t1 - t0) / n;
    let jitter = hash1(vec3f(uv * vec2f(8192.0, 2048.0), 1.0));
    for (var i = 0.0; i < n && through > 0.015; i += 1.0) {
      let t = t0 + step * (i + jitter);
      let p = d * t;
      let c = cover(p.xz);
      let rho = density(p, c, true);
      if (rho <= 0.0) { continue; }
      var depth = 0.0; var reach = 45.0; var at = 0.0;
      for (var j = 0; j < 6; j++) { at += reach; let q = p + SUN * at; depth += density(q, c, j < 2) * reach; reach *= 1.75; }
      depth *= 0.011;
      // Light that bounces many times inside a cloud gets deeper and loses its direction.
      var sun = 0.0; var a = 1.0; var b = 1.0; var g = 0.72;
      for (var o = 0; o < 4; o++) { sun += a * exp(-depth * b) * mix(scatter(mu, g), scatter(mu, -0.2), 0.35); a *= 0.55; b *= 0.35; g *= 0.55; }
      let h = clamp((p.y - BASE) / (TOP - BASE), 0.0, 1.0);
      let shade = mix(${vec(look.zenith)} * 0.7 + ${vec(look.horizon)} * 0.16, ${vec(look.zenith)} * 0.8 + ${vec(look.horizon)} * 0.62, sqrt(h));
      // A closed sky is never one grey: thin and heavy parts of the deck let different amounts of light through.
      let deck = mix(1.0, 0.42 + 1.25 * smoothstep(0.28, 0.72, valueNoise3(vec3f(p.xz * 0.00062, 3.0)) * 0.6 + big4(p) * 0.4), ${Math.min(1, Math.max(0, (look.cloudCover - 1) * 4)).toFixed(2)});
      let lit = deck * shade + ${vec(look.sunColor)} * sun * 0.062 * (1.0 - 0.45 * exp(-rho * 5.0));
      let veil = 1.0 - exp(-max(t - 6000.0, 0.0) * 0.00003);
      let alpha = 1.0 - exp(-rho * step * 0.0075);
      col += through * alpha * mix(lit, clear(vec3f(d.x, max(d.y, 0.02), d.z)), veil);
      through *= 1.0 - alpha;
    }
    // High, brushed cirrus, catching the last of the light.
    let q = d.xz / (d.y + 0.14);
    let w = vec2f(dot(q, vec2f(0.8, 0.6)), dot(q, vec2f(-0.6, 0.8)));
    let warp = valueNoise3(vec3f(w * 1.3, 4.0));
    var wisps = 0.0; var f = 1.0; var a = 0.5;
    for (var i = 0; i < 5; i++) { wisps += a * valueNoise3(vec3f(w.x * 1.3 * f + warp * 1.6, w.y * 7.0 * f + warp * 3.0, 2.0 + f)); f *= 2.1; a *= 0.55; }
    let ci = smoothstep(0.42, 0.95, wisps) * smoothstep(0.35, 0.75, valueNoise3(vec3f(w * 0.8, 8.0))) * smoothstep(0.04, 0.3, d.y) * 0.5;
    col += through * ci * (${vec(look.horizon)} * 0.7 + ${vec(look.sunColor)} * (0.02 + 0.07 * pow(max(mu, 0.0), 4.0)));
    through *= 1.0 - ci;
  }
  return vec4f(min(col + sky * through, vec3f(60.0)), through);
}`,
  });
  billows.destroy();
  return sky;
};

export const skyPassWgsl =
  frameWgsl + fullscreenWgsl + /* wgsl */ `
@group(0) @binding(1) var skyMap: texture_2d<f32>;
@group(0) @binding(2) var skySampler: sampler;
@group(0) @binding(3) var shadowMap: texture_depth_2d;
@group(0) @binding(4) var shadowSampler: sampler_comparison;
` + skyLookupWgsl + /* wgsl */ `
// Project the existing shadow map onto a matte floor, fading to a seamless backdrop.
@fragment fn studio(v: V) -> @location(0) vec4f {
  let p = vec2f(v.uv.x * 2.0 - 1.0, 1.0 - v.uv.y * 2.0);
  let d = normalize(frame.forward.xyz + frame.right.xyz * p.x + frame.up.xyz * p.y);
  let floor = frame.eye.xyz - d * frame.eye.y / min(-0.001, d.y);
  let q = frame.shadow * vec4f(floor, 1.0);
  let uv = q.xy * vec2f(0.5, -0.5) + 0.5;
  let falloff = 1.0 - smoothstep(0.37, 0.5, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
  let light = textureSampleCompareLevel(shadowMap, shadowSampler, uv, q.z + 0.0004);
  let floorLight = 1.0 - 0.48 * (1.0 - light) * falloff;
  let field = mix(vec3f(0.036, 0.11, 0.155), vec3f(0.28, 0.52, 0.54), v.uv.y);
  return vec4f(field * floorLight * (1.0 - 0.14 * p.x * p.x), 1.0);
}
@fragment fn fs(v: V) -> @location(0) vec4f {
  let p = vec2f(v.uv.x * 2.0 - 1.0, 1.0 - v.uv.y * 2.0);
  let d = normalize(frame.forward.xyz + frame.right.xyz * p.x + frame.up.xyz * p.y);
  var c = skyColor(d, 0.6);
  if (d.y < 0.0) { c = mix(c, frame.horizon.rgb, smoothstep(0.0, -0.05, d.y)); }
  let s = dot(d, frame.sun.xyz);
  if (s > 0.99985) {
    let transmission = textureSampleLevel(skyMap, skySampler, skyUv(d), 1.0).a;
    c += frame.sunColor.rgb * smoothstep(0.99985, 0.99995, s) * 14.0 * transmission;
  }
  return vec4f(c, 1.0);
}`;
