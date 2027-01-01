import { clamp, scale, type Vec3 } from "@haffi/engine/math";
import type { ActorContext } from "@haffi/engine/renderer";
import { CAST, type Character, type RiderId } from "@haffi/engine/rider/cast";
import { decodeGlb } from "@haffi/engine/rider/glb";
import { Rider } from "@haffi/engine/rider/rider";
import { Equipment, equipment } from "@haffi/engine/world/equipment";
import { paddle } from "./paddle.ts";
import type { KayakFrame } from "./physics.ts";

const ink: Vec3 = [.008, .018, .028], rubber: Vec3 = [.022, .04, .06];
const white: Vec3 = [.94, .94, .85], lime: Vec3 = [.77, .97, .025];
const hull = 0, shaft = 1, jacket = 2, helmet = 3;
const sq = (x: number, exponent = .78) => Math.sign(x) * Math.abs(x) ** exponent;

function craft(m: Equipment, main: Vec3, dark: Vec3) {
  // Hard chines below the water line, softer deck, high rocker at the bow.
  const width = (t: number) => .336 * (.04 + .96 * Math.pow(1 - t * t, .69));
  const rise = (t: number) => .038 + t * t * (.16 + .055 * t);
  const deck = (t: number) => .164 * (1 - .82 * t * t) + .018 * t;
  const skin = (t: number, x: number) => rise(t) + deck(t) * Math.sqrt(Math.max(0, 1 - (x / width(t)) ** 2));
  // Bend the rings with the paint bands so their edges stay smooth.
  m.loft(hull, 144, 44, (u, a) => {
    const d = u * 2 - 1;
    const t = d + .103 * Math.abs(Math.cos(a)) * Math.sin(d * Math.PI);
    const y = Math.sin(a);
    return [width(t) * (y > 0 ? Math.cos(a) : sq(Math.cos(a), .61)),
      rise(t) + (y > 0 ? deck(t) * y : .166 * (1 - .86 * t * t) * sq(y, .66)), 1.33 * t];
  }, (u, a) => {
    if (Math.sin(a) < -.03) return dark;
    if (Math.sin(a) < .19) return white;
    const decal = Math.abs(u * 2 - 1);
    if (decal > .9 || (decal > .5 && decal < .555)) return dark;
    if (decal > .565 && decal < .6) return white;
    if (decal > .625 && decal < .652) return lime;
    return main;
  }, .58);

  // Neoprene spray skirt with a raised coaming and front release loop.
  const rim = (r: number, a: number, lift: number): Vec3 => {
    const x = r * .236 * Math.cos(a), z = -.062 - r * .438 * Math.sin(a);
    return [x, skin(z / 1.33, x) + lift, z];
  };
  m.loft(hull, 9, 48, (u, a) => rim(1 - .999 * u, a, .017 + .047 * u), rubber, .04);
  m.loft(hull, 9, 48, (u, a) => rim(1.06 - .15 * u, a, .004 + .032 * Math.sin(Math.PI * u)), ink);
  m.tube(hull, [-.03, .24, .36], [.03, .24, .36], .012, lime);

  for (const sign of [1, -1]) {
    const at = (z: number, x: number, lift: number): Vec3 =>
      [x, skin(sign * z / 1.33, x) + lift, z * sign];
    for (const side of [1, -1]) {
      // Deck bungees, ferrules and a contrasting grab loop on either end.
      for (const z of [.62, .85]) m.oval(hull, at(z, side * .139, .005), [.025, .014, .025], ink);
      m.tube(hull, at(.62, side * .139, .01), at(.737, 0, .015), .006, ink);
      m.tube(hull, at(.737, 0, .015), at(.85, -side * .139, .01), .006, ink);
      m.tube(hull, at(1.06, side * .04, 0), at(1.16, side * .04, .036), .011, rubber);
    }
    m.tube(hull, at(1.16, -.05, .036), at(1.16, .05, .036), .018, ink);
    m.oval(hull, at(1.317, 0, -.026), [.041, .043, .038], dark);
    m.tube(shaft, [.268 * sign, 0, 0], [.381 * sign, 0, 0], .016, rubber);
    m.tube(shaft, [.397 * sign, 0, 0], [.41 * sign, 0, 0], .015, lime);
    // Dished blades with a central reinforcing spine and a rounded tip.
    m.loft(shaft, 34, 16, (u, a) => {
      const w = (.017 + .083 * Math.sin(Math.PI * Math.min(1, .79 * u)) ** .84) *
        Math.sqrt(1 - .999 * u ** 16);
      const y = sq(Math.cos(a)) * w;
      return [sign * (.602 + .417 * u), y, sign * ((.015 - u * .011) * Math.sin(a) + .033 * u * u - 2.3 * y * y)];
    }, (u, a) => u < .13 || u > .94 ? ink : u < .25 || u > .8 ? white : Math.abs(Math.cos(a)) < .2 ? main : lime, .42);
  }
  m.tube(shaft, [-.67, 0, 0], [.67, 0, 0], .014, ink, .68);
}

function outfit(m: Equipment, who: Character) {
  const { height: h, chest } = who.build;
  const { main, second } = who.colors;
  const p = (v: Vec3) => scale(v, h);
  const wrap = (t: number, a: number, pad = 0): Vec3 => {
    const top = clamp((t - .62) / .38, 0, 1);
    const x = (.16 + .015 * t - .038 * top + pad) * chest;
    const depth = (.137 + .013 * t - .063 * top + pad) * chest;
    return p([x * sq(Math.cos(a)), -.137 + .354 * t, .011 - depth * sq(Math.sin(a))]);
  };
  m.loft(jacket, 32, 48, wrap, (u, a) => {
    if (u < .14 || u > .95 || Math.abs(Math.cos(a)) > .86) return second;
    if (u > .64 && u < .735) return white;
    return main;
  }, .065);
  for (const y of [.155, .445]) {
    m.loft(jacket, 2, 48, (u, a) => wrap(y + u * .086, a, .008), ink, .08);
    m.oval(jacket, wrap(y + .043, Math.PI / 2, .012), p([.035, .019, .009]), rubber);
  }
  // Webbing over the shoulders and reflective trim on the back.
  for (const side of [-1, 1]) {
    const strap = (u: number, a: number) => p([
      .102 * side + .031 * Math.cos(a),
      .085 + .145 * Math.sin(u * Math.PI) + .013 * Math.sin(a) * Math.sin(u * Math.PI),
      .009 + (.145 * chest + .013 * Math.sin(a)) * Math.cos(u * Math.PI),
    ]);
    m.loft(jacket, 24, 14, strap, u => u > .75 && u < .87 ? lime : second, .07);
    // Free tail on the buckle. Only the sewn end is rigid.
    m.loft(jacket, 12, 8, (u,a) => p([
      side*(.082 + .019*u + .014*Math.cos(a)), .041-.123*u,
      -.151*chest-.005*Math.sin(a)-.024*u*u,
    ]), t => t > .88 ? lime : ink, -.1);
    m.tube(jacket, p([0, .076, -.151 * chest]), p([.068 * side, .094, -.146 * chest]), .006, white);
  }

  // Short visor, low shell behind the ears and a curved rubber edge.
  m.loft(helmet, 27, 48, (u, a) => {
    const peak = Math.max(0, -Math.sin(a)) ** 4;
    const v = -.35 + .45 * peak + (1.569 + .35 - .45 * peak) * u;
    return p([.106 * Math.cos(a) * Math.cos(v), .116 + .125 * Math.sin(v),
      -.007 - .129 * Math.sin(a) * Math.cos(v) + peak * .028 * (1 - u) ** 12]);
  }, (u, a) => {
    if (u < .06) return ink;
    if (u > .27 && u < .66 && Math.abs(Math.cos(a)) > .91) return second;
    if (Math.abs(Math.cos(a)) < .17) return main;
    return white;
  }, .55);
  for (const side of [-1, 1]) {
    m.oval(helmet, p([side * .094, .064, -.012]), p([.016, .054, .05]), second);
    m.tube(helmet, p([side * .085, .047, -.005]), p([side * .045, -.035, .036]), .009, ink);
    m.oval(helmet, p([side * .104, .063, -.01]), p([.009, .014, .014]), main);
  }
}

export async function createBoat(c: ActorContext, id: RiderId, ghost = false) {
  const response = await fetch(`/cast/${id}.glb`);
  if (!response.ok) throw new Error(`Could not load the rider (${response.status}).`);
  const mesh = decodeGlb(await response.arrayBuffer());
  const who = CAST[id];
  const model = new Equipment();
  craft(model, who.colors.main, who.colors.second);
  outfit(model, who);
  const [rider, kit] = await Promise.all([
    Rider.create(c, who, mesh, { board: false, hair: false }), equipment(c, model, ghost),
  ]);
  rider.ghost = ghost;
  return {
    update(s: KayakFrame) { kit.update(paddle(rider.pose, s)); },
    prepare(queue: GPUQueue) { rider.prepare(queue); kit.prepare(queue); },
    shadow(pass: GPURenderPassEncoder) { rider.shadow(pass); kit.shadow(pass); },
    draw(pass: GPURenderPassEncoder) { rider.draw(pass); kit.draw(pass); },
  };
}
