/** Spends triangles where the shape needs them: a fine sculpt goes in, a light mesh with the same surface comes out. */
import { MeshoptSimplifier } from "meshoptimizer";
import type { RawMesh } from "./sdf.ts";

export type Reduced = { indices: Uint32Array; used: Uint32Array };

/** `error` is how far the surface may move, metres. */
export const simplify = async (raw: RawMesh, error: number, keepEdges = false): Promise<Reduced> => {
  await MeshoptSimplifier.ready;
  const positions = new Float32Array(raw.positions);
  const [indices] = MeshoptSimplifier.simplifyWithAttributes(
    new Uint32Array(raw.indices), positions, 3, new Float32Array(raw.normals), 3, [0.0035, 0.0035, 0.0035], null,
    0, error, keepEdges ? ["ErrorAbsolute", "LockBorder"] : ["ErrorAbsolute"],
  );
  return { indices, used: new Uint32Array(new Set(indices)) };
};
