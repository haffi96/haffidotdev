// A ray-traced metal ball with a perforated grille. Each pixel finds the sphere, the
// nearest hole and the reflected room. Three rings orbit it and reflect in the metal.
export const vertex = "attribute vec2 p;void main(){gl_Position=vec4(p,0,1);}";
export const fragment = `precision highp float;
uniform vec2 size;     // Canvas size in pixels
uniform vec2 turn;     // Rotation of the grille
uniform float time, spin, level, open, rings;

const float PI = 3.14159265, PHI = 1.61803399;
const float HOLES = 1500., RADIUS = .66; // RADIUS leaves room for the rings
const vec3 METAL = vec3(.98, .235, .075), GLOW = vec3(1., .15, .018);

// How much of a soft rectangular light is visible along d
vec2 onLight(vec3 d, vec3 c, vec3 u) {
  return vec2(dot(d, u), dot(d, cross(c, u))) / max(dot(d, c), .01);
}
float light(vec3 d, vec3 c, vec2 half_size, float soft) {
  c = normalize(c);
  if (dot(d, c) <= 0.) return 0.;
  vec2 q = abs(onLight(d, c, normalize(cross(vec3(0, 1, .001), c))));
  vec2 k = smoothstep(half_size + soft, half_size - soft, q);
  return k.x * k.y;
}
vec3 room(vec3 d) {
  vec3 c = mix(vec3(.10, .075, .07), vec3(.86, .80, .76), smoothstep(-.02, 1.1, d.y));
  c = mix(c, vec3(.50, .36, .27), smoothstep(-.12, -.95, d.y));
  c *= 1. - .72 * exp(-pow((d.y + .06) * 5., 2.)); // A dark horizon makes it read as metal
  c *= .62 + .38 * smoothstep(-.4, .9, d.z);
  vec3 key = normalize(vec3(-.62, .72, .62));
  vec2 q = abs(onLight(d, key, normalize(cross(vec3(0, 1, .001), key))));
  float panes = smoothstep(.012, .03, q.x) * smoothstep(.012, .03, q.y);
  c += vec3(1., .95, .86) * 6. * panes * light(d, key, vec2(.40, .34), .03);
  c += vec3(1., .86, .72) * 3.6 * light(d, vec3(1., .22, .12), vec2(.07, .75), .03);
  c += vec3(1., .7, .5) * 1.5 * light(d, vec3(.55, -.6, .35), vec2(.5, .06), .05);
  c += vec3(.75, .88, 1.) * 1.6 * light(d, vec3(-1., -.05, -.35), vec2(.12, .6), .06);
  return c;
}

// Nearest point of a spherical Fibonacci lattice (Keinert et al. 2015)
vec4 nearestHole(vec3 p) {
  float k = max(2., floor(log2(HOLES * PI * sqrt(5.) * (1. - p.z * p.z)) / log2(PHI + 1.)));
  float fk = pow(PHI, k) / sqrt(5.);
  vec2 f = vec2(floor(fk + .5), floor(fk * PHI + .5));
  vec2 ka = 2. * f / HOLES, kb = 2. * PI * (fract((f + 1.) * PHI) - (PHI - 1.));
  mat2 inverse_basis = mat2(ka.y, -ka.x, kb.y, -kb.x) / (ka.y * kb.x - ka.x * kb.y);
  vec2 c = floor(inverse_basis * vec2(atan(p.y, p.x), p.z - 1. + 1. / HOLES));
  float best = 8.;
  vec3 hole = vec3(0, 0, 1);
  for (int s = 0; s < 4; s++) {
    vec2 uv = vec2(mod(float(s), 2.), floor(float(s) * .5));
    float i = clamp(dot(f, uv + c), 0., HOLES - 1.);
    float angle = 2. * PI * fract(i * PHI), z = 1. - (2. * i + 1.) / HOLES;
    float r = sqrt(max(0., 1. - z * z));
    vec3 q = vec3(cos(angle) * r, sin(angle) * r, z);
    float d = dot(q - p, q - p);
    if (d < best) { best = d; hole = q; }
  }
  return vec4(hole, sqrt(best));
}

float ringLight(vec3 origin, vec3 d, float limit, float width, vec3 n0, vec3 n1, vec3 n2) {
  float total = 0.;
  for (int i = 0; i < 3; i++) {
    float f = float(i);
    vec3 n = i == 0 ? n0 : (i == 1 ? n1 : n2);
    float t = -dot(origin, n) / dot(d, n);
    if (t < .001 || t > limit) continue;
    vec3 h = origin + d * t;
    float angle = atan(h.y, h.x);
    float r = 1.17 + f * .085 + .012 * sin(angle * 2. + spin + f)
            + level * .035 * sin(angle * (5. + f) + time * (5. + f));
    total += smoothstep(width, width * .25, abs(length(h) - r)) * (1. - f * .22);
  }
  return min(total, 1.);
}

mat3 rotateX(float a) { float c = cos(a), s = sin(a); return mat3(1, 0, 0, 0, c, s, 0, -s, c); }
mat3 rotateY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0, -s, 0, 1, 0, s, 0, c); }

vec3 metal(vec3 n, vec3 rd, mat3 m, vec3 n0, vec3 n1, vec3 n2) {
  vec3 q = m * n, normal = q, inside = vec3(0);
  float hollow = 0.;
  if (open > .001) {
    float spacing = 2. / sqrt(HOLES), radius = spacing * .60 * open;
    float glow = (.02 + level * .42) * open;
    vec4 hole = nearestHole(q);
    vec3 t = q - hole.xyz;
    t -= q * dot(t, q);
    float dist = length(t);
    normal = normalize(q - t / max(dist, 1e-4) * smoothstep(radius + spacing * .22, radius, dist) * .85 * open);
    float holeAA = 2.8 / size.y;
    if (dist < radius + holeAA) {
      // Follow the ray down the hole to find its wall or the lit inside, with smooth edge AA
      hollow = smoothstep(radius + holeAA, radius - holeAA, dist);
      vec3 v = m * rd;
      vec3 end = t + (v - q * dot(v, q)) / max(-dot(v, q), .12) * spacing * .62;
      float reach = length(end);
      if (reach < radius)
        inside = vec3(.012, .005, .003) + GLOW * glow * pow(max(n.z, 0.), 1.5) * (1. - .6 * reach / radius);
      else
        inside = METAL * room(normalize((-end / reach) * m + n * .4)) * .16 + GLOW * glow * .5;
    }
  }
  vec3 nn = normal * m, r = reflect(rd, nn);
  if (dot(r, n) < 0.) r = normalize(r - 1.6 * dot(r, n) * n);
  vec3 fresnel = METAL + (1. - METAL) * pow(1. - clamp(dot(-rd, nn), 0., 1.), 5.) * .85;
  vec3 c = fresnel * room(r) + METAL * .10 * (.5 + .5 * n.y);
  if (rings > .001) c += fresnel * rings * ringLight(n * 1.001, r, 20., .03, n0, n1, n2) * 2.4;
  c = mix(c, inside, hollow);
  // Tone map the brightest channel so highlights stay orange until they clip to warm white
  float peak = max(c.r, max(c.g, c.b));
  float mapped = (peak * (2.51 * peak + .03)) / (peak * (2.43 * peak + .59) + .14);
  c = mix(c * mapped / max(peak, 1e-4), vec3(1., .93, .82) * mapped, smoothstep(1.6, 6., peak) * .85);
  return pow(clamp(c, 0., 1.), vec3(1. / 2.2));
}

vec4 shade(vec2 uv, mat3 m, vec3 n0, vec3 n1, vec3 n2, bool analyticalAA) {
  vec3 ro = vec3(0, 0, 5), rd = normalize(vec3(uv * .2041 / RADIUS, -1.));
  float b = dot(ro, rd), h = b * b - 24., hit = 1e3;
  vec4 c = vec4(0);
  if (h > 0.) {
    hit = -b - sqrt(h);
    float edge = analyticalAA ? smoothstep(0., 8. / size.y, h) : 1.;
    c = vec4(metal(normalize(ro + rd * hit), rd, m, n0, n1, n2) * edge, edge);
  }
  if (rings > .001) {
    float ring = rings * ringLight(ro, rd, hit, .0085, n0, n1, n2) * .75;
    c = vec4(vec3(.80, .36, .20) * ring + c.rgb * (1. - ring), ring + c.a * (1. - ring));
  }
  return c;
}

void main() {
  mat3 m = rotateX(turn.y) * rotateY(turn.x);
  vec3 n0 = normalize(vec3(sin(spin * .5) * .42, cos(spin * .41) * .5, 1.));
  vec3 n1 = normalize(vec3(sin(spin * .63 + 2.1) * .54, cos(spin * .34 + 1.7) * .5, 1.));
  vec3 n2 = normalize(vec3(sin(spin * .76 + 4.2) * .66, cos(spin * .27 + 3.4) * .5, 1.));
  // Static resting sun paints once with 2x2 SSAA; active calls use single-pass shading
  // with analytical silhouette + hole AA to keep 60-120fps without dropping canvas sharpness.
  if (open > .001 || rings > .001) {
    vec2 uv = (gl_FragCoord.xy * 2. - size) / size.y;
    gl_FragColor = shade(uv, m, n0, n1, n2, true);
    return;
  }
  vec4 total = vec4(0);
  for (int i = 0; i < 2; i++)
    for (int j = 0; j < 2; j++)
      total += shade(((gl_FragCoord.xy + vec2(float(i), float(j)) * .5 - .25) * 2. - size) / size.y, m, n0, n1, n2, false);
  gl_FragColor = total * .25;
}`;
