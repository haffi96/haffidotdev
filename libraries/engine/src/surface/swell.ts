import { clamp, normalize, type Vec3 } from "../math.ts";

/** An infinite set of shoreward (+Z) swells. A crest keeps its index as it
 * travels. Heights describe the eventual breaking face, in metres. */
export const SPACING = 64;

/** Map the open sea around the board into the moving frame of a forming breaker. */
export type WaveEntry = { sea: SwellField; weight: number; dx: number; z: number; u: number; localZ: number };
export const ROW_METRES = 0.32;

export class SwellField {
  readonly height: number;
  readonly speed: number;
  advance = -32;

  constructor(height: number, speed: number) {
    this.height = height;
    this.speed = speed;
  }

  crest(index: number, x: number) {
    const a = 0.066 * x + index * 2.4;
    const z = this.advance - SPACING * index + 3.4 * Math.sin(a);
    const size = 0.95 + 0.1 * Math.sin(index * 1.7) + 0.09 * Math.cos(a);
    return { index, z, height: this.height * size, slope: 0.2244 * Math.cos(a) };
  }

  /** First crest still approaching this position, including near a cell boundary. */
  incoming(x: number, z: number) {
    const index = Math.round((this.advance - z) / SPACING);
    const wave = this.crest(index, x);
    return wave.z <= z ? wave : this.crest(index + 1, x);
  }

  sample(x: number, z: number) {
    const wave = this.crest(Math.round((this.advance - z) / SPACING), x);
    const d = z - wave.z;
    // The shoulders fade to flat before the nearest crest index changes.
    const fall = clamp(1 - d * d / 625, 0, 1);
    const top = 0.44 * Math.exp(-d * d / 64);
    const ridge = top * fall ** 2;
    const dz = -wave.height * d * (ridge / 32 + top * 4 * fall / 625);
    const dx = -wave.slope * dz - ridge * this.height * 0.00594 * Math.sin(0.066 * x + wave.index * 2.4);
    const normal = normalize([-dx, 1, -dz]);
    const position: Vec3 = [x, ridge * wave.height, z];
    return { position, normal };
  }
}
