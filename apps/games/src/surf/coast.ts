import { random, scale, type Vec3 } from "@haffi/engine/math";
import type { Renderer } from "@haffi/engine/renderer";
import { scenery, type Prop } from "@haffi/engine/world/scenery";
import type { BreakName } from "./location.ts";

/** The lip travels parallel to the coast. Keep the closest reef beyond
 * the flats, including when transferring between open sea and the break. */
export async function addCoast(renderer: Renderer, name: BreakName) {
  const outer = name === "outer";
  const point = name === "point";
  const roll = random(outer ? 731 : point ? 237 : 919);
  const detail = renderer.context.detail;
  const span = 1080;
  const props: Prop[] = [];
  const stone: Vec3 = outer ? [0.088, 0.098, 0.125] : point ? [0.33, 0.27, 0.197] : [0.196, 0.122, 0.073];
  const place = (model: string, position: Vec3, size: Vec3, color = stone, leaves = false) => {
    props.push({ model, position, size, yaw: roll() * 6.28, tint: scale(color, 0.7 + roll() * 0.6), water: 0, leaves });
  };
  const rock = () => "stone" + Math.floor(roll() * 3);
  // Headlands recede in three overlapping planes with low saddles in between.
  for (let i = 0; i < 12; i++) {
    const x = i * 90;
    const h = (22 + roll() ** 2 * 65) * (outer ? 0.52 : 1);
    place("range" + (i % 2), [x, 0, 221 + roll() * 62], [149, h + 24, 121], outer ? stone : [0.103, 0.124, 0.061]);
    const z = 81 + roll() * 48 + (outer ? 64 : 0);
    const ridge = 7 + roll() ** 2 * (point ? 36 : 23);
    for (let j = 0; j < 5; j++) {
      const dx = j * 19 - 37;
      const width = 16 + roll() * 11;
      const y = ridge * (1 - Math.abs(dx) / 61) * (0.65 + roll() * 0.53);
      place("bluff", [x + dx, -3, z + roll() * 14], [width, y + 3, width * 0.89]);
      if (!outer && (detail === 1 || j % 2 === 0))
        place("range" + (j % 2), [x + dx, 0, z + 4], [width * 1.37, y * 1.44, width * 1.18], [0.06, 0.106, 0.031]);
    }
    // Sea stacks detach from the foot of each promontory.
    const strata = random(773 + i);
    for (let k = 0; k < 9; k++) {
      const r = 3 + strata() * 7;
      const dx = strata() * 70 - 35;
      props.push({
        model: "bluff",
        position: [x + dx, -2, z - 16 + strata() * 8],
        size: [r, 4 + strata() * ridge * 0.87, r * 0.78],
        yaw: strata(),
        tint: scale(stone, 0.57 + strata() * 0.43),
        water: 0,
      });
    }
    const reef = 37 + roll() * 25 + (outer ? 15 : 0);
    const shelf = x + roll() * 48;
    place("bluff", [shelf, -4, reef + 13], [18, 7, 18]);
    for (let k = 0; k < 18; k++) {
      const radius = 0.76 + roll() ** 2 * 5.6;
      const p: Vec3 = [shelf + roll() * 40 - 20, -radius * 0.29, reef + roll() * 19 - 6];
      if (k < 4 + 14 * detail) place(rock(), p, [radius, radius * (0.49 + roll() * (outer ? 2 : 0.78)), radius * 0.92]);
    }
    if (outer) continue;
    for (let k = 0; k < 3 + Math.floor((detail - 0.7) * 18); k++) {
      const size = 5 + roll() * 7;
      place(
        "palm",
        [shelf + roll() * 19 - 9, 0.4, reef + roll() * 12 + 10],
        [size * 0.91, size, size * 0.91],
        [0.12, 0.19, 0.035],
        true,
      );
    }
  }
  const land = await scenery(renderer.context, props, 0, [span, span], span);
  renderer.environment = {
    cast: (pass) => land.cast(pass, 0),
    reflect: (pass) => land.reflect(pass, 0),
    draw: (pass) => land.draw(pass, 0),
  };
}
