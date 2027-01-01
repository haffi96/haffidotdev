/** The board and everything worn over the clothes: boots, helmet, goggles and a warmer for the neck. */
import { add, clamp, lerp, scale, smoothstep, type Vec3 } from "@haffi/engine/math";
import type { Character } from "@haffi/engine/rider/cast";
import { Equipment } from "@haffi/engine/world/equipment";

const ink: Vec3 = [0.012, 0.014, 0.018], rubber: Vec3 = [0.03, 0.033, 0.038], steel: Vec3 = [0.5, 0.52, 0.55], white: Vec3 = [0.88, 0.88, 0.84];
const sq = (x: number, exponent = 0.6) => Math.sign(x) * Math.abs(x) ** exponent;

export const PARTS = ["board", "helmet", "neck", "footL", "footR", "shinL", "shinR"] as const;
const part = Object.fromEntries(PARTS.map((name, i) => [name, i])) as Record<typeof PARTS[number], number>;
/** Half the board, half the stance, and from the base to the sole of the foot inside the boot. */
export const HALF = 0.78, STANCE = 0.265, SOLE = 0.056;
/** Degrees that each boot is turned outwards, the same at both ends so the board rides either way. */
export const DUCK = 12;

/** Half the board's width, and how far its tips curl up, `z` from the middle. */
const width = (z: number) => {
  const t = Math.abs(z) / HALF, tip = clamp((t - 0.8) / 0.2, 0, 1);
  return lerp(0.124, 0.149, smoothstep(0, 0.8, t)) * Math.sqrt(Math.max(0, 1 - tip ** 2.3));
};
const curl = (z: number) => 0.085 * Math.max(0, (Math.abs(z) / HALF - 0.78) / 0.22) ** 1.8 + 0.004 * (1 - Math.min(1, Math.abs(z) / 0.55) ** 2);

function board(m: Equipment, { main, second, trim }: Character["colors"]) {
  const edge = (z: number, x: number) => Math.abs(x) > width(z) - 0.005;
  /** Peaks along the deck, and the same in one bold shape underneath. */
  const ridge = (x: number, n: number) => 0.09 * Math.abs(((x * n + 10.5) % 1) - 0.5) * 2;
  const topsheet = (x: number, z: number) => {
    const k = z + ridge(x, 7);
    if (Math.abs(z) < 0.43) return Math.abs(Math.abs(x) - 0.05) < 0.004 ? trim : second;
    if (k > 0.66 || k < -0.6) return trim;
    if (k > 0.56 || k < -0.52) return main;
    return k > 0.52 || k < -0.49 ? white : second;
  };
  const base = (x: number, z: number) => {
    const k = z * 1.6 + ridge(x + 0.02, 4) * 2.2;
    return Math.abs(k - 0.2) < 0.05 || Math.abs(k + 0.34) < 0.03 ? white : k > 0.15 ? main : k > -0.37 ? trim : second;
  };
  m.loft(part.board, 120, 40, (u, a) => {
    const d = u * 2 - 1, z = HALF * 0.9995 * (d + 0.06 * Math.sin(d * Math.PI));
    const x = width(z) * sq(Math.cos(a), 0.5);
    return [x, curl(z) + 0.0055 + 0.0055 * sq(Math.sin(a), 0.35), z];
  }, (u, a) => {
    const d = u * 2 - 1, z = HALF * (d + 0.06 * Math.sin(d * Math.PI)), x = width(z) * sq(Math.cos(a), 0.5);
    if (edge(z, x)) return Math.sin(a) < 0 ? steel : ink;
    return Math.sin(a) > 0 ? topsheet(x, z) : base(x, z);
  }, 0.62);
  for (const end of [1, -1]) {
    const z = end * STANCE, turn = ((-90 + end * DUCK) * Math.PI) / 180, s = Math.sin(turn), c = Math.cos(turn);
    /** From the boot's own space, toes along +Z, to the board's. */
    const at = ([x, y, l]: Vec3): Vec3 => [x * c + l * s, y + 0.011, z - x * s + l * c];
    // Disc, baseplate, heel cup, highback, and a strap over the instep and another over the toes.
    m.loft(part.board, 3, 24, (u, a) => at([0.062 * Math.cos(a) * (1 - u * 0.999), 0.006 + 0.006 * smoothstep(0, 0.2, u), -0.062 * Math.sin(a) * (1 - u * 0.999)]), steel, 0.5);
    m.loft(part.board, 20, 16, (u, a) => at([0.052 * sq(Math.cos(a), 0.4), 0.012 + 0.008 * sq(Math.sin(a), 0.4), -0.115 + u * 0.27]), ink, 0.35);
    m.loft(part.board, 30, 10, (u, a) => {
      const b = Math.PI * (u * 1.24 - 0.12), r = 0.073 + 0.005 * Math.cos(a), deepest = Math.sin(b);
      return at([r * Math.cos(b), 0.045 + 0.03 * sq(Math.sin(a), 0.5) + 0.02 * deepest, -0.055 - 0.087 * deepest - 0.005 * Math.cos(a)]);
    }, main, 0.5);
    m.loft(part.board, 16, 20, (u, a) => {
      const w = 0.062 * (1 - 0.3 * u ** 2), x = w * Math.cos(a), bow = 0.05 * (1 - (x / 0.07) ** 2);
      return at([x, 0.06 + 0.19 * u, -0.085 - bow + 0.005 * Math.sin(a) + 0.055 * u]);
    }, (u, a) => (Math.abs(Math.cos(a)) < 0.35 && u > 0.15 && u < 0.85 ? trim : ink), 0.4);
    for (const [l, high, wide, colour] of [[0.045, 0.118, 0.026, main], [0.128, 0.076, 0.02, ink]] as const) m.loft(part.board, 24, 10, (u, a) => {
      const b = Math.PI * u, r = 1 + 0.045 * Math.sin(a);
      return at([0.061 * Math.cos(b) * r, 0.022 + (high - 0.022) * Math.sin(b) ** 0.7 * r, l + wide * Math.cos(a) - 0.03 * Math.sin(b) * (high > 0.1 ? 1 : 0)]);
    }, colour, 0.3);
  }
}

/** Boots, in the space of the ankle and of the knee as they stand in the bind pose. */
function boots(m: Equipment, { main, trim }: Character["colors"], h: number) {
  for (const S of ["L", "R"] as const) {
    const foot = part[`foot${S}`], shin = part[`shin${S}`], side = S === "L" ? 1 : -1, drop = -0.082 * h;
    m.loft(foot, 40, 28, (u, a) => {
      const z = -0.085 + 0.285 * (u - 0.045 * Math.sin(u * Math.PI * 2)), end = Math.sqrt(Math.max(0.0005, 1 - Math.abs(u * 2 - 1) ** 5));
      const wide = (0.043 + 0.008 * Math.sin(u * Math.PI * 1.25)) * end, high = lerp(0.15, 0.078, smoothstep(0.34, 0.72, u)) * (0.3 + 0.7 * end);
      const y = Math.sin(a);
      return [(wide * sq(Math.cos(a), 0.7) + side * 0.008 * u) * h, drop + (y < 0 ? 0.02 * y : high * sq(y, 0.75)) * h, z * h];
    }, (u, a) => (Math.sin(a) < 0.03 ? white : Math.sin(a) < 0.16 ? main : u > 0.45 && u < 0.72 && Math.abs(Math.cos(a)) < 0.16 ? trim : ink), 0.24);
    // The shaft leans with the shin and ends under the trousers.
    m.loft(shin, 14, 28, (u, a) => {
      const y = lerp(-0.44, -0.27, u), r = 0.059 - 0.006 * u;
      return [(side * 0.005 + r * 0.96 * Math.cos(a)) * h, y * h, (-0.02 - r * 1.1 * Math.sin(a)) * h];
    }, ink, 0.2);
  }
}

function headgear(m: Equipment, { main, second, trim }: Character["colors"], h: number) {
  const p = (v: Vec3) => scale(v, h), hat = part.helmet;
  const shell = (u: number, a: number, grow = 0): Vec3 => {
    const front = Math.max(0, -Math.sin(a)) ** 3, v = -0.52 + 0.57 * front + (1.569 + 0.52 - 0.57 * front) * u;
    return p([(0.111 + grow) * Math.cos(a) * Math.cos(v), 0.113 + (0.126 + grow) * Math.sin(v), -0.01 - (0.134 + grow) * Math.sin(a) * Math.cos(v) + front * 0.012 * (1 - u) ** 8]);
  };
  m.loft(hat, 30, 56, shell, (u, a) => (u < 0.05 ? ink : Math.abs(Math.cos(a)) < 0.1 && Math.sin(a) > -0.9 ? trim : main), 0.42);
  // Vents, and a lining that shows at the rim.
  for (const s of [-1, 1]) for (const [u, a] of [[0.66, -0.9], [0.66, -2.24], [0.7, 0.9], [0.7, 2.24]] as const) m.oval(hat, shell(u, s * a, 0.0005), p([0.008, 0.004, 0.021]), ink, 0.1);
  for (const s of [-1, 1]) {
    m.oval(hat, p([s * 0.096, 0.052, -0.018]), p([0.02, 0.058, 0.05]), second, 0.06);
    m.tube(hat, p([s * 0.09, 0.02, 0.002]), p([s * 0.05, -0.05, 0.05]), 0.007, ink, 0.05);
  }
  m.tube(hat, p([-0.05, -0.05, 0.05]), p([0.05, -0.05, 0.05]), 0.008, ink, 0.05);
  // Goggles: a strap round the shell, a frame, and a mirrored lens that bends round the face.
  m.loft(hat, 2, 56, (u, a) => {
    const back = smoothstep(-0.5, 0.6, Math.sin(a)), y = 0.092 + 0.016 * back + (u - 0.5) * 0.036;
    const c = Math.sqrt(Math.max(0, 1 - ((y - 0.113) / 0.13) ** 2));
    return p([0.1155 * c * Math.cos(a), y, -0.01 - 0.1385 * c * Math.sin(a) - 0.002]);
  }, (u) => (Math.abs(u - 0.5) < 0.16 ? trim : second), 0.05);
  const lens = (u: number, a: number, out: number): Vec3 => {
    const x = sq(Math.cos(a), 0.62) * u, y = sq(Math.sin(a), 0.72) * u, nose = 0.016 * Math.max(0, -Math.sin(a)) ** 2 * Math.exp(-((x / 0.25) ** 2)) * u;
    const turn = x * 1.02;
    return p([(0.098 + out) * Math.sin(turn), 0.095 + 0.041 * y + nose, -0.026 + (0.131 + out) * Math.cos(turn) - 0.008 * y * y]);
  };
  m.loft(hat, 3, 64, (u, a) => lens(1.1 - 0.06 * u, a, [-0.02, 0.006, 0.01, 0.006][Math.round(u * 3)]!), ink, 0.25);
  m.loft(hat, 14, 64, (u, a) => lens(1.045 * (1 - u * 0.999), a, 0.0055 + 0.004 * (1 - (1 - u) ** 4)), (u, a) => {
    const t = (1 - u) * Math.sin(a) * 0.5 + 0.5;
    return t > 0.66 ? [0.42, 0.1, 0.025] : t > 0.36 ? [0.3, 0.045, 0.06] : [0.09, 0.03, 0.14];
  }, 0.84);
  // A knitted tube pulled up to the chin.
  m.loft(part.neck, 26, 40, (u, a) => {
    const fold = 0.0035 * Math.sin(u * 15 + Math.sin(a * 2) * 1.4), r = lerp(0.118, 0.073, smoothstep(0.3, 0.8, u)) + fold, rise = 0.01 * -Math.sin(a);
    return p([r * 1.02 * Math.cos(a), -0.11 + 0.225 * u + rise * u, 0.016 + 0.014 * u + 0.012 * (1 - u) ** 2 - r * 1.08 * Math.sin(a)]);
  }, (u) => (u > 0.9 ? trim : second), 0.04);
}

export function outfit(who: Character) {
  const model = new Equipment();
  board(model, who.colors);
  boots(model, who.colors, who.build.height);
  headgear(model, who.colors, who.build.height);
  return model;
}

/** Hair stays under the shell, or comes out below its rim at the back. */
export const underHelmet = (who: Character) => ([x, y, z]: Vec3) => {
  const h = who.build.height, [, v, w] = add([x / h, y / h, z / h], [0, -1.658, 0.016]);
  return y / h < 1.585 || (x / h / 0.1) ** 2 + (v / 0.115) ** 2 + (w / 0.122) ** 2 < 1;
};
