import type { Prop } from "@haffi/engine/world/scenery";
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
  const nx = 96;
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
      const shade = .8 + .2 * smoothstep(0, 7, depth);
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
  for (let j = 0; j <= 56; j++) {
    const t = j / 56;
    for (let i = 0; i <= 640; i++) {
      const a = (i - 320) * Math.PI / 320;
      let summit = 26 + 11 * Math.cos(a * 13);
      for (const [az, h] of peaks) summit = Math.max(summit, h - 244 * Math.abs(a - az));
      const ridge = a + 0.03 * Math.sin(15 * a + 2 * t) + 0.008 * Math.sin(30 * a - 3 * t);
      const y = -40 + t * (summit + 40) + 4 * Math.sin(58 * a) + 2 * roll();
      const distance = 134 + 127 * t + 9 * Math.sin(56 * a + 4 * t) + 14 * Math.cos(24 * ridge) + 3 * roll();
      const id = mesh.point(Math.sin(ridge) * distance, y, Math.cos(ridge) * distance, 2, [0.17, 0.22, 0.27]);
      if (i && j) mesh.quad(id - 642, id - 641, id - 1, id);
    }
  }
  return mesh;
}

const floor = (z: number, side: number, d: number) => bedHeight(0, z) - 0.48 + d *
  (0.71 + 0.22 * Math.sin(z * 0.087 + side) + 0.15 * Math.cos(z * 0.19 - side) + 0.17 * Math.cos(z * 0.41 + d));

export function forest(detail: number) {
  const props: Prop[] = [];
  const roll = random(894);
  const granite: Vec3 = [.19,.175,.153];
  const place = (model: string, x: number, y: number, z: number, size: Vec3, tint: Vec3, yaw = roll()*6.28, leaves = false) =>
    props.push({model, position:[x,y,z],size,tint,yaw,water:bedHeight(x,z),leaves});
  for (const r of rocks) {
    const a = r.radius;
    place("stone"+Math.floor(roll()*3),r.x,bedHeight(r.x,r.z),r.z,[a,.94*a,a],granite);
  }
  for (const {z,side} of cascades) {
    place("bluff",center(z)+side*(halfWidth(z)+6),bedHeight(0,z),z,[4.3,10.6,6.6],granite,0);
  }
  for (let z=start; z<end; z+=step) for (const side of sides) {
    const edge = (k:number,d:number) => center(k)+side*(halfWidth(k)+d);
    const height = .5 + .5*Math.cos(z*.074+side*2);
    for (let i=0;i<4;i++) {
      const k = z+roll()*step;
      const d = 13+roll()*12;
      place("bluff",edge(k,d),bedHeight(0,k)+5,k,[d*.54,10+height*19+roll()*6,6+roll()*8],
        scale(granite,.67+roll()*.54),roll()*.35);
    }
    for (let i=0; i<76*detail; i++) {
      const k=z+roll()*step;
      const r= .15+roll()**3*2.58;
      const d=r*.88+roll()**2*5.5-.21;
      place(r>.55?"stone"+Math.floor(roll()*3):"shingle",edge(k,d),floor(k,side,d)-r*.36,k,
        [r,r*(.48+roll()*.7),r*1.23],scale(granite,.4+roll()*.88));
    }
    for (let i=0; i<31*detail; i++) {
      const k=z+roll()*step;
      const d=1.65+roll()**1.8*22;
      const h=3.2+roll()*9+d*.31;
      const w=h*(.72+roll()*.63);
      const crown = roll()<.055 ? [.37,.18,.026] as Vec3 : [.049+roll()*.041,.134,.052] as Vec3;
      const model = d>8 || detail<.8 ? "fir2" : roll()<.5?"fir0":"fir1";
      place(model,edge(k,d),floor(k,side,d)-.35,k,[w,h,w],scale(crown,.51+roll()*.74),roll()*6.28,true);
    }
    if (roll()<.6) {
      const k=z+step*roll();
      place("snag",edge(k,1.23),bedHeight(0,k)+.43,k,[1.8+roll()*2.2,2.6,2.6],[.14,.081,.033],1.32+roll()*.48);
    }
  }
  return props;
}

export function banks(detail = 1) {
  const mesh = new Landscape();
  const roll = random(117);
  const flecks = random(591);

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
      // Tributary gravel and small clumps break up the foot of each cliff.
      for (let n = 0; n < 12; n++) {
        const k = z + flecks() * step;
        const d = 0.45 + flecks() * 1.4;
        const x = edge(k) + d * side;
        const y = floor(k, side, d);

        for (let i = 0; i < 15; i++) {
          const patch = x + (flecks() - 0.5) * 0.49;
          const grass = k + (flecks() - 0.5) * 0.93;
          const a = mesh.point(patch, y, grass, 1, [0.017, 0.039, 0.016]);
          mesh.point(patch, y, grass + 0.15, 1, [0.017, 0.039, 0.016]);
          mesh.point(patch - side * flecks() * 0.34, y + 0.34 + flecks() * 0.41, grass + flecks() * 0.21, 1, [0.32, 0.39, 0.045]);
          mesh.triangles.push(a, a + 1, a + 2);
        }
      }
      for (const { z: fall, side: bank } of cascades) {
        if (fall < z || fall >= z + step || side !== bank) continue;
        const y = bedHeight(0, fall);
        // Overlapping curtains with independent breaks and ballistic arcs.
        for (let layer = 0; layer < 9 * detail; layer++) {
          const along = (layer - 4 * detail) * .39 / detail;
          const reach = 4.2 + roll()*1.9;
          const breadth = .23 + roll()*.29;
          for (let j=0; j<=32; j++) {
            const v=j/32;
            for (let i=0; i<=6; i++) {
              const a = (i-3)/3;
              const x = 3.25 - v*reach + .22*a*a + .15*Math.sin(layer*4+a*2+v*7);
              const k = fall + along*(.8+v*.34) + a*breadth*(.83+.5*v);
              const id = mesh.point(edge(fall)+side*x,y+9-v*v*9.84,k,3,[a,v*v*9.84,layer]);
              if (i && j) mesh.quad(id-8,id-7,id-1,id);
            }
          }
        }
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
export function jets(device: GPUDevice, detail: number) {
  const seeds: number[] = [];
  const roll = random(907);
  for (let i = 0; i < 350 * detail; i++) seeds.push(0, 0, 0, -1);
  for (const r of rocks) {
    for (let i = 0; i < 72 * detail; i++) {
      const a = Math.PI + Math.PI * roll();
      const x = r.x + Math.cos(a) * r.radius;
      const z = r.z + Math.sin(a) * r.radius;
      seeds.push(x, bedHeight(x, z), z, 0.54 + rapid(z) * 0.43);
    }
  }
  for (const drop of drops) {
    for (let i = 0; i < 1100 * detail; i++) {
      const z = drop.z + drop.length + (i % 3) * drop.length / 2 + roll() - 0.43;
      const x = center(z) + halfWidth(z) * (2 * roll() - 1);
      seeds.push(x, bedHeight(x, z) + 0.08, z, 1.05 - (i % 3) * 0.17);
    }
  }
  // Deep plumes rise from the plunge pool, even before the lip is visible.
  for (const drop of drops) {
    for (let i=0; i<180 * detail; i++) {
      const z = drop.z + drop.length + roll()*2;
      const x = center(z)+(roll()-.5)*halfWidth(z)*1.8;
      seeds.push(x,bedHeight(x,z),z,2.1+drop.height*.21);
    }
  }
  for (const fall of cascades) {
    for (let i = 0; i < 260 * detail; i++) {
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
