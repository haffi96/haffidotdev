import { bakeTexture, frameWgsl } from "../gpu/device.ts";
import { materialWgsl, sunlightWgsl } from "../gpu/light.wgsl.ts";
import { noiseWgsl } from "../gpu/noise.wgsl.ts";
import type { Vec3 } from "../math.ts";
import type { ActorContext } from "../renderer.ts";

export type Prop = {
  model: string;
  position: Vec3;
  size: Vec3;
  yaw: number;
  tint: Vec3;
  /** Height of the local shoreline used by the wet material. */
  water: number;
  leaves?: boolean;
};

const code = (period: number) =>
  frameWgsl +
  materialWgsl +
  sunlightWgsl +
  /* wgsl */ `
@group(0) @binding(1) var grain: texture_2d<f32>;
@group(0) @binding(2) var tile: sampler;
struct In {
  @location(0) vertex: vec4f, @location(1) normal: vec4f,
  @location(2) origin: vec4f, @location(3) size: vec4f, @location(4) tint: vec4f
}
struct Out {
  @builtin(position) clip: vec4f, @location(0) p: vec3f, @location(1) n: vec3f,
  @location(2) base: vec4f, @location(3) height: f32, @location(4) fringe: f32
}
fn turn(v: vec3f,a: f32) -> vec3f {
  return vec3f(v.x*cos(a)-v.z*sin(a),v.y,v.z*cos(a)+v.x*sin(a));
}
fn model(v: In) -> vec3f {
  var p = turn(v.vertex.xyz * 2. * v.size.xyz,v.origin.w) + v.origin.xyz;
  ${period > 0 ? `
  // Repeat long vistas by whole instances, including their shadow and reflection.
  let span = ${period.toFixed(2)};
  p.x += round((frame.board.x-v.origin.x)/span)*span;
  p.z += frame.entry.w*(1.-frame.ocean.z);
  let far = smoothstep(span*.28,span*.49,abs(v.origin.x-frame.board.x-round((v.origin.x-frame.board.x)/span)*span));
  p.y -= far*max(0.,p.y+1.);` : ""}
  if (v.tint.w > .5) {
    p.x += sin(frame.wave.w*1.7+p.z*.7+p.y)*.046*v.vertex.y;
  }
  return p;
}
@vertex fn depth(v: In) -> @builtin(position) vec4f {
  return frame.landscape * vec4f(model(v),1.);
}
override MIRRORED: bool = false;
@vertex fn vs(v: In) -> Out {
  let p = model(v);
  let pos = select(p,vec3f(p.x,frame.optics.x*2.-p.y,p.z),MIRRORED);
  let n = normalize(turn(v.normal.xyz/v.size.xyz,v.origin.w));
  let bark = v.vertex.w < 0.;
  let color = select(v.tint.rgb,vec3f(.13,.067,.029),bark)*abs(v.vertex.w)*2.;
  return Out(frame.viewProj * vec4f(pos,1.),p,n,vec4f(color,select(v.tint.w,2.,bark)),p.y-v.size.w,v.normal.w);
}
struct Shaded { @location(0) color: vec4f, @builtin(sample_mask) mask: u32 }
@fragment fn fs(v: Out) -> Shaded {
  let p = v.p;
  let d = p-frame.eye.xyz;
  let dist = length(d);
  let view = normalize(d);
  var n = normalize(v.n);
  if (dot(n,view)>0.) { n = -n; }
  let vis = sunlight(p+n*.092);
  let h = v.height;
  var base = v.base.rgb;
  var ao = .62 + .32*smoothstep(-.8,2.,h);
  var rough = .76;
  var coverage = 1.;
  let leaves = v.base.w == 1.;
  let back = max(0.,dot(view,frame.sun.xyz));
  if (leaves) {
    // Feather the edge of each Blender branch. Four coverage samples
    // keep the smaller leaflets soft as they pass between pixels.
    let uv = vec2f(p.x+.73*p.z, p.y+.23*p.x-.49*p.z);
    let lod = max(0.,log2(dist*frame.up.w*f32(textureDimensions(grain).x)*.42));
    let needles = textureSampleLevel(grain,tile,uv*vec2f(.61,.27),lod);
    let near = smoothstep(82.,13.,dist);
    let vane = abs(v.fringe);
    if (!MIRRORED) {
      let edge = .42+needles.x*.57+needles.y*.27;
      coverage = mix(1.,smoothstep(-.13,.13,edge-vane),near);
    }
    base *= (.42+.83*needles.x+.37*needles.y)*(.75+.55*vane);
    n = normalize(n + (needles.wxy-.5)*1.1 + vec3f(0.,.25,0.));
    ao *= .62+.23*n.y+.17*vane;
  } else if (!MIRRORED) {
    let uv = vec2f(p.z+.61*p.x,p.y+.17*p.x+.085*p.z);
    let lod = max(0.,log2(dist*frame.up.w*f32(textureDimensions(grain).x)*.18));
    let broad = textureSampleLevel(grain,tile,uv*vec2f(.047,.091),lod);
    let fine = textureSampleLevel(grain,tile,uv*.39+broad.xy*.035,lod+1.2);
    let top = textureSampleLevel(grain,tile,p.xz*.205,lod);
    let rock = mix(broad,top,n.y*n.y);
    let bedding = sin(uv.y*17.+rock.x*5.+broad.w*2.);
    let seams = smoothstep(.78,.99,bedding)*smoothstep(.34,.74,broad.y);
    let wet = smoothstep(1.05,.15,h+.47*(fine.x-.5));
    let moss = smoothstep(.72,1.06,.57*rock.y+.48*broad.x+.23*n.y+.2*fine.y) * (1.-wet);
    if (v.base.w < .5) {
      base = mix(base,vec3f(.044,.091,.019),moss*.91);
      base *= (1. - .63*wet) * (1. - .43*seams);
      ao *= .78+.31*rock.y;
      rough = mix(.76,.245,wet);
    }
    base *= (.06+.97*rock.x+.76*fine.y) * (.61+.4*fine.w+.18*fine.z);
    let bump = (rock.xyw-.5)*.42+(fine.yxw-.5)*.44;
    n = normalize(n + (bump-n*dot(n,bump))*(1.-wet*.6));
  }
  var c = material(p,n,base,rough,vis,ao);
  if (leaves) {
    c += frame.sunColor.rgb * base * (.035+.22*back*back) * (.15+.85*vis);
  }
  let air = frame.horizon.rgb * .81 + frame.sunColor.rgb * (.057 * pow(back,7.));
  let low = exp(-.093*max(0.,h));
  let fog = 1. - exp(-max(0.,dist-4.)*frame.horizon.w*(.71+low*.79));
  let masks = array<u32,5>(0u,1u,9u,13u,15u);
  return Shaded(vec4f(mix(c,air,fog),1.),masks[u32(round(coverage*4.))]);
}`;

/** Sorted instance ranges allow a moving course window with no per-frame uploads. */
export async function scenery(c: ActorContext, props: Prop[], axis: 0 | 2, range: [number, number], period = 0) {
  const { device, hdr } = c.gpu;
  const module = device.createShaderModule({ label: "Scenery", code: code(period) });
  const buffers: GPUVertexBufferLayout[] = [
    {
      arrayStride: 12,
      attributes: [
        { offset: 0, shaderLocation: 0, format: "snorm16x4" },
        { offset: 8, shaderLocation: 1, format: "snorm8x4" },
      ],
    },
    {
      arrayStride: 48,
      stepMode: "instance",
      attributes: [0, 16, 32].map((offset, i) => ({ offset, shaderLocation: i + 2, format: "float32x4" })),
    },
  ];
  const pipeline = (depth: boolean, mirror: boolean) =>
    device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module, entryPoint: depth ? "depth" : "vs", constants: depth ? {} : { MIRRORED: +mirror }, buffers },
      fragment: depth
        ? undefined
        : { module, targets: [{ format: mirror ? "rgba16float" : hdr }], constants: { MIRRORED: +mirror } },
      depthStencil: {
        format: mirror ? "depth24plus" : "depth32float",
        depthWriteEnabled: true,
        depthCompare: "greater",
        depthBiasSlopeScale: depth ? -1.25 : 0,
      },
      multisample: { count: depth || mirror ? 1 : c.samples },
    });
  const size = c.detail === 1 ? 1024 : 512;
  const [lit, sun, reflection, atlas, bytes] = await Promise.all([
    pipeline(false, false),
    pipeline(true, false),
    pipeline(false, true),
    bakeTexture(c.gpu, {
      label: "mineral grain",
      width: size,
      height: size,
      format: "rgba8unorm",
      code:
        noiseWgsl +
        `
      fn bake(uv: vec2f) -> vec4f {
        let a = tileFbm(uv*7.,7.,6);
        let b = tileFbm(uv*19.+a,19.,5);
        let r = cells(uv*9.+a*.76,9.);
        return vec4f(.5+a, .5+b, smoothstep(.0,.25,r.y-r.x), .5+gradientNoise(uv*165.,165.));
      }`,
    }),
    fetch("/scenery.bin").then((r) => {
      if (!r.ok) throw new Error("Missing scenery");
      return r.arrayBuffer();
    }),
  ]);
  const upload = (bytes: ArrayBuffer, usage: number) => {
    const buffer = device.createBuffer({ size: bytes.byteLength, usage, mappedAtCreation: true });
    new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(bytes));
    buffer.unmap();
    return buffer;
  };
  const mesh = upload(bytes, GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX);
  const data = new DataView(bytes);
  const batches: { vertex: number; index: number; count: number; instances: GPUBuffer; along: number[] }[] = [];
  let offset = 0;
  while (offset < bytes.byteLength) {
    const name = new TextDecoder().decode(new Uint8Array(bytes, offset, 12)).replace(/\0+$/, "");
    const count = data.getUint32(offset + 16, true);
    const vertex = offset + 20;
    const index = vertex + 12 * data.getUint32(offset + 12, true);
    offset = (index + count * 2 + 3) & ~3;
    const list = props.filter((p) => p.model === name).sort((a, b) => a.position[axis] - b.position[axis]);
    if (!list.length) continue;
    const instances = upload(
      new Float32Array(list.flatMap((p) => [...p.position, p.yaw, ...p.size, p.water, ...p.tint, Number(!!p.leaves)])).buffer,
      GPUBufferUsage.VERTEX,
    );
    const along = list.map((p) => p.position[axis]);
    batches.push({ vertex, index, count, instances, along });
  }
  const draw = (pipeline: GPURenderPipeline) => {
    const entries: GPUBindGroupEntry[] = [{ binding: 0, resource: { buffer: c.frame } }];
    if (pipeline !== sun)
      entries.push({ binding: 9, resource: c.landscape.createView() }, { binding: 10, resource: c.shadowSampler });
    if (pipeline !== sun) entries.push({ binding: 1, resource: atlas.createView() }, { binding: 2, resource: c.sampler });
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries });
    return (pass: GPURenderPassEncoder, at: number) => {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      for (const { vertex, index, count, instances, along } of batches) {
        let i = 0,
          j = along.length;
        while (i < j && along[i]! < at - range[0]) i++;
        while (j > i && along[j - 1]! > at + range[1]) j--;
        if (j <= i) continue;
        pass.setVertexBuffer(0, mesh, vertex);
        pass.setIndexBuffer(mesh, "uint16", index, count * 2);
        pass.setVertexBuffer(1, instances);
        pass.drawIndexed(count, j - i, 0, 0, i);
      }
    };
  };
  return { draw: draw(lit), cast: draw(sun), reflect: draw(reflection) };
}
