import type { Vec3 } from "../math.ts";

/** A short history of pressure impulses, already advected by the surface.
 * Positions remain in world space. W is the expanding radius in metres. */
export class TrailField {
  data = new Float32Array(24 * 4);
  set(index: number, position: Vec3, radius: number) {
    this.data.set(position, index * 4);
    this.data[index * 4 + 3] = radius;
  }
}

export const trailWgsl = /* wgsl */ `
fn disturbance(p: vec3f) -> vec2f {
  if (distance(p,frame.board.xyz) > 19.) { return vec2f(); }
  var pressure = 0.;
  var foam = 0.;
  let stride = select(3, select(2,1,frame.optics.y > .95),frame.optics.y > .75);
  for (var i=0; i<24; i+=stride) {
    let a = frame.trail[i];
    if (a.w <= 0.) { break; }
    let d = distance(a.xyz,p);
    let energy = 1. - f32(i)/24.;
    let edge = (d - a.w) / (.18 + a.w*.17);
    let ridge = max(0., 1. - edge*edge);
    pressure = max(pressure, ridge*energy);
    foam = max(foam, energy*smoothstep(a.w+.18,.0,d));
  }
  return vec2f(pressure,foam);
}
`;
