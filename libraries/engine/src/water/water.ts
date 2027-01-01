/** The sea: one sheet from horizon to horizon, dense near the camera, that folds over itself at the break. */
import { bakeTexture, frameWgsl, skyLookupWgsl, type Gpu } from "../gpu/device.ts";
import { noiseWgsl } from "../gpu/noise.wgsl.ts";
import { breakerWgsl } from "../surface/breaker.wgsl.ts";
import { ROW_METRES } from "../surface/swell.ts";
import { swellWgsl } from "../surface/swell.wgsl.ts";
import { ripplesWgsl } from "./ripples.ts";
import { waterOpticsWgsl } from "./optics.wgsl.ts";
import { COLUMNS, CREST, TIP, TROUGH } from "../surface/profile.ts";

/** Foam: lace threshold, bubbles, caustic ridges, broad patches. Tiles seamlessly. */
export const bakeFoam = (gpu: Gpu, size = 1024) =>
  bakeTexture(gpu, {
    label: "foam", width: size, height: size, format: "rgba8unorm",
    code: noiseWgsl + /* wgsl */ `
fn bake(uv: vec2f) -> vec4f {
  let warp = vec2f(tileFbm(uv * 5.0, 5.0, 4), tileFbm(uv * 5.0 + 2.3, 5.0, 4));
  let p = uv + warp * 0.055;
  let a = cells(p * 9.0, 9.0); let b = cells(p * 21.0 + warp, 21.0); let c = cells(p * 47.0, 47.0);
  // Foam gathers along the borders between bubbles of clear water.
  let lace = 1.0 - (smoothstep(0.0, 0.42, a.y - a.x) * 0.5 + smoothstep(0.0, 0.4, b.y - b.x) * 0.32 + smoothstep(0.0, 0.4, c.y - c.x) * 0.18);
  let patches = 0.5 + tileFbm(uv * 4.0 + 5.1, 4.0, 5) * 0.9;
  // Reuse the warped cell boundaries for focused light below the surface.
  let ridges = (1.0 - smoothstep(0.0, 0.32, a.y - a.x)) * 0.66 + (1.0 - smoothstep(0.0, 0.22, b.y - b.x)) * 0.34;
  let grain = 0.5 + tileFbm(uv * 64.0, 64.0, 3) * 0.8;
  return vec4f(clamp(lace * 0.72 + patches * 0.34, 0.0, 1.0), grain, ridges, patches);
}`,
  });

/** Whitewater piles up in domes upon domes, like cauliflower, that boil and tumble forward as they roll.
 * Measured along the crest and over the sheet as it lies now: where the water came from stretches too far to use. */
const lumpsWgsl = /* wgsl */ `
fn rollerAt(x: f32, u: f32, t: f32) -> vec2f {
  // Columns lie evenly over the face and lip, and spread out geometrically over the flat water either side.
  let out = max(max(${TROUGH}.0 - u, u - ${CREST}.0), 0.0);
  return vec2f(x, (clamp(u, ${TROUGH}.0, ${CREST}.0) + sign(u - 50.0) * (pow(1.42, out) - 1.0) / 0.42) * 0.3 + t * 1.6);
}
fn lumps(q: vec2f) -> f32 {
  let warp = textureSampleLevel(foamMap, linearRepeat, q * 0.019, 4.0).xw - 0.5;
  let big = textureSampleLevel(foamMap, linearRepeat, q * 0.039 + warp * 0.22, 4.5);
  let small = textureSampleLevel(foamMap, linearRepeat, q * 0.097 - warp * 0.25, 4.0);
  return (1.05 - big.x) * 1.35 + big.w * 0.5 + (0.9 - small.x) * 0.5 - 0.84;
}
`;

/** Shapes the sheet once a frame, so that drawing it never has to work it out again. */
export const sheetWgsl = frameWgsl + breakerWgsl(0, 1) + swellWgsl + /* wgsl */ `
struct Point { position: vec4f, normal: vec4f, across: vec4f, light: vec4f }
@group(0) @binding(2) var<storage, read_write> points: array<Point>;
@group(0) @binding(3) var waves: texture_2d_array<f32>;
@group(0) @binding(4) var foamMap: texture_2d<f32>;
@group(0) @binding(5) var linearRepeat: sampler;
override NX: u32 = 360u;
override NU: u32 = 200u;
` + lumpsWgsl + /* wgsl */ `
@compute @workgroup_size(64) fn shape(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= NX * NU) { return; }
  let grid = vec2f(f32(id.x % NX), f32(id.x / NX));
  let s = (grid.x / f32(NX - 1u)) * 2.0 - 1.0;
  let x = frame.sun.w + 50.0 * sinh(s * 7.0) / 7.0;
  // More rows on the face and lip than on flat water.
  let u = grid.y / f32(NU - 1u) * ${COLUMNS - 1}.0;
  // Keep the same rows on either side of the board while the face forms.
  // Open water is in world coordinates. The curl travels in its own frame.
  let weight = frame.ocean.z;
  var sheet: Sheet;
  if (weight > 0.0) {
    sheet = sheetAt(x, u);
    sheet.material.y += frame.ocean.w;
  }
  if (weight < 1.0) {
    let du = frame.entry.z - u;
    let span = select(${COLUMNS - 1}.0 - frame.entry.z, frame.entry.z, du > 0.0);
    let far = max(0.0, abs(du) - 18.0) / max(1.0, span - 18.0);
    let dz = ${ROW_METRES} * du + sign(du) * sinh(9.0 * far);
    var swell = openSea(x + frame.entry.x, frame.entry.y + dz);
    swell.position = vec3f(x, swell.position.y, frame.entry.w + dz);
    if (weight == 0.0) {
      sheet = swell;
    } else {
      sheet.position = mix(swell.position, sheet.position, weight);
      sheet.normal = normalize(mix(swell.normal, sheet.normal, weight));
      sheet.up = normalize(mix(swell.up, sheet.up, weight));
      sheet.material = mix(swell.material, sheet.material, weight);
      sheet.shape.w = mix(swell.shape.w, sheet.shape.w, weight);
      sheet.light = mix(swell.light, sheet.light, weight);
      sheet.phase = mix(swell.phase, sheet.phase, weight);
    }
  }
  let foam = sheet.light.z;
  let near = 1.0 - smoothstep(120.0, 420.0, distance(sheet.position, frame.eye.xyz));
  var p = sheet.position;
  // Wind waves. The board rides the smooth sheet, so they fade out around it.
  let clear = smoothstep(2.6, 9.0, distance(p, frame.board.xyz));
  p += sheet.normal * textureSampleLevel(waves, linearRepeat, sheet.material / 41.0, 0, 1.0).z * 1.15 * clear * near * mix(0.4, 1.0, clamp(sheet.light.w, 0.0, 1.0));
  // Whitewater is lumpy. Only drawn: physics feels the smooth sheet.
  let broken = smoothstep(1.5, 2.7, sheet.phase) * smoothstep(0.35, 0.9, foam);
  let landing = smoothstep(0.9, 1.3, sheet.phase) * smoothstep(0.4, 0.95, foam) * (1.0 - smoothstep(${TROUGH + 2}.0, ${TROUGH + 8}.0, u));
  let rough = max(broken, landing * 0.8);
  if (rough > 0.0) { p += normalize(sheet.normal + vec3f(0.0, 0.7, 0.0)) * lumps(rollerAt(x, u, frame.wave.w)) * 1.9 * rough * near; }
  // The thin edge of the lip frays.
  let edge = exp(-pow((u - ${TIP}.0) / 2.6, 2.0)) * smoothstep(0.05, 0.5, sheet.phase) * (1.0 - smoothstep(1.0, 1.6, sheet.phase));
  // Drips and tears of several sizes, none smaller than the mesh can follow.
  let t0 = frame.wave.w;
  let tear = sin(x * 2.3 + 1.0 + sin(x * 0.7) * 1.7 + t0 * 1.9) * 0.1 + sin(x * 4.1 + 4.0 - t0 * 3.1 + sin(x * 1.3) * 1.2) * 0.085 + sin(x * 6.7 + t0 * 4.3 + sin(x * 2.1)) * 0.06;
  p += vec3f(0.0, -max(tear, -0.04) * 1.15, 0.1 + tear * 0.7) * edge;
  points[id.x] = Point(vec4f(p, sheet.phase), vec4f(sheet.normal, u), vec4f(sheet.up.yz, sheet.material), vec4f(sheet.shape.w, sheet.light.xyz));
}`;
/** Floats per point of the sheet. */
export const POINT = 16;

export const waterWgsl = frameWgsl + waterOpticsWgsl + /* wgsl */ `
@group(0) @binding(1) var skyMap: texture_2d<f32>;
@group(0) @binding(2) var linearRepeat: sampler;
@group(0) @binding(3) var waves: texture_2d_array<f32>;
@group(0) @binding(4) var foamMap: texture_2d<f32>;
@group(0) @binding(6) var shadowMap: texture_depth_2d;
@group(0) @binding(7) var shadowSampler: sampler_comparison;
@group(0) @binding(8) var skySampler: sampler;
@group(0) @binding(9) var ripples: texture_2d<f32>;
@group(0) @binding(10) var rippleSampler: sampler;
@group(0) @binding(11) var<uniform> rippleAt: vec4f;
@group(0) @binding(12) var coast: texture_2d<f32>;
override LAND_R: f32 = 0.0; override LAND_G: f32 = 0.0; override LAND_B: f32 = 0.0;
// Silt and cloud take the colour out of the water. An overcast sun barely glitters.
override MURK: f32 = 0.0; override GLINT: f32 = 1.0;
` + skyLookupWgsl + ripplesWgsl + lumpsWgsl + /* wgsl */ `
struct Out {
  @builtin(position) clip: vec4f,
  @location(0) position: vec4f,   // xyz, phase
  @location(1) normal: vec4f,     // xyz, column
  @location(2) across: vec4f,     // y and z of the way up the face, where this water lay when the sea was flat
  @location(3) light: vec4f,      // thickness, sky visibility, sun visibility, foam
}

@vertex fn vs(@location(0) position: vec4f, @location(1) normal: vec4f, @location(2) across: vec4f, @location(3) light: vec4f) -> Out {
  return Out(frame.viewProj * vec4f(position.xyz, 1.0), position, normal, across, light);
}

fn shadowAt(p: vec3f, n: vec3f) -> f32 {
  // As the light skims the water a shadow can project metres beyond the
  // caster. Scattering fills it in, with a wider penumbra down the ray.
  let reach = max(dot(frame.board.xyz - p, frame.sun.xyz), 0.0);
  let facing = smoothstep(-0.035, 0.38, dot(n, frame.sun.xyz));
  let strength = (1.0 - smoothstep(0.45, 2.65, reach)) * mix(0.27, 0.9, facing);
  if (strength < 0.01) { return 1.0; }
  let q = frame.shadow * vec4f(p, 1.0);
  let uv = q.xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || q.z < 0.0 || q.z > 1.0) { return 1.0; }
  let radius = (1.3 + 2.8 * reach) / f32(textureDimensions(shadowMap).x);
  var shadow = 0.0;
  for (var i = 0; i < 4; i++) {
    let corner = vec2f(f32(i & 1), f32(i >> 1)) - 0.5;
    let offset = mat2x2f(0.9, 0.44, -0.44, 0.9) * corner * radius;
    shadow += 1.0 - textureSampleCompareLevel(shadowMap, shadowSampler, uv + offset, q.z + 0.002);
  }
  return 1.0 - shadow * 0.25 * strength;
}

const TURN = mat2x2f(0.857, 0.515, -0.515, 0.857);

@fragment fn fs(v: Out) -> @location(0) vec4f {
  let time = frame.wave.w;
  let toEye = frame.eye.xyz - v.position.xyz;
  let dist = length(toEye);
  let V = toEye / dist;
  let N0 = normalize(v.normal.xyz);
  let phase = v.position.w;
  let m = v.across.zw;
  let up = normalize(vec3f(0.0, v.across.xy));
  let steep = 1.0 - clamp(N0.y, 0.0, 1.0);
  let L = frame.sun.xyz;

  // Wind waves of three sizes. The largest reuses the first tile, turned, so that no repeat shows in the distance.
  let w0 = textureSample(waves, linearRepeat, m / 41.0, 0);
  let w1 = textureSample(waves, linearRepeat, (TURN * m) / 6.1, 1);
  let w2 = textureSample(waves, linearRepeat, (TURN * m) / 173.0 + 0.31, 0);
  // Gusts darken some patches and leave others smooth.
  let gust = textureSample(foamMap, linearRepeat, m * 0.0113 + vec2f(time * 0.004, 0.0)).w;
  let wind = mix(0.55, 1.35, smoothstep(0.3, 0.75, gust)) * (1.0 - 0.5 * smoothstep(-1.8, 0.1, phase) * steep);
  let fine = w1.xy * TURN;
  // What the board left behind travels with the water it stirred.
  let wake = ripple(m);
  // Water drawn up the face stretches every ripple on it into long strands.
  let strand = textureSample(foamMap, linearRepeat, m * vec2f(0.55, 0.05) + 0.13);
  let drawn = smoothstep(0.25, 0.8, steep) * smoothstep(-3.0, -0.6, phase);
  let slope = (w0.xy + fine * 0.9 + (w2.xy * TURN) * 0.7) * wind * (1.0 - 0.35 * drawn) + vec2f((strand.w - 0.5) * 0.34 * drawn, 0.0) + wake.yz * 1.3;
  let T = normalize(cross(up, N0));
  let B = -up;
  let N = normalize(N0 - T * slope.x - B * slope.y);
  // Waves too small to draw at this distance still tilt the light. Their steepness becomes roughness.
  let print = dist * frame.up.w;
  let lost = (0.0144 * smoothstep(0.05, 9.0, print) + 0.0137 * smoothstep(0.004, 0.6, print)) * wind * wind;

  let thickness = max(v.light.x, 0.0);
  let skyVis = clamp(v.light.y, 0.0, 1.0);
  let sunVis = clamp(v.light.z, 0.0, 1.0) * shadowAt(v.position.xyz, N0);

  // Foam: a threshold on the lace pattern, so that it breaks up instead of fading.
  var f0 = textureSample(foamMap, linearRepeat, m * vec2f(0.105, 0.07));
  // Foam on the face is pulled up with the sheet. At the impact line the
  // undertow folds the fine froth back through those larger, moving islands.
  let froth = smoothstep(0.35, 0.98, v.light.w) * smoothstep(0.84, 1.4, phase);
  let eddy = vec2f(f0.w - 0.5, w0.z * 2.0 + f0.x - 0.5);
  let strands = m * vec2f(0.29, 0.148) + 0.37;
  var f1 = textureSample(foamMap, linearRepeat, strands + eddy * (0.022 + 0.095 * froth));
  // Each dome of whitewater has a lit side, and shadow where it meets the next.
  var foamNormal = N0;
  var crevice = 1.0;
  let rolling = smoothstep(0.35, 0.8, v.light.w) * smoothstep(0.84, 1.15, phase) * (1.0 - smoothstep(60.0, 190.0, dist));
  let q = rollerAt(v.position.x, v.normal.w, time);
  let gx = dpdx(q); let gy = dpdy(q);
  if (rolling > 0.01) {
    let here = lumps(q);
    // Froth of two sizes over the domes, fine enough to read as bubbles up close.
    let coarse = textureSampleGrad(foamMap, linearRepeat, q * 0.23, gx * 0.23, gy * 0.23);
    let bubbly = textureSampleGrad(foamMap, linearRepeat, q.yx * 0.83 + 0.2, gx.yx * 0.83, gy.yx * 0.83);
    f1 = mix(f1, vec4f(mix(coarse.x, bubbly.x, 0.5), mix(coarse.y, bubbly.y, 0.6), coarse.z, coarse.w), rolling);
    f0 = mix(f0, textureSampleGrad(foamMap, linearRepeat, q * 0.11 + 0.4, gx * 0.11, gy * 0.11), rolling);
    let side = normalize(vec3f(1.0, 0.0, 0.0) - N0 * N0.x);
    let e = 0.2;
    foamNormal = normalize(N0 - (side * (lumps(q + vec2f(e, 0.0)) - here) + up * (lumps(q + vec2f(0.0, e)) - here)) * (1.7 / e * rolling));
    crevice = mix(1.0, smoothstep(-0.5, 0.45, here), rolling * 0.8);
  }
  let lace = f0.x * 0.62 + f1.x * 0.38;
  let drift = smoothstep(0.54, 0.9, f0.w) * 0.42 * (1.0 - steep);
  // Bubbles stretch into thin filaments near the lip as water climbs the face.
  let margin = smoothstep(-1.6, 0.45, phase) * steep;
  let streak = smoothstep(0.37, 0.83, f0.x * 0.4 + strand.x * 0.32 + f1.w * 0.28) * margin * (0.5 + 0.24 * f1.z);
  // Crests that pinch together spill.
  let spill = smoothstep(0.2, 0.56, w0.w * wind) * 0.8 * smoothstep(0.25, 0.64, f0.w) * (1.0 - 0.75 * drawn);
  // Whitewater thins to lace as it ages.
  // The falling edge of the lip is a curtain of strands with clear water between them, not a white band.
  let column = (v.normal.w - ${TIP}.0) / 7.0;
  let curtain = exp(-column * column) * smoothstep(0.02, 0.3, phase) * (1.0 - smoothstep(1.0, 1.9, phase));
  let torn = smoothstep(0.3, 0.72, strand.x * 0.5 + f1.w * 0.3 + f0.w * 0.25);
  // Capillary veins in the turning lip. The texture is carried by the same material
  // coordinates as the wake, so its leading edge follows the falling sheet.
  let fold = exp(-abs(column) * 0.43) * smoothstep(-0.46, 0.32, phase) * (1.0 - smoothstep(1.0, 1.65, phase));
  let veins = smoothstep(0.32, 0.85, strand.x * 0.42 + strand.w * 0.38 + f1.z * 0.2);
  let aged = v.light.w * mix(1.0, 0.16 + 0.95 * torn, curtain) * (1.0 - 0.62 * smoothstep(3.6, 11.0, phase) * smoothstep(0.35, 0.75, 1.0 - f0.w * 0.6));
  let amount = clamp(max(max(aged, wake.w * 0.96 + rolling * 0.75), max(max(drift, spill), max(streak, fold * veins * 1.12))), 0.0, 1.0);
  // Keep pockets of clear water in thin foam. Fine grain tears through
  // mostly solid patches before the coarse islands themselves disperse.
  let churn = lace + 0.06 + (f1.y - 0.5) * 0.64;
  let pockets = smoothstep(0.24, 0.7, f1.y * 0.6 + f1.x * 0.4);
  let cover = smoothstep(0.95 - amount, 1.35 - amount * 0.86, churn) * smoothstep(0.02, 0.12, amount)
    * mix(pockets, 1.0, smoothstep(0.48, 0.96, amount));
  let aerated = smoothstep(0.15, 0.95, amount) * (0.45 + 0.55 * f0.w);
  // Air remains just below the leading edge, spilling out of the whitewater
  // and dispersing into thin turquoise swirls before the foam reaches it.
  let plume = smoothstep(0.91, 1.26, phase) * (1.0 - smoothstep(2.0, 4.4, phase));
  let front = (v.normal.w - ${TROUGH}.0) * 0.102 + (f0.w - 0.5) * 0.44;
  let entrained = plume * max(0.0, 1.0 - front * front) * (0.28 + 0.72 * f1.w);

  // Light through the water. Thin folds concentrate light into turquoise bands as they roll over.
  let sigma = vec3f(1.65, 0.39, 0.36);
  let path = waterPath(V, N, T, B, thickness);
  // The pattern is submerged: it slides behind the foam as the eye moves.
  let focus = textureSample(foamMap, linearRepeat, (m + path.xy + 0.18 * w0.xy) * vec2f(0.086, 0.033) + vec2f(time * 0.012, 0.37));
  let caustic = focus.z * (0.22 + 0.96 * focus.w) * (1.0 - 0.75 * MURK);
  let ribs = 0.7 + 0.6 * f0.w - w0.z * 1.8 + 0.3 * slope.y;
  let transmit = transmittance(sigma, path.z * max(ribs, 0.3) + 0.12);
  let towards = clamp(dot(-V, normalize(L + N * 0.35)), 0.0, 1.0);
  let lean = 0.38 + 0.62 * smoothstep(-0.5, 0.8, dot(-N, normalize(vec3f(L.x, 0.0, L.z))));
  let glow = frame.sunColor.rgb * transmit * vec3f(0.09, 0.31, 0.52) * (0.06 + 0.09 * exp(-thickness * 0.8) + 0.31 * pow(towards, 3.5)) * lean;
  let tall = smoothstep(0.2, 5.0, v.position.y);
  let ambient = mix(vec3f(0.018, 0.09, 0.11), frame.ambient.rgb, 0.1 + 0.9 * skyVis);
  var body = ambient * mix(vec3f(0.011, 0.085, 0.112), vec3f(0.014, 0.135, 0.142), tall * 0.75);
  // Sunlit water in front of the wave shines back into the foot of the face, which would otherwise go black.
  body += frame.sunColor.rgb * vec3f(0.0006, 0.0068, 0.0078) * drawn * (1.0 - 0.7 * tall) * (0.5 + 0.5 * skyVis) * (0.7 + 0.6 * strand.w);
  body += frame.sunColor.rgb * vec3f(0.00055, 0.0046, 0.0084) * (0.35 + 0.65 * sunVis) * (1.0 + 1.4 * tall);
  // Raised water passes more light than the hollows between.
  body *= clamp(1.0 + w0.z * 2.6 - w0.w * 0.12, 0.55, 1.6);
  // Diffuse light spills down the inside of the curl. Draw its moving
  // filaments even in shadow where the sun cannot reach the surface directly.
  let scatter = frame.sunColor.rgb * vec3f(0.0006, 0.015, 0.036);
  let innerLight = (1.0 - skyVis) * (0.15 + 0.85 * tall) * (0.6 + 0.4 * towards);
  body += glow * (0.87 + 0.62 * caustic) + scatter * innerLight * (0.33 + 1.08 * caustic);
  body += scatter * margin * (0.24 + caustic) * (0.3 + 0.7 * tall);
  // Forward scattering in aerated water under the rotating lip. Thicker sections
  // retain their dark core. Submerged caustics still move behind the bright surface.
  let rim = fold * (0.19 + 0.81 * towards) * (1.0 - 0.62 * MURK);
  body += frame.sunColor.rgb * vec3f(0.018, 0.195, 0.285) * rim
    * (0.23 + 0.52 * transmit + 0.25 * caustic) * (0.5 + 0.85 * veins);
  let bubbles = (ambient * 0.42 + frame.sunColor.rgb * (0.014 + 0.05 * sunVis)) * vec3f(0.3, 0.88, 0.84);
  body = mix(body, bubbles, aerated * 0.5 + entrained * 0.38);

  body = mix(body, dot(body, vec3f(0.3, 0.5, 0.2)) * vec3f(0.72, 1.06, 1.02), MURK);

  // Reflection. Inside the barrel, most of what it mirrors is more water.
  let facing = dot(N, V);
  let nv = min(0.5 * (facing + sqrt(facing * facing + 0.02)), 1.0);
  // Rough water never mirrors as hard at a grazing angle as still water would.
  let fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0) / (1.0 + 26.0 * (lost + 0.004) * (1.0 - nv));
  // The hidden tilts turn on average towards the eye, which lifts what a flat sea mirrors off the horizon.
  var R = reflect(-V, normalize(N + V * sqrt(lost) * 0.7 * (1.0 - nv)));
  let below = smoothstep(0.08, -0.25, R.y);
  R.y = abs(R.y) + 0.012;
  R = normalize(R);
  // Neighbouring pixels can mirror parts of the sky far apart. Blur to match, or the clouds turn to speckle.
  let spreadR = max(length(dpdx(R)), length(dpdy(R))) * f32(textureDimensions(skyMap).x) / (2.0 * PI);
  let blur = log2(1.0 + sqrt(lost + 0.0006) * f32(textureDimensions(skyMap).x) * 0.22);
  var mirrored = skyColor(R, max(blur, log2(spreadR + 1.0) + 0.3));
  // The shore stands dark along the landward horizon.
  let land = vec3f(LAND_R, LAND_G, LAND_B);
  let ridge = 0.09 + 0.05 * sin(R.x * 9.0 + frame.eye.x * 0.0009) + 0.03 * sin(R.x * 23.0 + 1.7);
  let shore = smoothstep(ridge + 0.05, ridge - 0.02, R.y) * smoothstep(0.04, 0.3, R.z) * step(0.0001, land.g);
  mirrored = mix(mirrored, land * (frame.ambient.rgb + frame.sunColor.rgb * 0.08) + frame.horizon.rgb * 0.34, shore * 0.8);
  // Project the reflected ray into the view below mean sea level. The headlands are far
  // enough away to ignore parallax from individual ripples. Fade to the horizon estimate
  // at the border and on low, where no mirrored landscape is drawn.
  if (textureDimensions(coast).x > 1u && R.z > 0.0 && R.y < 0.75 && skyVis > 0.05) {
    let clip = frame.viewProj * vec4f(R.x, -R.y, R.z, 0.0);
    let uv = clip.xy / max(0.01, clip.w) * vec2f(0.5, -0.5) + 0.5;
    let border = max(abs(uv.x - 0.5), abs(uv.y - 0.5));
    let coverage = (1.0 - smoothstep(0.38, 0.5, border)) * smoothstep(0.0, 0.16, R.z)
      * (1.0 - smoothstep(0.5, 0.75, R.y)) * smoothstep(0.05, 0.45, skyVis);
    let width = min(0.018, 0.002 + spreadR * 0.00004);
    var seen = textureSampleLevel(coast, rippleSampler, uv, 0.0);
    if (textureDimensions(coast).x > 512u) {
      let o = vec2f(width, width * 0.56);
      seen = (seen + textureSampleLevel(coast, rippleSampler, uv + o, 0.0)
        + textureSampleLevel(coast, rippleSampler, uv - o, 0.0)) / 3.0;
    }
    mirrored = mix(mirrored, seen.rgb + mirrored * (1.0 - seen.a), coverage);
  }
  // Even when the roof hides the sky above, ripples mirror the bright mouth of the tube.
  let opening = smoothstep(0.84, 0.995, R.x) * smoothstep(0.35, 1.0, phase) * (1.0 - below);
  let inner = mix(ambient * vec3f(0.05, 0.22, 0.24) + glow * 0.42, mirrored, opening * 0.72);
  let reflection = mix(inner, mirrored, clamp(skyVis * 1.25 - 0.1, 0.0, 1.0) * (1.0 - below * 0.6));
  var color = mix(body, reflection, fresnel);

  // The sun's path: every ripple that happens to tilt the right way flashes.
  let H = normalize(V + L);
  let nh = max(dot(N, H), 0.0);
  let a2 = 0.0017 + lost * 1.7;
  let d = nh * nh * (a2 - 1.0) + 1.0;
  let vh = 1.0 - max(dot(V, H), 0.0);
  let vis = 0.25 / max(mix(max(dot(N, L), 0.0) * nv, 1.0, 0.12), 0.05);
  let spec = a2 / (PI * d * d) * (0.02 + 0.98 * pow(vh, 5.0)) * vis;
  color += frame.sunColor.rgb * min(spec * 0.29, 3.0) * GLINT * sunVis * clamp(dot(N0, L) * 6.0 + 0.6, 0.0, 1.0);

  // Foam is lit like snow, and lets sunlight through from behind.
  let bump = normalize(foamNormal - T * (fine.x * 1.2 + (f1.y - 0.5) * 0.8) - B * (fine.y * 1.2 + (f1.x - 0.5) * 0.6));
  let wrap = clamp(dot(bump, L) * 0.62 + 0.38, 0.0, 1.0);
  // Light that arrives through the wave has lost its red.
  let foamLight = frame.sunColor.rgb * wrap * sunVis * 0.24
    + (frame.ambient.rgb * 0.46 + scatter * tall) * (1.0 - skyVis)
    + frame.sunColor.rgb * mix(vec3f(0.34, 0.96, 1.38), vec3f(1.0), sunVis * 0.8) * (0.052 * exp(-thickness * 0.8) + 0.012)
    + ambient * (0.42 + 0.36 * skyVis) * (0.6 + 0.4 * bump.y);
  let white = foamLight * mix(vec3f(0.7, 0.88, 0.9), vec3f(0.96, 0.97, 0.96), cover) * (0.82 + 0.3 * f1.y) * mix(vec3f(0.5, 0.66, 0.72), vec3f(1.0), crevice);
  // Old bubbles leave gaps and shadows, so that wide foam never reads as a flat sheet.
  let cells = smoothstep(0.26, 0.86, f1.x * 0.42 + f0.x * 0.35 + f1.y * 0.23);
  let edge = f1.z * (1.0 - cells) * amount;
  let crestLight = frame.sunColor.rgb * (0.028 + 0.11 * towards) * (0.35 + 0.65 * sunVis);
  let laceLight = edge * crestLight * (0.26 + margin + froth);
  color = mix(color, white * mix(0.62, 1.12, cells), cover * mix(0.7, 0.97, smoothstep(0.1, 0.4, cells))) + laceLight;

  let haze = 1.0 - exp(-max(dist - 40.0, 0.0) * frame.horizon.w);
  let hazeColor = mix(frame.horizon.rgb, skyColor(normalize(vec3f(-V.x, 0.02, -V.z)), 4.0), 0.85);
  color = mix(color, hazeColor, haze);
  return vec4f(min(color, vec3f(60.0)), 1.0);
}`;

export type WaterGrid = { points: GPUBuffer; indices: GPUBuffer; count: number; nx: number; nu: number };

export const waterGrid = (device: GPUDevice, nx: number, nu: number): WaterGrid => {
  const index = new Uint32Array((nx - 1) * (nu - 1) * 6);
  let k = 0;
  // Bands narrow enough for the graphics chip to remember the row before, so that each point is placed about once.
  const BAND = 12;
  for (let from = 0; from < nx - 1; from += BAND)
    for (let j = 0; j < nu - 1; j++)
      for (let i = from; i < Math.min(from + BAND, nx - 1); i++) {
        const a = j * nx + i;
        index.set([a, a + 1, a + nx, a + 1, a + nx + 1, a + nx], k);
        k += 6;
      }
  const indices = device.createBuffer({ size: index.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(indices, 0, index);
  const points = device.createBuffer({ label: "sheet", size: nx * nu * POINT * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX });
  return { points, indices, count: k, nx, nu };
};
