import { waterOpticsWgsl } from "@haffi/engine/water/optics.wgsl";
import { trailWgsl } from "@haffi/engine/water/trail";
import { sunlightWgsl, mirrorWgsl, materialWgsl } from "@haffi/engine/gpu/light.wgsl";
import { particlesWgsl } from "@haffi/engine/gpu/particles.wgsl";
import { frameWgsl, skyLookupWgsl } from "@haffi/engine/gpu/device";

/** Evaluate exactly the same moving wave train in the vertex pass and parity probe. */
export const trainWgsl = /* wgsl */ `
fn waveTrain(position: vec4f, t: f32) -> vec3f {
  let p = position.xyz;
  let a = p.z * 1.7 + p.x * 1.3 - 5.2 * t;
  let b = p.z * 2.5 - p.x * 1.8 - 6.3 * t;
  let amp = 0.028 + 0.1 * position.w;
  let wave = sin(a) + 0.58 * sin(b);
  return vec3f(wave, amp * (cos(a) * vec2f(1.3, 1.7) + 0.58 * cos(b) * vec2f(-1.8, 2.5)));
}
fn riverHeight(position: vec4f, wave: f32) -> f32 {
  return position.y + (0.028 + 0.1 * position.w) * wave;
}
`;

export const riverWgsl = frameWgsl + trainWgsl + waterOpticsWgsl + trailWgsl + sunlightWgsl + mirrorWgsl + materialWgsl + /* wgsl */ `
@group(0) @binding(1) var skyMap: texture_2d<f32>;
@group(0) @binding(2) var skySampler: sampler;
@group(0) @binding(3) var noise: texture_2d<f32>;
@group(0) @binding(4) var repeat: sampler;
@group(0) @binding(5) var shadowMap: texture_depth_2d;
@group(0) @binding(6) var shadowSampler: sampler_comparison;
@group(0) @binding(8) var bed: texture_2d<f32>;
struct Boat { direction: vec2f, stroke: vec2f, gate: f32, contact: f32, landing: f32, reverse: f32 }
@group(0) @binding(7) var<uniform> boat: Boat;
` + skyLookupWgsl + /* wgsl */ `

fn haze(c: vec3f, p: vec3f) -> vec3f {
  let dist = distance(p, frame.eye.xyz);
  let glow = max(0.0, dot(normalize(p - frame.eye.xyz), frame.sun.xyz));
  let mist = vec3f(0.25, 0.43, 0.59) + vec3f(0.6, 0.38, 0.16) * pow(glow, 8.0);
  return mix(c, mist, 1.0 - exp(-0.0042 * max(0.0, dist - 5.0)));
}

struct Land {
  @builtin(position) clip: vec4f,
  @location(0) p: vec3f,
  @location(1) color: vec3f,
  @location(2) @interpolate(flat) kind: f32,
}

@vertex fn occluder(@location(0) pos: vec4f) -> @builtin(position) vec4f {
  return frame.landscape * vec4f(pos.xyz,1.);
}
@vertex fn mirrored(@location(0) pos: vec4f, @location(1) color: vec3f) -> Land {
  let p = vec3f(pos.x, 2. * frame.optics.x - pos.y, pos.z);
  return Land(frame.viewProj * vec4f(p,1.), pos.xyz, color, pos.w);
}
@vertex fn terrain(@location(0) pos: vec4f, @location(1) color: vec3f) -> Land {
  var p = pos.xyz;
  var tint = color;
  // Parallax is slower for the peaks than the nearby gorge.
  if (pos.w == 2.0) { p += frame.eye.xyz - 0.11 * vec3f(frame.board.x, 0.0, frame.board.z); }
  if (pos.w == 3.) {
    let fall = sqrt(color.y+.01);
    let phase = fall*5.-frame.wave.w*9.+color.z;
    p.x += .16*sin(phase+color.x) * fall*.28;
    p.z += .086*cos(phase*1.6+color.x*1.3);
  }
  if (pos.w >= 4.0) {
    let index = pos.w - 4.0;
    if (index < boat.gate) { tint *= 0.36; }
    if (index == boat.gate) { tint *= 1.45; }
  }
  return Land(frame.viewProj * vec4f(p, 1.0), p, tint, pos.w);
}

@fragment fn rock(v: Land) -> @location(0) vec4f {
  let p = v.p;
  let delta = frame.eye.xyz - p;
  var n = normalize(cross(dpdy(p), dpdx(p)));
  if (dot(n, delta) < 0.0) { n = -n; }
  let light = max(dot(n, frame.sun.xyz), 0.0);
  let mip = max(0.0, log2(158.0 * frame.up.w * length(delta)));
  if (v.kind >= 4.0) {
    return vec4f(haze(v.color * (0.84 + 0.42 * light), p), 1.0);
  }
  if (v.kind == 3.0) {
    // Accelerating threads of a side cascade. Colour carries width, drop and height.
    let uv = vec2f(v.color.x * .61 + v.color.z*.34, sqrt(0.1 + v.color.y) * .55 - frame.wave.w * 1.16);
    let sheet = textureSampleLevel(noise, repeat, uv, mip);
    let edge = abs(v.color.x) + .21*sin(v.color.y*2.+sheet.x*6.);
    if (edge > 0.40 + .71 * sheet.w || sheet.w + .38*sheet.x < .25 + .026*v.color.y) { discard; }
    let c = mix(vec3f(.034,.14,.16), vec3f(1.13,1.49,1.68), .18+sheet.x*.71+sheet.w*.4-.15*edge);
    return vec4f(haze(c*(.43+.52*sunlight(p+.12*n)), p), 1.0);
  }
  if (v.kind == 2.0) {
    let scale = p - frame.eye.xyz + 0.11 * vec3f(frame.board.x, 0.0, frame.board.z);
    let wind = textureSampleLevel(noise, repeat, scale.xy * vec2f(0.013, 0.021) + 0.003 * scale.z, 2.0);
    let snow = smoothstep(33., 53., scale.y + n.y * 6.0 + wind.w * 21.0 + wind.z * 7.0);
    let stone = v.color * (0.07 + 0.53 * wind.w + 0.53 * wind.x);
    let c = mix(stone, vec3f(0.79, 0.88, 0.97), snow) * (vec3f(0.29, 0.44, 0.66) + (.32*light+.54*wind.w) * vec3f(2.23, 1.6, 0.9));
    let cloud = smoothstep(33.,13.,scale.y + wind.w*12.);
    return vec4f(mix(c, vec3f(.32,.49,.64)*(.89+.26*wind.w), .48+cloud*.34),1.);
  }
  let moss = textureSampleLevel(noise, repeat, vec2f(p.x + p.z * 0.76, p.y + p.z * 0.37) * vec2f(0.16, 0.43), mip);
  let vis = sunlight(p + n * .08);
  var c = v.color;
  if (v.kind == 1.0) {
    // Pine crowns catch the back light around their fringes.
    c *= (vec3f(0.23, 0.52, 0.57) + vec3f(1.55, 1.36, 0.64) * light * vis)
        * (0.44 + 0.6 * moss.y + 0.65 * moss.w);
  } else {
    let strata = textureSampleLevel(noise, repeat, p.xz * 0.032 + p.y * vec2f(0.07, 0.6), mip);
    let surface = 0.29 + 0.54 * strata.w + 0.35 * moss.y + 0.34 * moss.w - 0.25 * strata.z;
    let lichen = smoothstep(0.68, 0.9, 0.4 * n.y + 0.8 * moss.w);
    c = mix(c, vec3f(0.16, 0.2, 0.047), lichen * 0.72);
    c = material(p,n,c * surface,.72,vis,.9);
  }
  return vec4f(haze(c, p), 1.0);
}

struct Stream {
  @builtin(position) clip: vec4f,
  @location(0) p: vec3f,
  @location(1) slope: vec2f,
  @location(2) flow: vec2f,
  @location(3) air: vec4f,
}
// The same two moving wave trains as course.height. The standing waves,
// gradients and local current are sampled once when the course loads.
@vertex fn stream(@location(0) position: vec4f, @location(1) slopeFlow: vec4f, @location(2) shore: vec3f) -> Stream {
  let t = frame.wave.w;
  var p = position.xyz;
  let train = waveTrain(position, t);
  let wave = train.x;
  p.y = riverHeight(position, wave);
  let wake = disturbance(p);
  p.y += (.068 * wake.x - .019 * wake.y) * smoothstep(.6,1.4,distance(p,frame.board.xyz));
  let slopes = slopeFlow.xy + train.yz;
  let crest = position.w * smoothstep(0.55, 1.4, wave);
  let foam = max(.94*wake.x + .67*wake.y, max(max(shore.x, crest), clamp(-slopeFlow.y * 1.56, 0.0, 1.0)));
  return Stream(frame.viewProj * vec4f(p, 1.0), p, slopes, slopeFlow.zw, vec4f(foam, shore.yz, position.w));
}

// Two overlapping pulses of advection keep features moving downstream
// through turns and allow counterflow in the eddies without UV tearing.
fn drift(p: vec2f, flow: vec2f, t: f32) -> vec4f {
  let a = fract(t);
  let b = fract(t + 0.5);
  let first = textureSample(noise, repeat, p - flow * (a - 0.5));
  let second = textureSample(noise, repeat, p - flow * (b - 0.5) + 0.39);
  return mix(first, second, abs(2.0 * a - 1.0));
}

@fragment fn water(v: Stream) -> @location(0) vec4f {
  let p = v.p;
  let eye = normalize(frame.eye.xyz - p);
  let t = frame.wave.w;
  let broad = drift(p.xz * vec2f(0.26, 0.13), v.flow * vec2f(0.26, 0.13), t);
  let fine = drift(p.xz * 0.58 + broad.ww * 0.12, v.flow * 0.29, t * 2.0);
  let boil = (1.-smoothstep(.6,3.,v.flow.y))*v.air.x;
  let ripple = .205 + .43*v.air.w + .34*boil;
  let riffle = (vec2f(broad.w, fine.w) - 0.5)*ripple + (fine.xy - 0.5)*.072;
  let n = normalize(vec3f(riffle.x - v.slope.x, 1.0, riffle.y - v.slope.y));
  let bounce = reflect(-eye, n);
  let sky = skyColor(normalize(vec3f(bounce.x, max(0.01, bounce.y), bounce.z)), 2.0);
  let trees = smoothstep(0.05, 0.24, bounce.y - abs(bounce.x) * 0.53 + 0.08 * broad.w);
  let reflection = reflected(p,n,mix(vec3f(.032,.074,.092),sky,trees));
  let fresnel = 0.039 + 0.86 * pow(1.0 - clamp(dot(n, eye), 0.0, 1.0), 4.0);
  let spec = pow(max(dot(bounce, frame.sun.xyz), 0.0), 178.0) * 1.46;
  let q = frame.shadow * vec4f(p, 1.0);
  let uv = q.xy * vec2f(0.5, -0.5) + 0.5;
  let cover = textureSampleCompareLevel(shadowMap, shadowSampler, uv, q.z + 0.0006);
  let shadow = mix(cover, 1.0, smoothstep(0.4, 0.49, max(abs(uv.x - 0.5), abs(uv.y - 0.5))));
  let shallow = v.air.y;
  let metres = .34 + (1.-shallow)*(.78+.31*sin(p.x*.74+p.z*.39))+.27*v.air.w;
  let path = waterPath(eye,n,vec3f(1,0,0),vec3f(0,0,1),metres);
  let ground = p.xz + path.xy;
  let gravel = textureSample(bed,repeat,ground*vec2f(.156,.119)).rgb;
  let small = textureSample(bed,repeat,ground.yx*.42).rgb;
  let light = (.28+.72*shadow*sunlight(p))*v.air.z;
  let caustic = textureSample(noise,repeat,ground*.21 + broad.ww*.04 - vec2f(0.,t*.085));
  let stones = mix(gravel,small,.31) * (.41 + .95*light + caustic.z*.91*light);
  let trans = transmittance(vec3f(2.21,.78,.68),path.z*(1. + v.air.w*.75));
  let scatter = mix(vec3f(.011,.174,.168)*(.56+.61*light), stones, trans);
  var c = mix(scatter, reflection, fresnel) + frame.sunColor.rgb * spec * light;
  // Bow waves and short boiling patches at each blade.
  let delta = p.xz - frame.board.xz;
  let aft = -dot(delta, boat.direction);
  let side = dot(delta, vec2f(boat.direction.y, -boat.direction.x));
  let wake = smoothstep(.16,.0,abs(abs(side)-.33)) * smoothstep(1.2,.3,abs(aft)) * smoothstep(.1,4.,frame.board.w);
  let stroke = select(boat.stroke.y, boat.stroke.x, side > 0.0);
  let pull = smoothstep(0.17, 0.76, mix(stroke, 1.0 - stroke, boat.reverse));
  let blade = 1.0 - smoothstep(0.04, 0.42, length(vec2f(abs(side) - 0.78, aft - pull * 0.82 + 0.45)));
  let churn = max(wake, blade * smoothstep(0.1, 0.24, stroke) * (1.0 - smoothstep(0.69, 0.84, stroke)));
  let keel = length(vec2f(side/.47,aft/1.45));
  c *= 1.-.57*boat.contact*smoothstep(1.32,.49,keel);
  let tongue = smoothstep(4.,8.,v.flow.y) * smoothstep(.65,.04,abs(v.slope.y));
  let eddy = smoothstep(.02,.35,abs(dpdx(v.flow.y))+abs(dpdy(v.flow.y))) * boil;
  let froth = max(v.air.x*(1.-.23*tongue)+.42*eddy, boat.contact * churn);
  let lace = 0.48 * broad.x + 0.27 * fine.x + 0.25 * fine.y;
  let whiten = smoothstep(0.70, 0.95, lace + 0.41 * min(1.,froth) + 0.13 * v.air.w);
  let white = vec3f(0.74, 0.99, 1.03) * (0.25 + 0.76 * light) * (0.46 + fine.y * 0.73 + broad.w * 0.44);
  c = mix(c, white, whiten);
  return vec4f(haze(c, p), 1.0);
}

` + particlesWgsl + /* wgsl */ `
struct Spindrift {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) amount: vec3f,
}

fn rnd(x: f32) -> f32 {
  var p = fract(x * vec3f(0.1031, 0.1197, 0.0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
@vertex fn spray(@location(0) source: vec4f, @builtin(instance_index) i: u32, @builtin(vertex_index) j: u32) -> Spindrift {
  var p = source.xyz;
  let hull = source.w < 0.0;
  var scale = source.w;
  if (!hull && abs(p.z - frame.board.z) > 48.0) { return Spindrift(vec4f(2,2,2,1), vec2f(), vec3f()); }
  let seed = f32(i) + 7.0;
  let life = 0.42 + rnd(seed) * 0.59;
  let clock = frame.wave.w / life + rnd(seed + 100.0);
  let t = fract(clock);
  let id = seed + floor(clock) * 41.3;
  let a = rnd(id + 1.0);
  let b = rnd(id + 2.0);
  let c = rnd(id + 3.0);
  var lateral = a * 2.0 - 1.0;
  var drift = 2.2 * c;
  if (scale>2.) { lateral*=.33; }
  if (hull) {
    let left = vec2f(boat.direction.y, -boat.direction.x);
    let phase = select(boat.stroke.y, boat.stroke.x, a > 0.5);
    let power = smoothstep(0.11, 0.34, phase) * (1.0 - smoothstep(0.59, 0.84, phase));
    let blade = mix(phase, 1.0 - phase, boat.reverse);
    let along = mix(0.84 - c * 0.93, 0.58 - blade + 0.21 * c, power);
    let offset = left * sign(lateral) * (0.29 + power * 0.41) + boat.direction * along;
    p = frame.board.xyz + vec3f(offset.x, -0.05, offset.y);
    scale = boat.contact * (0.46 * smoothstep(3.0, 11.0, frame.board.w) + 0.39 * power + 0.58 * boat.landing);
    lateral = sign(lateral) * (1.1 + c * 0.7);
    drift = -frame.board.w * 0.9;
  }
  let forward = select(vec2f(0.0, 1.0), boat.direction, hull);
  let horizontal = lateral * 2.35 * scale * vec2f(forward.y, -forward.x) + drift * forward;
  let velocity = vec3f(horizontal.x, (2.0 + 2.4 * b) * scale, horizontal.y);
  let particle = ballistic(p, velocity, life * t, vec3f(), vec3f(0.0,-9.81,0.0), 1.05);
  let droplet = c < 0.47 && scale<2.;
  let radius = scale * select(0.15 + t * 0.52, 0.003 + 0.009 * b, droplet);
  let right = normalize(frame.right.xyz);
  let up = normalize(frame.up.xyz);
  let axis = streakAxis(particle.velocity, right, up, radius, 0.006);
  let corner = vec2f(f32(j & 1u), f32(j >> 1u)) * 2.0 - 1.0;
  let d = corner.x * axis + corner.y * vec2f(-axis.y, axis.x) * radius / max(0.0001, length(axis));
  let pos = particle.position + d.x * right + d.y * up;
  let opacity = select(1.,.24,scale>2.) * smoothstep(.24,.79,distance(pos,frame.eye.xyz)) * smoothstep(0.0, 0.06, t) * (1.0 - t) * (1.0 - smoothstep(24.0, 48.0, abs(p.z - frame.board.z)));
  return Spindrift(frame.viewProj * vec4f(pos, 1.0), corner, vec3f(opacity, a, select(0.0, 1.0, droplet)));
}
@fragment fn droplets(v: Spindrift) -> @location(0) vec4f {
  let speckle = textureSample(noise, repeat, v.uv * 0.17 + v.amount.y);
  let d = length(v.uv);
  let air = 0.46 * smoothstep(0.0, 0.81, speckle.w + 0.42 * speckle.x - d);
  let alpha = v.amount.x * mix(air, .67 * (1.-smoothstep(.0,1.,d)),v.amount.z);
  return vec4f((frame.ambient.rgb * 1.6 + frame.sunColor.rgb * (.058 + .062 * v.amount.z)), alpha);
}
`;
