/** Direct GGX lobe, including the cosine factor. All colours in scene linear. */
export const materialWgsl = /* wgsl */ `
fn glint(nh: f32, nl: f32, nv: f32, vh: f32, rough: f32) -> f32 {
  let a2 = pow(rough, 4.0);
  let d = nh * nh * (a2 - 1.0) + 1.0;
  let k = a2 * 0.5 + rough * 0.25;
  let fresnel = 0.04 + 0.96 * pow(max(0., 1.0 - vh), 5.0);
  return a2 / (3.141593 * d * d) * fresnel * 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k)) * nl;
}

fn material(p: vec3f, n: vec3f, base: vec3f, rough: f32, sun: f32, ao: f32) -> vec3f {
  let v = normalize(frame.eye.xyz - p);
  let l = frame.sun.xyz;
  let h = normalize(v + l);
  let nl = max(0., dot(n,l));
  let nv = clamp(dot(n,v), 0., 1.);
  let ggx = glint(clamp(dot(n,h),0.,1.), nl, nv, max(0.,dot(v,h)), rough);
  let bounce = vec3f(.072,.18,.19) + vec3f(.11,.074,.04) * abs(n.x);
  let hemi = mix(bounce, frame.ambient.rgb, .5 + .5 * n.y);
  let env = (.035 + .45 * pow(1. - nv, 4.)) * (1. - rough);
  return (base + env) * hemi * ao + (base * .306 * nl + min(ggx,2.)) * frame.sunColor.rgb * sun;
}
`;

export const sunlightWgsl = /* wgsl */ `
@group(0) @binding(9) var landscapeDepth: texture_depth_2d;
@group(0) @binding(10) var landscapeCompare: sampler_comparison;
fn sunlight(p: vec3f) -> f32 {
  let s = frame.landscape * vec4f(p,1.);
  let uv = s.xy * vec2f(.5,-.5) + .5;
  let fade = smoothstep(.91,1.,max(abs(s.x),abs(s.y)));
  let bias = .38 / f32(textureDimensions(landscapeDepth).x);
  let shadow = textureSampleCompareLevel(landscapeDepth, landscapeCompare, uv, s.z + bias);
  return mix(shadow,1.,fade);
}
`;

// Geometry mirrored around the local mean water plane. Transparent texels
// reveal the prefiltered sky, including at the screen edges.
export const mirrorWgsl = /* wgsl */ `
@group(0) @binding(11) var mirror: texture_2d<f32>;
@group(0) @binding(12) var mirrorSampler: sampler;
fn reflected(p: vec3f, n: vec3f, sky: vec3f) -> vec3f {
  let q = frame.viewProj * vec4f(p.x, frame.optics.x, p.z, 1.);
  let uv = q.xy / max(.01,q.w) * vec2f(.5,-.5) + .5
    + vec2f(dot(n,normalize(frame.right.xyz)),-dot(n.xz,normalize(frame.forward.xz + .0001))) * .17;
  let sample = textureSampleLevel(mirror,mirrorSampler,uv,0.);
  let edge = smoothstep(.5,.44,max(abs(uv.x-.5),abs(uv.y-.5)));
  return sky * (1. - sample.a * edge) + sample.rgb * edge;
}
`;
