/** Reads and writes riders as standard skinned glTF binaries, so that other tools can open or replace them. */
import { JOINTS, PARENT, type Skeleton } from "./skeleton.ts";
import type { RiderMesh } from "./sculpt.ts";

const FLOAT = 5126;
const U8 = 5121;
const U32 = 5125;

export const encodeGlb = (mesh: RiderMesh, name: string, { bind, offset }: Skeleton): Uint8Array<ArrayBuffer> => {
  const inverse = new Float32Array(bind.flatMap((p) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1]));
  const n = mesh.positions.length / 3;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  mesh.positions.forEach((v, i) => {
    min[i % 3] = Math.min(min[i % 3]!, v);
    max[i % 3] = Math.max(max[i % 3]!, v);
  });
  const parts = [
    { data: mesh.positions, accessor: { componentType: FLOAT, count: n, type: "VEC3", min, max }, target: 34962 },
    { data: mesh.normals, accessor: { componentType: FLOAT, count: n, type: "VEC3" }, target: 34962 },
    { data: mesh.joints, accessor: { componentType: U8, count: n, type: "VEC4" }, target: 34962 },
    { data: mesh.weights, accessor: { componentType: U8, normalized: true, count: n, type: "VEC4" }, target: 34962 },
    { data: mesh.paint, accessor: { componentType: U8, count: n, type: "VEC4" }, target: 34962 },
    { data: mesh.indices, accessor: { componentType: U32, count: mesh.indices.length, type: "SCALAR" }, target: 34963 },
    { data: inverse, accessor: { componentType: FLOAT, count: bind.length, type: "MAT4" }, target: undefined },
    // Strands are not a kind of mesh glTF knows, so they travel as extras.
    ...(mesh.strands ? [
      { data: mesh.strands.points, accessor: { componentType: 5122, count: mesh.strands.points.length / 4, type: "VEC4" }, target: undefined },
      { data: mesh.strands.normals, accessor: { componentType: 5120, count: mesh.strands.normals.length / 4, type: "VEC4" }, target: undefined },
      { data: mesh.strands.looks, accessor: { componentType: U8, count: mesh.strands.looks.length / 4, type: "VEC4" }, target: undefined },
    ] : []),
  ];
  let size = 0;
  const views = parts.map(({ data, target }) => {
    const view = { buffer: 0, byteOffset: size, byteLength: data.byteLength, ...(target && { target }) };
    size += data.byteLength;
    return view;
  });
  const json = JSON.stringify({
    asset: { version: "2.0", generator: "@haffi/engine" },
    scene: 0,
    scenes: [{ nodes: [0, JOINTS.length] }],
    nodes: [
      ...JOINTS.map((joint, i) => {
        const children = PARENT.flatMap((p, c) => (p === i ? [c] : []));
        return { name: joint, translation: offset[i], ...(children.length && { children }) };
      }),
      { name, mesh: 0, skin: 0 },
    ],
    skins: [{ joints: JOINTS.map((_, i) => i), inverseBindMatrices: 6 }],
    meshes: [{
      name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, JOINTS_0: 2, WEIGHTS_0: 3, _PAINT: 4 }, indices: 5 }],
      ...(mesh.strands && { extras: { strands: [7, 8, 9] } }),
    }],
    buffers: [{ byteLength: size }],
    bufferViews: views,
    accessors: parts.map(({ accessor }, i) => ({ bufferView: i, ...accessor })),
  });
  const text = new TextEncoder().encode(json);
  const jsonSize = (text.length + 3) & ~3;
  const out = new Uint8Array(12 + 8 + jsonSize + 8 + size);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, jsonSize, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.fill(32, 20, 20 + jsonSize);
  out.set(text, 20);
  view.setUint32(20 + jsonSize, size, true);
  view.setUint32(24 + jsonSize, 0x004e4942, true);
  parts.forEach(({ data }, i) =>
    out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), 28 + jsonSize + views[i]!.byteOffset));
  return out;
};

export const decodeGlb = (buffer: ArrayBuffer): RiderMesh => {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error("This is not a glTF binary.");
  const jsonSize = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonSize)));
  const primitive = json.meshes[0].primitives[0];
  const slice = (index: number) => {
    const { byteOffset, byteLength } = json.bufferViews[json.accessors[index].bufferView];
    return buffer.slice(28 + jsonSize + byteOffset, 28 + jsonSize + byteOffset + byteLength);
  };
  const a = primitive.attributes;
  const strands = json.meshes[0].extras?.strands as [number, number, number] | undefined;
  return {
    positions: new Float32Array(slice(a.POSITION)), normals: new Float32Array(slice(a.NORMAL)),
    joints: new Uint8Array(slice(a.JOINTS_0)), weights: new Uint8Array(slice(a.WEIGHTS_0)),
    paint: new Uint8Array(slice(a._PAINT)), indices: new Uint32Array(slice(primitive.indices)),
    ...(strands && { strands: { points: new Int16Array(slice(strands[0])), normals: new Int8Array(slice(strands[1])), looks: new Uint8Array(slice(strands[2])) } }),
  };
};
