/** What the people built by people/build.py are made of, and reading them from their standard skinned glTF binaries. */

/** What each vertex belongs to. */
export const PART = { skin: 0, suit: 1, vest: 2, shorts: 3, eye: 4, head: 5, board: 6, jacket: 7, trousers: 8, glove: 9 } as const;
/** Parts cut from cloth, which were draped and carry folds. */
export const isCloth = (part: number) => (part >= PART.suit && part <= PART.shorts) || part === PART.jacket || part === PART.trousers;

/** Points in every strand, and what it is. groom.py grows them the same. */
export const POINTS = 10;
export const KIND = { hair: 0, brow: 1, lash: 2 } as const;
/** Places are stored in steps of 1/16000 m. */
export const PRECISION = 16000;

export type Strands = {
  /** x, y, z and links along the ponytail (-1 on the head) per point, in steps of 1/`PRECISION`. */
  points: Int16Array<ArrayBuffer>;
  /** Outward direction, and light reaching the point, per point. */
  normals: Int8Array<ArrayBuffer>;
  /** Eight bytes per strand. Kind, a random number (255 for the band round a ponytail), width in hundredths, nothing,
   * then how far a blink carries it in signed tenths of a millimetre. */
  looks: Uint8Array<ArrayBuffer>;
};

export type RiderMesh = {
  /** x, y, z per vertex. */
  positions: Float32Array<ArrayBuffer>;
  normals: Float32Array<ArrayBuffer>;
  /** Place in the pictures. On an eye, the direction it faces. */
  uv: Float32Array<ArrayBuffer>;
  joints: Uint8Array<ArrayBuffer>;
  weights: Uint8Array<ArrayBuffer>;
  /** Part, light reaching it past the rest of the body, then flesh behind it (skin) or distance to the hem (cloth), and slack. */
  paint: Uint8Array<ArrayBuffer>;
  /** The way from cloth to where it lay before it was draped, which its print follows. */
  print: Float32Array<ArrayBuffer>;
  /** How far closed eyes and a smile move each vertex, metres. */
  blink: Float32Array<ArrayBuffer>;
  smile: Float32Array<ArrayBuffer>;
  indices: Uint32Array<ArrayBuffer>;
  strands: Strands;
  /** Mean linear colour of the face in the picture. */
  tone: [number, number, number];
};

export const decodeGlb = (buffer: ArrayBuffer): RiderMesh => {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error("This is not a glTF binary.");
  const jsonSize = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonSize)));
  const { primitives: [primitive], extras } = json.meshes[0];
  const slice = (index: number) => {
    const { byteOffset, byteLength } = json.bufferViews[json.accessors[index].bufferView];
    return buffer.slice(28 + jsonSize + byteOffset, 28 + jsonSize + byteOffset + byteLength);
  };
  const a = primitive.attributes;
  /** Whole numbers back to fractions of `full`, without the padding at the end of every row. */
  const plain = (from: Int8Array | Int16Array | Uint16Array, full: number, row: number, keep = row) => {
    const out = new Float32Array((from.length / row) * keep);
    for (let i = 0; i < out.length; i++) out[i] = from[Math.floor(i / keep) * row + (i % keep)]! / full;
    return out;
  };
  const shorts = (index: number) => plain(new Int16Array(slice(index)), 32767, 4, 3);
  const morph = (name: string) => shorts(primitive.targets[extras.targetNames.indexOf(name)].POSITION);
  const [points, normals, looks] = extras.strands as [number, number, number];
  return {
    positions: new Float32Array(slice(a.POSITION)), normals: plain(new Int8Array(slice(a.NORMAL)), 127, 4, 3), uv: plain(new Uint16Array(slice(a.TEXCOORD_0)), 65535, 2),
    joints: new Uint8Array(slice(a.JOINTS_0)), weights: new Uint8Array(slice(a.WEIGHTS_0)),
    paint: new Uint8Array(slice(a._PAINT)), print: shorts(a._PRINT), blink: morph("blink"), smile: morph("smile"),
    indices: Uint32Array.from(new Uint16Array(slice(primitive.indices))), tone: extras.tone,
    strands: { points: new Int16Array(slice(points)), normals: new Int8Array(slice(normals)), looks: new Uint8Array(slice(looks)) },
  };
};

/** Some servers unpack .gz files on the way out, so look before unpacking. */
const unpack = async (response: Response) => {
  const buffer = await response.arrayBuffer();
  if (new DataView(buffer).getUint16(0) !== 0x1f8b) return buffer;
  return new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
};

/** A rider's mesh and the two pictures it wears. */
export type Model = { mesh: RiderMesh; color: ImageBitmap; relief: ImageBitmap };

export const loadModel = async (id: string, root = "/people"): Promise<Model> => {
  const get = async (file: string) => {
    const response = await fetch(`${root}/${file}`);
    if (!response.ok) throw new Error(`Could not load the rider (${response.status}).`);
    return response;
  };
  const picture = async (file: string) => createImageBitmap(await (await get(file)).blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const [glb, color, relief] = await Promise.all([get(`${id}.glb.gz`).then(unpack), picture(`${id}.webp`), picture(`${id}-relief.webp`)]);
  return { mesh: decodeGlb(glb), color, relief };
};
