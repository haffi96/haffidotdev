/** The water and scenery share the course's metric coordinates. Bake the
 * geometry once in downstream order so a moving window is one indexed draw. */
import { random, scale, smoothstep, type Vec3 } from "@haffi/engine/math";
import { bedHeight, center, current, drops, gates, halfWidth, LENGTH, rapid, rocks } from "./course.ts";

const start = -32;
const end = LENGTH + 128;
const sides = [-1, 1];
const cascades = [26, 113, 202, 305, 399, 466].map((z, i) => ({ z, side: i % 2 ? -1 : 1 }));
const step = 16;

class Strip {
  points: number[] = [];
  triangles: number[] = [];
  offsets: number[] = [];
  quad(a: number, b: number, c: number, d: number) {
    this.triangles.push(a, b, c, c, b, d);
  }
  bake(device: GPUDevice) {
    // Write straight into the mapped ranges, avoiding a second copy of
    // the entire course in temporary typed arrays on phones.
    const points = device.createBuffer({
      size: this.points.length * 4, usage: GPUBufferUsage.VERTEX, mappedAtCreation: true,
    });
    new Float32Array(points.getMappedRange()).set(this.points);
    points.unmap();
    const triangles = device.createBuffer({
      size: this.triangles.length * 4, usage: GPUBufferUsage.INDEX, mappedAtCreation: true,
    });
    new Uint32Array(triangles.getMappedRange()).set(this.triangles);
    triangles.unmap();
    const offsets = this.offsets;
    const count = this.triangles.length;
    return (pass: GPURenderPassEncoder, z?: number) => {
      const section = Math.floor(((z ?? 0) - start) / step);
      const from = offsets[section - 2] ?? 0;
      const to = offsets[section + 9] ?? count;
      pass.setVertexBuffer(0, points);
      pass.setIndexBuffer(triangles, "uint32");
      pass.drawIndexed(to - from, 1, from);
    };
  }
}

export function surface() {
  const mesh = new Strip();
  // Position + rapid strength, gradient + flow, then foam, shallows and light.
  const nx = 64;
  for (let j = 0; j <= (end - start) * 4; j++) {
    const z = start + j / 4;
    if (j % (step * 4) === 0) mesh.offsets.push(mesh.triangles.length);
    const width = halfWidth(z);
    const obstacles = rocks.filter(r => Math.abs(z - r.z) < 10);
    const fall = cascades.find(f => Math.abs(f.z - z) < 4);
    for (let i = 0; i <= nx; i++) {
      const lateral = (2 * i / nx - 1) * (width + 2);
      const x = center(z) + lateral;
      const depth = width - Math.abs(lateral);
      const y = bedHeight(x, z);
      const dx = (bedHeight(x + 0.1, z) - bedHeight(x - 0.1, z)) * 5;
      const dz = (bedHeight(x, z + 0.1) - bedHeight(x, z - 0.1)) * 5;
      const flow = current(x, z);
      let foam = smoothstep(1.75, 0, depth) * 0.85;
      let light = 0.4 + smoothstep(0, 4, depth) * 0.6;
      for (const r of obstacles) {
        const along = z - r.z;
        const d = Math.hypot(x - r.x, along) - r.radius;
        const trail = Math.abs(x - r.x) - r.radius + along * 0.1;
        foam = Math.max(foam, smoothstep(1.65, 0, d),
          smoothstep(0.85, -0.18, trail) * smoothstep(8, 1, along) * smoothstep(-1, 1, along));
        light *= 0.34 + 0.66 * smoothstep(0, 1.3, d);
      }
      if (fall && Math.sign(lateral) === fall.side) {
        foam = Math.max(foam, smoothstep(4, 1.3, Math.hypot(depth, z - fall.z)));
      }
      const shade = 0.72 + 0.28 * Math.sin(z * 0.4 - x * 0.6 + Math.sin(x * 1.1));
      mesh.points.push(x, y, z, rapid(z), dx, dz, flow[0], flow[2], foam, smoothstep(6, 0, depth), light * shade);
      const id = i + j * (nx + 1);
      if (i && j) mesh.quad(id - nx - 2, id - nx - 1, id - 1, id);
    }
  }
  return mesh;
}

// Material 0 is stone or soil, 1 is foliage, 2 is the far ridge,
// 3 is a cascade, and gate numbers start at 4 (see terrain in WGSL).
class Landscape extends Strip {
  point(x: number, y: number, z: number, kind: number, tint: Vec3) {
    const id = this.points.length / 7;
    this.points.push(x, y, z, kind, ...tint);
    return id;
  }
  /** Horizontal rings. Staggered corners and a sloping cap keep the
   * boulders irregular. The bottom ring stays dark where it's wet. */
  boulder(x: number, y: number, z: number, width: number, height: number, depth: number, roll: () => number) {
    const tint = scale([0.19, 0.16, 0.15], 0.54 + roll() * 0.71);
    const tilt = (roll() - 0.5) * 0.45;
    const phase = roll() * 5;
    for (let j = 0; j < 4; j++) {
      const radius = [0.93, 1.03, 0.77, 0.39][j]!;
      const h = [-0.5, 0.2, 0.75, 0.94][j]!;
      for (let i = 0; i < 7; i++) {
        const angle = phase + (i + 0.24 * roll()) * Math.PI * 2 / 7;
        const r = radius * (0.89 + roll() * 0.21);
        const a = Math.cos(angle) * r;
        const id = this.point(x + a * width, y + height * (h + a * tilt + 0.11 * roll()),
          z + Math.sin(angle) * r * depth, 0, scale(tint, j < 2 ? 0.36 : 1));
        if (j) {
          const prev = i ? id - 1 : id + 6;
          this.quad(prev - 7, id - 7, prev, id);
        }
        if (j === 3 && i >= 2) this.triangles.push(id - i, id - 1, id);
      }
    }
  }
  pine(x: number, y: number, z: number, h: number, roll: () => number) {
    const needle: Vec3 = roll() < 0.08 ? [0.48, 0.23, 0.041] : [0.06 + 0.09 * roll(), 0.18, 0.063];
    const tint = scale(needle, 0.48 + roll() * 0.56);
    const trunk: Vec3 = [0.071, 0.036, 0.019];
    const foot = this.point(x - h * 0.02, y, z, 0, trunk);
    this.point(x + h * 0.02, y, z, 0, trunk);
    this.point(x, y + h * 0.55, z, 0, trunk);
    this.triangles.push(foot, foot + 1, foot + 2);
    const radius = h * (0.085 + 0.081 * roll());
    // Each tier alternates branch tips and the dark gaps between them.
    const tips = 14;
    for (let j = 0; j < 6; j++) {
      const floor = y + h * (0.15 + j * 0.134);
      const tip = this.point(x, floor + h * (0.35 - j * 0.033), z, 1, scale(tint, 0.72 + j * 0.25));
      for (let i = 0; i < tips; i++) {
        const angle = (i + roll() * 0.4) * 2 * Math.PI / tips + j * 1.5;
        const spread = radius * (1.02 - j * 0.15) * (i % 2 ? 0.39 : 0.89 + 0.39 * roll());
        const id = this.point(x + Math.cos(angle) * spread, floor + (roll() - 0.6) * 0.082 * h + (i % 2 ? 0.1 * h : 0), z + Math.sin(angle) * spread,
          1, scale(tint, (i % 2 ? 0.17 : 0.73) + j * 0.082 + 0.22 * roll()));
        this.triangles.push(tip, id, i ? id - 1 : tip + tips);
      }
    }
  }
  /** Painted slalom posts with striped floats, high flags, and a chequered
   * line for the finish. The next pair brightens in the vertex shader. */
  marker(x: number, z: number, width: number, index: number, finish = false) {
    const kind = index + 4;
    const y = bedHeight(x, z);
    const cream: Vec3 = [1.56, 1.41, 1.02];
    const blue: Vec3 = [0.006, 0.036, 0.059];
    const paint: Vec3 = finish ? blue : [1.8, 0.17, 0.018];
    for (const side of sides) {
      const post = x + side * width;
      for (let j = 0; j < 9; j++) {
        const tint = j % 2 ? cream : paint;
        const r = j < 2 ? 0.205 : 0.077;
        for (let i = 0; i < 6; i++) {
          const a = i * Math.PI / 3;
          for (const level of [j, j + 1]) {
            const id = this.point(post + r * Math.sin(a), y + (level - 1) * 0.36, z + Math.cos(a) * r, kind, tint);
            if (level > j) {
              const prev = i ? id - 2 : id + 10;
              this.quad(prev - 1, prev, id - 1, id);
            }
          }
        }
      }
      const a = this.point(post, y + 2.82, z, kind, paint);
      this.point(post, y + 2.04, z, kind, paint);
      this.point(post + side * 0.93, y + 2.59, z + 0.2, kind, paint);
      this.triangles.push(a, a + 1, a + 2);
    }
    if (!finish) return;
    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < 32; i++) {
        const tint = (row + i) % 2 ? cream : blue;
        for (const dx of [i, i + 1]) {
          for (const dy of [row, row + 1]) {
            const id = this.point(x - width + 2 * width * dx / 32, y + 2 + dy * 0.41, z, kind, tint);
            if (dx > i && dy > row) this.quad(id - 3, id - 2, id - 1, id);
          }
        }
      }
    }
  }
}

export function mountains() {
  const mesh = new Landscape();
  const roll = random(867);
  // Several distinct summits. Ridges fan out at the base of each peak.
  const peaks = [[-0.82, 67], [-0.53, 51], [-0.27, 77], [0.09, 46], [0.29, 69], [0.61, 53], [0.96, 74]] as const;
  for (let j = 0; j <= 16; j++) {
    const t = j / 16;
    for (let i = 0; i <= 640; i++) {
      const a = (i - 320) * Math.PI / 320;
      let summit = 22 + 11 * Math.cos(a * 13);
      for (const [az, h] of peaks) summit = Math.max(summit, h - 244 * Math.abs(a - az));
      const ridge = a + 0.03 * Math.sin(15 * a + 2 * t) + 0.008 * Math.sin(30 * a - 3 * t);
      const y = -40 + t * (summit + 40) + 4 * Math.sin(58 * a) + 5 * roll();
      const distance = 134 + 127 * t + 9 * Math.sin(56 * a + 4 * t) + 14 * Math.cos(24 * ridge) + 16 * roll();
      const id = mesh.point(Math.sin(ridge) * distance, y, Math.cos(ridge) * distance, 2, [0.17, 0.22, 0.27]);
      if (i && j) mesh.quad(id - 642, id - 641, id - 1, id);
    }
  }
  return mesh;
}

export function banks() {
  const mesh = new Landscape();
  const roll = random(117);
  const flecks = random(591);
  const floor = (z: number, side: number, d: number) => bedHeight(0, z) - 0.45 + d *
    (0.75 + 0.28 * Math.sin(z * 0.087 + side) + 0.18 * Math.cos(z * 0.19 - side) + 0.21 * Math.cos(z * 0.41 + d));
  for (let z = start; z < end; z += step) {
    mesh.offsets.push(mesh.triangles.length);
    for (const side of sides) {
      const edge = (k: number) => center(k) + side * halfWidth(k);
      for (let j = 0; j <= step * 2; j++) {
        const k = z + j * 0.5;
        const levels = [-0.7, 0, 0.8, 2, 4, 7, 13, 22, 37, 60];
        for (const d of levels) {
          const tint: Vec3 = d < 1 ? [0.12, 0.09, 0.056] : [0.063, 0.109, 0.038];
          const id = mesh.point(edge(k) + d * side, floor(k, side, d), k, 0, tint);
          if (j && d !== levels[0]) mesh.quad(id - levels.length - 1, id - levels.length, id - 1, id);
        }
      }
      for (let n = 0; n < 33; n++) {
        const k = z + roll() * step;
        const r = 0.32 + roll() ** 2 * 2.64;
        const d = (0.93 + roll() * 1.1) * r;
        mesh.boulder(edge(k) + d * side, floor(k, side, d) - 0.64 * r, k, r, r * (0.68 + roll()), r * 1.48, roll);
      }
      // Tributary gravel and small clumps break up the foot of each cliff.
      for (let n = 0; n < 12; n++) {
        const k = z + flecks() * step;
        const d = 0.45 + flecks() * 1.4;
        const x = edge(k) + d * side;
        const y = floor(k, side, d);
        mesh.boulder(x, y - 0.16, k, 0.45, 0.47, 0.84, flecks);
        for (let i = 0; i < 15; i++) {
          const patch = x + (flecks() - 0.5) * 0.49;
          const grass = k + (flecks() - 0.5) * 0.93;
          const a = mesh.point(patch, y, grass, 1, [0.017, 0.039, 0.016]);
          mesh.point(patch, y, grass + 0.15, 1, [0.017, 0.039, 0.016]);
          mesh.point(patch - side * flecks() * 0.34, y + 0.34 + flecks() * 0.41, grass + flecks() * 0.21, 1, [0.32, 0.39, 0.045]);
          mesh.triangles.push(a, a + 1, a + 2);
        }
      }
      for (let n = 0; n < 22; n++) {
        const k = z + roll() * step;
        const d = 2.2 + roll() ** 2 * 22;
        mesh.pine(edge(k) + d * side, floor(k, side, d) - d * 0.19, k, 3.6 + roll() * 7 + d * 0.22, roll);
      }
      for (const { z: fall, side: bank } of cascades) {
        if (fall < z || fall >= z + step || side !== bank) continue;
        const y = bedHeight(0, fall);
        mesh.boulder(edge(fall) + side * 6, y, fall, 4.3, 10.4, 6.6, roll);
        for (let j = 0; j <= 16; j++) {
          const v = j / 16;
          for (const s of [-1, 1]) {
            const id = mesh.point(edge(fall) + side * (3.25 - 5.4 * v), y + 9 - v * v * 9.8,
              fall + s * (1.27 + 0.55 * v), 3, [s, v * v * 9.8, 0]);
            if (j && s === 1) mesh.quad(id - 3, id - 2, id - 1, id);
          }
        }
      }
    }
    for (const r of rocks) {
      if (r.z >= z && r.z < z + step) {
        mesh.boulder(r.x, bedHeight(r.x, r.z), r.z, r.radius, r.radius * 0.85, r.radius, roll);
      }
    }
    gates.forEach((g, i) => {
      if (g.z >= z && g.z < z + step) mesh.marker(g.x, g.z, g.halfWidth, i);
    });
    if (LENGTH >= z && LENGTH < z + step) mesh.marker(center(LENGTH), LENGTH, halfWidth(LENGTH) - 0.15, gates.length, true);
  }
  return mesh;
}

/** Per-emitter seeds for spray, with a negative strength reserved for the hull. */
export function jets(device: GPUDevice) {
  const seeds: number[] = [];
  const roll = random(907);
  for (let i = 0; i < 280; i++) seeds.push(0, 0, 0, -1);
  for (const r of rocks) {
    for (let i = 0; i < 72; i++) {
      const a = Math.PI + Math.PI * roll();
      const x = r.x + Math.cos(a) * r.radius;
      const z = r.z + Math.sin(a) * r.radius;
      seeds.push(x, bedHeight(x, z), z, 0.54 + rapid(z) * 0.43);
    }
  }
  for (const drop of drops) {
    for (let i = 0; i < 1100; i++) {
      const z = drop.z + drop.length + (i % 3) * drop.length / 2 + roll() - 0.43;
      const x = center(z) + halfWidth(z) * (2 * roll() - 1);
      seeds.push(x, bedHeight(x, z) + 0.08, z, 1.05 - (i % 3) * 0.17);
    }
  }
  for (const fall of cascades) {
    for (let i = 0; i < 260; i++) {
      const z = fall.z + (2 * roll() - 1) * 1.8;
      const x = center(fall.z) + fall.side * (halfWidth(fall.z) - 1.9 + roll() - 0.5);
      seeds.push(x, bedHeight(x, z), z, 1.46);
    }
  }
  const buffer = device.createBuffer({ mappedAtCreation: true, usage: GPUBufferUsage.VERTEX, size: seeds.length * 4 });
  new Float32Array(buffer.getMappedRange()).set(seeds);
  buffer.unmap();
  return (pass: GPURenderPassEncoder) => {
    pass.setVertexBuffer(0, buffer);
    pass.draw(4, seeds.length / 4);
  };
}
