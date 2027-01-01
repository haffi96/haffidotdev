/** Stateless particle motion in world units. Can run in either a vertex or a compute pass. */
export const particlesWgsl = /* wgsl */ `
struct Particle { position: vec3f, velocity: vec3f }

// Exact trajectory with constant acceleration and linear drag relative to wind.
fn ballistic(start: vec3f, speed: vec3f, age: f32, wind: vec3f, acceleration: vec3f, drag: f32) -> Particle {
  if (drag < 1e-4) {
    return Particle(start + age * (speed + 0.5 * acceleration * age), speed + acceleration * age);
  }
  let terminal = wind + acceleration / drag;
  let decay = exp(-drag * age);
  let position = start + terminal * age + (speed - terminal) * ((1.0 - decay) / drag);
  return Particle(position, terminal + (speed - terminal) * decay);
}

// Long axis of a camera-facing streak during a short exposure.
fn streakAxis(velocity: vec3f, right: vec3f, up: vec3f, radius: f32, exposure: f32) -> vec2f {
  let motion = vec2f(dot(velocity, right), dot(velocity, up));
  let speed = length(motion);
  if (speed < 1e-4) { return vec2f(radius, 0.0); }
  return motion * (radius / speed + exposure);
}
`;
