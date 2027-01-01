import { SPACING } from "./swell.ts";

/** GPU twin of SwellField.sample. The foam line follows the actual crest. */
export const swellWgsl = /* wgsl */ `
fn openSea(x: f32, z: f32) -> Sheet {
  let row = round((frame.ocean.y - z) / ${SPACING}.0);
  let a = x * 0.066 + row * 2.4;
  let d = z - (frame.ocean.y - row * ${SPACING}.0 + 3.4 * sin(a));
  let size = 0.95 + 0.1 * sin(row * 1.7) + 0.09 * cos(a);
  let h = frame.ocean.x * size;
  let fall = max(0.0, 1.0 - d * d / 625.0);
  let top = 0.44 * exp(-d * d / 64.0);
  let ridge = top * fall * fall;
  let dz = -h * d * (ridge / 32.0 + top * 4.0 * fall / 625.0);
  let dx = -0.2244 * cos(a) * dz - ridge * frame.ocean.x * 0.00594 * sin(a);
  let foam = exp(-d*d / 3.6) * (0.62 + 0.38 * smoothstep(0.8, 1.08, size));
  let up = normalize(vec3f(0.0, -dz, -1.0));
  return Sheet(vec3f(x, ridge*h, z), normalize(vec3f(-dx, 1.0, -dz)), up,
    vec2f(x,z - 0.75 * d * ridge), vec4f(0.0,0.0,0.0, 8.0 - ridge * 14.0), vec4f(1.0,1.0,foam,1.0), -2.0);
}
`;
