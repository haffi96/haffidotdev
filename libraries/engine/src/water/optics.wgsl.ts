/** Lighting inside a water sheet, in metres. Works with any surface with a tangent frame. */
export const waterOpticsWgsl = /* wgsl */ `
// Follow the view ray to the scattering layer. In deep water the far side
// is invisible, so stop near the surface where most of the light returns.
fn waterPath(eye: vec3f, normal: vec3f, tangent: vec3f, bitangent: vec3f, depth: f32) -> vec3f {
  let ray = refract(-eye, normal, 1.0 / 1.333);
  let distance = depth / max(-dot(ray, normal), 0.65);
  let offset = vec2f(dot(ray, tangent), dot(ray, bitangent)) * min(distance, 0.9);
  return vec3f(offset, distance);
}

// Beer-Lambert attenuation. Long paths lose red first.
fn transmittance(extinction: vec3f, path: f32) -> vec3f {
  return exp(-extinction * max(0.0, path));
}
`;
