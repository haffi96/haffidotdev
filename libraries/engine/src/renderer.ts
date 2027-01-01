import { TrailField } from "./water/trail.ts";
/** Draws one frame: shadow, scene, bloom, finish. Owns every GPU object, all created before play starts. */
import { bakeSky, skyPassWgsl, type SkyLook } from "./world/sky.ts";
import { bloomWgsl, finishWgsl, shaftsWgsl } from "./gpu/post.wgsl.ts";
import { FRAME_FLOATS, type Gpu } from "./gpu/device.ts";
import { Resolution } from "./gpu/resolution.ts";
import { bakeFoam, POINT, sheetWgsl, waterGrid, waterWgsl } from "./water/water.ts";
import { PUFF, puffsWgsl, sprayWgsl } from "./water/spray.ts";
import { Waves } from "./water/waves.ts";
import type { SwellField, WaveEntry } from "./surface/swell.ts";
import type { Breaker } from "./surface/breaker.ts";
import { clamp, cross, dot, lookAt, mat4Mul, normalize, ortho, perspective, scale, sub, type Vec3 } from "./math.ts";

export type Quality = {
  name: string;
  nx: number;
  nu: number;
  spray: number;
  samples: 1 | 4;
  sky: number;
  /** Highest share of full screen resolution to draw at. */
  maxScale: number;
  minScale: number;
};

export const QUALITY: Record<"low" | "medium" | "high", Quality> = {
  low: { name: "low", nx: 240, nu: 140, spray: 1800, samples: 4, sky: 2048, maxScale: 0.7, minScale: 0.4 },
  medium: { name: "medium", nx: 320, nu: 180, spray: 3600, samples: 4, sky: 4096, maxScale: 0.85, minScale: 0.45 },
  high: { name: "high", nx: 420, nu: 224, spray: 8000, samples: 4, sky: 8192, maxScale: 1, minScale: 0.5 },
};

export type Look = SkyLook & { ambient: Vec3; haze: number; exposure: number; grade?: [number, number, number, number] };

export type View = { eye: Vec3; target: Vec3; up?: Vec3; /** Vertical field of view, radians. */ fov: number };

/** Something drawn with its own pipelines, such as the rider. */
export type Actor = {
  prepare(queue: GPUQueue): void;
  cast?(pass: GPURenderPassEncoder): void;
  reflect?(pass: GPURenderPassEncoder): void;
  shadow(pass: GPURenderPassEncoder): void;
  draw(pass: GPURenderPassEncoder): void;
  /** Drawn last, blended over the finished scene. */
  over?(pass: GPURenderPassEncoder): void;
};
export type ActorContext = {
  gpu: Gpu;
  frame: GPUBuffer;
  sky: GPUTexture;
  shadow: GPUTexture;
  trail: TrailField;
  landscape: GPUTexture;
  mirror: GPUTexture;
  mirrorDepth: GPUTexture;
  samples: number;
  /** Share of fine detail, such as hair, that the device can afford. 0 to 1. */
  detail: number;
  sampler: GPUSampler;
  skySampler: GPUSampler;
  shadowSampler: GPUSampler;
};

const SHADOW = 1024;
// Neutral light for comparing colours between locations.
const STUDIO = {
  sun: normalize([-0.42, 0.78, 0.59]), sunColor: [6.2, 5.8, 5.3] as Vec3,
  ambient: [0.64, 0.73, 0.8] as Vec3, horizon: [0.32, 0.42, 0.46] as Vec3, haze: 0, exposure: 1,
};
const BLOOM = 5;

type Targets = {
  width: number;
  height: number;
  color: GPUTextureView;
  resolve: GPUTextureView | undefined;
  depth: GPUTextureView;
  scene: GPUTextureView;
  bloom: { view: GPUTextureView; down: GPUBindGroup; up: GPUBindGroup }[];
  shafts: GPUBindGroup;
  finish: GPUBindGroup;
  textures: GPUTexture[];
};

export class Renderer {
  readonly gpu: Gpu;
  readonly quality: Quality;
  readonly look: Look;
  readonly wave: Breaker | undefined;
  actors: Actor[] = [];
  environment?: Pick<Actor, "cast" | "reflect" | "draw">;
  context!: ActorContext;
  /** Share of the output size the scene is drawn at. */
  scale: number;
  adaptive = true;
  #resolution = new Resolution();
  /** Smoothed GPU milliseconds, or 0 when the browser does not measure it. */
  gpuMs = 0;
  /** The same for each part: shaping the sea, shadow, scene, finish. */
  passMs: number[] = [0, 0, 0, 0];
  /** Water on the lens, 0 to 1. */
  lens = 0;
  waterLevel = 0;
  motion = true;
  immersion = 0;

  ocean?: SwellField;
  /** Corresponding points on the rolling swell and the breaking sheet. */
  entry?: WaveEntry;
  materialOrigin = 0;
  #profile?: GPUBuffer;

  /** Change the active ride without recreating GPU pipelines or the sky. */
  fitWave(height?: number, front?: number) {
    if (!this.wave || !this.#profile) return;
    this.materialOrigin = 0;
    this.wave.fit(height, front);
    this.gpu.device.queue.writeBuffer(this.#profile, 0, this.wave.table);
  }

  #frame: GPUBuffer;
  #data = new Float32Array(FRAME_FLOATS);
  #pipelines!: Record<"sky" | "studio" | "down" | "first" | "up" | "shafts" | "finish", GPURenderPipeline> &
    Partial<Record<"water" | "spray", GPURenderPipeline>>;
  #groups!: { sky: GPUBindGroup; studio: GPUBindGroup; water?: GPUBindGroup; spray?: GPUBindGroup };
  #grid: ReturnType<typeof waterGrid> | undefined;
  #waves: Waves | undefined;
  /** Shapes the sheet and the spray before they are drawn. */
  #shape: { spray: boolean; pipeline: GPUComputePipeline; group: GPUBindGroup; count: number }[] = [];
  #puffs: GPUBuffer | undefined;
  #targets: Targets | undefined;
  #output = { width: 0, height: 0 };
  #linear: GPUSampler;
  #shadowView!: GPUTextureView;
  #query: GPUQuerySet | undefined;
  #resolve: GPUBuffer | undefined;
  #reads: GPUBuffer[] = [];

  private constructor(gpu: Gpu, quality: Quality, look: Look, wave: Breaker | undefined) {
    this.gpu = gpu;
    this.quality = quality;
    this.look = look;
    this.wave = wave;
    this.scale = quality.maxScale;
    const { device } = gpu;
    this.#frame = device.createBuffer({
      label: "frame", size: FRAME_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.#linear = device.createSampler({ minFilter: "linear", magFilter: "linear", mipmapFilter: "linear" });
    if (gpu.timing) {
      this.#query = device.createQuerySet({ type: "timestamp", count: 8 });
      this.#resolve = device.createBuffer({ size: 64, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
      for (let i = 0; i < 4; i++)
        this.#reads.push(device.createBuffer({ size: 64, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
    }
  }

  static async create(gpu: Gpu, options: { quality: Quality; look: Look; wave?: Breaker; output: GPUTextureFormat }) {
    const r = new Renderer(gpu, options.quality, options.look, options.wave);
    await r.#load(options.output);
    return r;
  }

  async #load(output: GPUTextureFormat) {
    const { gpu, quality, wave } = this;
    const { device } = gpu;
    const repeat = device.createSampler({
      minFilter: "linear", magFilter: "linear", mipmapFilter: "linear", maxAnisotropy: 8,
      addressModeU: "repeat", addressModeV: "repeat",
    });
    // Anisotropic filtering speckles reflections, whose coordinates jump between pixels.
    const skySampler = device.createSampler({
      minFilter: "linear", magFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "clamp-to-edge",
    });
    const compare = device.createSampler({ compare: "greater-equal", minFilter: "linear", magFilter: "linear" });
    const shadow = device.createTexture({
      label: "shadow", size: [SHADOW, SHADOW], format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.#shadowView = shadow.createView();
    const [sky, waves, foam] = await Promise.all([
      bakeSky(gpu, this.look, Math.min(quality.sky, device.limits.maxTextureDimension2D)),
      wave && Waves.create(gpu),
      wave && bakeFoam(gpu),
    ]);
    const tier = quality.name === "low" ? 0 : quality.name === "medium" ? 1 : 2;
    const side = [768, 1280, 2048][tier]!;
    const mirrorWidth = [320, 512, 896][tier]!;
    const map = (label: string, w: number, h: number, format: GPUTextureFormat) => device.createTexture({
      label, size: [w, h], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.context = {
      trail: new TrailField(),
      landscape: map("sun visibility", side, side, "depth32float"),
      mirror: map("reflected landscape", mirrorWidth, mirrorWidth / 2, "rgba16float"),
      mirrorDepth: map("reflection depth", mirrorWidth, mirrorWidth / 2, "depth24plus"),
      gpu, frame: this.#frame, sky, shadow, samples: quality.samples, detail: quality.name === "low" ? 0.7 : quality.name === "medium" ? 0.85 : 1, sampler: repeat, skySampler, shadowSampler: compare,
    };

    const module = (label: string, code: string) => device.createShaderModule({ label, code });
    const scene = { format: gpu.hdr } satisfies GPUColorTargetState;
    const multisample = { count: quality.samples };
    const skyModule = module("sky", skyPassWgsl);
    const bloom = module("bloom", bloomWgsl);
    const finish = module("finish", quality.samples === 1 ? finishWgsl.replace("texture_depth_multisampled_2d", "texture_depth_2d") : finishWgsl);
    const shafts = module("shafts", shaftsWgsl);
    const post = (fragment: GPUFragmentState, vertex: GPUShaderModule, label: string) =>
      device.createRenderPipelineAsync({ label, layout: "auto", vertex: { module: vertex }, fragment });
    const additive: GPUBlendComponent = { srcFactor: "one", dstFactor: "one" };

    const backdrop = (entryPoint: string) => device.createRenderPipelineAsync({
      label: entryPoint, layout: "auto", vertex: { module: skyModule }, fragment: { module: skyModule, entryPoint, targets: [scene] },
      depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater-equal" }, multisample,
    });
    const [skyP, studio, first, down, up, shaftsP, finishP] = await Promise.all([
      backdrop("fs"), backdrop("studio"),
      post({ module: bloom, entryPoint: "down", targets: [scene], constants: { FIRST: 1 } }, bloom, "bloom first"),
      post({ module: bloom, entryPoint: "down", targets: [scene], constants: { FIRST: 0 } }, bloom, "bloom down"),
      post({ module: bloom, entryPoint: "up", targets: [{ ...scene, blend: { color: additive, alpha: additive } }] }, bloom, "bloom up"),
      post({ module: shafts, targets: [{ ...scene, blend: { color: additive, alpha: additive } }] }, shafts, "shafts"),
      post({ module: finish, targets: [{ format: output }], constants: { TO_SRGB: output.endsWith("srgb") ? 0 : 1 } }, finish, "finish"),
    ]);
    this.#pipelines = { sky: skyP, studio, first, down, up, shafts: shaftsP, finish: finishP };
    const group = (pipeline: GPURenderPipeline, resources: Record<number, GPUBindingResource>) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: Object.entries(resources).map(([binding, resource]) => ({ binding: Number(binding), resource })),
      });
    const frame = { buffer: this.#frame };
    this.#groups = {
      sky: group(skyP, { 0: frame, 1: sky.createView(), 2: skySampler }),
      studio: group(studio, { 0: frame, 3: this.#shadowView, 4: compare }),
    };

    if (wave && waves && foam) {
      this.#waves = waves;
      this.#grid = waterGrid(device, quality.nx, quality.nu);
      this.#puffs = device.createBuffer({ label: "puffs", size: quality.spray * PUFF * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX });
      const table = this.#profile = device.createBuffer({
        label: "wave profile", size: wave.table.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(table, 0, wave.table);
      const waterModule = module("water", waterWgsl);
      const sprayModule = module("spray", sprayWgsl);
      const over: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
      const floats = (count: number): GPUVertexAttribute[] => Array.from({ length: count }, (_, i) => ({ shaderLocation: i, offset: i * 16, format: "float32x4" }));
      const shape = (entryPoint: string, code: string, constants?: Record<string, number>) =>
        device.createComputePipelineAsync({ label: entryPoint, layout: "auto", compute: { module: module(entryPoint, code), entryPoint, constants } });
      const [sheet, puffs, water, spray] = await Promise.all([
        shape("shape", sheetWgsl, { NX: quality.nx, NU: quality.nu }),
        shape("blow", puffsWgsl),
        device.createRenderPipelineAsync({
          label: "water", layout: "auto", multisample,
          vertex: {
            module: waterModule, buffers: [{ arrayStride: POINT * 4, attributes: floats(4) }],
          },
          fragment: { module: waterModule, targets: [scene] },
          primitive: { cullMode: "none" },
          depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
        }),
        device.createRenderPipelineAsync({
          label: "spray", layout: "auto", multisample,
          vertex: { module: sprayModule, buffers: [{ arrayStride: PUFF * 4, stepMode: "instance", attributes: floats(3) }] },
          fragment: { module: sprayModule, targets: [{ ...scene, blend: { color: over, alpha: over } }] },
          primitive: { topology: "triangle-strip" },
          depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater" },
        }),
      ]);
      this.#pipelines.water = water;
      this.#pipelines.spray = spray;
      this.#groups.water = group(water, {
        0: frame, 1: sky.createView(), 2: repeat, 3: waves.texture.createView(), 4: foam.createView(),
        6: this.#shadowView, 7: compare, 8: skySampler,
        9: this.context.landscape.createView(), 10: compare, 11: this.context.mirror.createView(), 12: this.#linear,
      });
      this.#groups.spray = group(spray, { 0: frame, 2: repeat, 4: foam.createView() });
      const work = (pipeline: GPUComputePipeline, items: number, resources: Record<number, GPUBindingResource>) => ({
        spray: pipeline === puffs, pipeline, count: Math.ceil(items / 64),
        group: device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0), entries: Object.entries(resources).map(([binding, resource]) => ({ binding: Number(binding), resource })),
        }),
      });
      const plain = device.createSampler({ minFilter: "linear", magFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" });
      this.#shape = [
        work(sheet, quality.nx * quality.nu, {
          0: frame, 1: { buffer: table }, 2: { buffer: this.#grid.points }, 3: waves.texture.createView(), 4: foam.createView(), 5: plain,
        }),
        work(puffs, quality.spray, { 0: frame, 1: { buffer: table }, 2: { buffer: this.#puffs } }),
      ];
    }
  }

  resize(width: number, height: number) {
    if (this.#output.width === width && this.#output.height === height) return;
    this.#output = { width, height };
    this.#build();
  }

  #build() {
    const { device, hdr } = this.gpu;
    const { samples } = this.quality;
    this.#targets?.textures.forEach((t) => t.destroy());
    const width = Math.max(16, Math.round(this.#output.width * this.scale));
    const height = Math.max(16, Math.round(this.#output.height * this.scale));
    const textures: GPUTexture[] = [];
    const make = (label: string, w: number, h: number, format: GPUTextureFormat, usage: number, sampleCount = 1) => {
      const texture = device.createTexture({ label, size: [w, h], format, usage, sampleCount });
      textures.push(texture);
      return texture.createView();
    };
    const both = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const scene = make("scene", width, height, hdr, both);
    const color = samples > 1 ? make("scene samples", width, height, hdr, GPUTextureUsage.RENDER_ATTACHMENT, samples) : scene;
    const depth = make("depth", width, height, "depth32float", both, samples);
    const views: GPUTextureView[] = [];
    for (let i = 0; i < BLOOM; i++)
      views.push(make(`bloom ${i}`, Math.max(1, width >> (i + 1)), Math.max(1, height >> (i + 1)), hdr, both));
    const p = this.#pipelines;
    const group = (pipeline: GPURenderPipeline, source: GPUTextureView) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: source }, { binding: 1, resource: this.#linear }],
      });
    this.#targets = {
      width, height, color, depth, scene, textures,
      resolve: samples > 1 ? scene : undefined,
      bloom: views.map((view, i) => ({
        view, down: group(i ? p.down : p.first, i ? views[i - 1]! : scene), up: group(p.up, view),
      })),
      shafts: device.createBindGroup({
        layout: p.shafts.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.#frame } }, { binding: 1, resource: views[2]! }, { binding: 2, resource: this.#linear }],
      }),
      finish: device.createBindGroup({
        layout: p.finish.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.#frame } }, { binding: 1, resource: scene },
          { binding: 2, resource: views[0]! }, { binding: 3, resource: this.#linear }, { binding: 4, resource: depth },
        ],
      }),
    };
  }

  #rescale(elapsed: number, budget: number, gpu: boolean) {
    const wanted = this.#resolution.update(this.scale, this.quality, elapsed, budget, gpu);
    if (wanted === this.scale) return;
    this.scale = wanted;
    this.#build();
  }

  /** Nudges drawing resolution so that GPU time stays inside `budget` milliseconds. */
  adapt(budget: number) {
    if (this.adaptive && this.gpuMs) this.#rescale(this.gpuMs, budget, true);
  }

  /** The same without GPU timing: watches how long frames take against what the screen can show. */
  adaptToFrames(frameMs: number, refreshMs: number) {
    if (this.adaptive && !this.gpuMs) this.#rescale(frameMs, refreshMs, false);
  }

  get size() {
    return { width: this.#targets?.width ?? 0, height: this.#targets?.height ?? 0 };
  }

  render(target: GPUTextureView, view: View, subject: { position: Vec3; speed: number; radius: number }, time: number, studio?: Actor) {
    const t = this.#targets;
    if (!t) return;
    const { device } = this.gpu;
    const look = studio ? STUDIO : this.look;
    const wave = studio ? undefined : this.wave;
    const environment = studio ? undefined : this.environment;
    const actors = studio ? [studio] : this.actors;
    const aspect = t.width / t.height;
    const tan = Math.tan(view.fov / 2);
    const forward = normalize(sub(view.target, view.eye));
    const right = normalize(cross(forward, view.up ?? [0, 1, 0]));
    const up = cross(right, forward);
    const near = 0.08;
    const d = this.#data;
    const viewProj = mat4Mul(perspective(view.fov, aspect, near), lookAt(view.eye, view.target, view.up));
    d.set(viewProj, 0);
    const from = [0, 1, 2].map((i) => subject.position[i]! + look.sun[i]! * 20) as Vec3;
    d.set(mat4Mul(ortho(subject.radius, 1, 40), lookAt(from, subject.position)), 16);
    const put = (o: number, v: Vec3, w: number) => d.set([v[0], v[1], v[2], w], o);
    put(32, view.eye, look.exposure);
    put(36, scale(right, tan * aspect), t.width);
    put(40, scale(up, tan), (2 * tan) / t.height);
    put(44, forward, studio ? 0 : this.lens);
    // The mesh is densest a little way in front of the camera.
    const flat = Math.hypot(forward[0], forward[2]) || 1;
    put(48, look.sun, view.eye[0] + (forward[0] / flat) * 7);
    put(52, look.sunColor, wave?.options.peel ?? 0);
    put(56, look.ambient, studio ? 0 : this.immersion);
    put(60, look.horizon, look.haze);
    d.set([wave?.front ?? 0, wave?.options.celerity ?? 0, wave ? 1 / wave.options.phaseLength : 0, time], 64);
    put(68, subject.position, subject.speed);
    const entry = this.entry;
    const sea = this.ocean ?? entry?.sea;
    d[72] = sea?.height ?? 0;
    d[73] = sea?.advance ?? 0;
    d[74] = this.ocean ? 0 : entry?.weight ?? 1;
    d[75] = this.materialOrigin;
    d[76] = entry?.dx ?? 0;
    d[77] = entry?.z ?? subject.position[2];
    d[78] = entry?.u ?? 41;
    d[79] = entry?.localZ ?? subject.position[2];
    // Snap the distant light projection in shadow texels. The separate
    // close map retains finger and paddle detail as the camera travels.
    const focus = subject.position.map((x, i) => x + forward[i]! * 38) as Vec3;
    const light = focus.map((x, i) => x + look.sun[i]! * 220) as Vec3;
    const wide = mat4Mul(ortho(115, 1, 440), lookAt(light, focus));
    const texels = this.context.landscape.width / 2;
    for (const i of [12, 13]) wide[i] = Math.round(wide[i]! * texels) / texels;
    d.set(wide, 80);
    d.set((studio ? undefined : this.look.grade) ?? [1, 1, 1, 1.18], 96);
    d.set([this.waterLevel, this.context.detail, Number(this.motion && !studio), 0], 100);
    if (studio) d.fill(0, 104);
    else d.set(this.context.trail.data, 104);
    device.queue.writeBuffer(this.#frame, 0, d);
    for (const actor of actors) actor.prepare(device.queue);

    const encoder = device.createCommandEncoder();
    const read = this.#query && this.#reads.pop();
    const stamp = (i: number): (GPURenderPassTimestampWrites & GPUComputePassTimestampWrites) | undefined =>
      read && { querySet: this.#query!, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 };

    const shape = encoder.beginComputePass({ label: "shape", timestampWrites: stamp(0) });
    if (wave) {
      this.#waves?.run(shape, time);
      for (const { pipeline, group, count, spray } of this.#shape) {
        if (this.ocean && spray) continue;
        shape.setPipeline(pipeline);
        shape.setBindGroup(0, group);
        shape.dispatchWorkgroups(count);
      }
    }
    shape.end();

    const world = encoder.beginRenderPass({
      label: "landscape sun", colorAttachments: [],
      depthStencilAttachment: { view: this.context.landscape.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" },
    });
    environment?.cast?.(world);
    for (const actor of actors) actor.cast?.(world);
    world.end();
    const reflection = encoder.beginRenderPass({
      label: "landscape mirror",
      colorAttachments: [{ view: this.context.mirror.createView(), loadOp: "clear", storeOp: "store" }],
      depthStencilAttachment: { view: this.context.mirrorDepth.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "discard" },
    });
    environment?.reflect?.(reflection);
    for (const actor of actors) actor.reflect?.(reflection);
    reflection.end();
    const shadow = encoder.beginRenderPass({
      label: "shadow", colorAttachments: [], timestampWrites: stamp(1),
      depthStencilAttachment: { view: this.#shadowView, depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" },
    });
    for (const actor of actors) actor.shadow(shadow);
    shadow.end();

    const main = encoder.beginRenderPass({
      label: "scene", timestampWrites: stamp(2),
      colorAttachments: [{
        view: t.color, resolveTarget: t.resolve, loadOp: "clear", storeOp: t.resolve ? "discard" : "store",
      }],
      depthStencilAttachment: { view: t.depth, depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" },
    });
    environment?.draw(main);
    for (const actor of actors) actor.draw(main);
    const p = this.#pipelines;
    if (wave && p.water && this.#grid) {
      main.setPipeline(p.water);
      main.setBindGroup(0, this.#groups.water!);
      main.setVertexBuffer(0, this.#grid.points);
      main.setIndexBuffer(this.#grid.indices, "uint32");
      main.drawIndexed(this.#grid.count);
    }
    const backdrop = studio ? "studio" : "sky";
    main.setPipeline(p[backdrop]);
    main.setBindGroup(0, this.#groups[backdrop]);
    main.draw(3);
    if (wave && !this.ocean && p.spray && this.#puffs) {
      main.setVertexBuffer(0, this.#puffs);
      main.setPipeline(p.spray);
      main.setBindGroup(0, this.#groups.spray!);
      main.draw(4, this.quality.spray);
    }
    for (const actor of actors) actor.over?.(main);
    main.end();

    const quad = (label: string, out: GPUTextureView, pipeline: GPURenderPipeline, group: GPUBindGroup, load: GPULoadOp, writes?: GPURenderPassTimestampWrites) => {
      const pass = encoder.beginRenderPass({
        label, timestampWrites: writes, colorAttachments: [{ view: out, loadOp: load, storeOp: "store" }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
    };
    t.bloom.forEach((b, i) => quad("bloom", b.view, i ? p.down : p.first, b.down, "clear"));
    if (!studio) quad("shafts", t.bloom[1]!.view, p.shafts, t.shafts, "load");
    for (let i = BLOOM - 1; i > 0; i--) quad("bloom", t.bloom[i - 1]!.view, p.up, t.bloom[i]!.up, "load");
    quad("finish", target, p.finish, t.finish, "clear", stamp(3));

    if (read) {
      encoder.resolveQuerySet(this.#query!, 0, 8, this.#resolve!, 0);
      encoder.copyBufferToBuffer(this.#resolve!, 0, read, 0, 64);
    }
    device.queue.submit([encoder.finish()]);
    if (read) this.#time(read);
  }

  #time(read: GPUBuffer) {
    read.mapAsync(GPUMapMode.READ).then(() => {
      const t = new BigInt64Array(read.getMappedRange());
      const ms = (a: number, b: number) => Number(t[b]! - t[a]!) / 1e6;
      const total = ms(0, 7);
      const ease = (old: number, now: number) => (old ? old + (now - old) * 0.1 : now);
      if (total > 0 && total < 500) {
        this.gpuMs = ease(this.gpuMs, total);
        this.passMs = [ms(0, 1), ms(2, 3), ms(4, 5), ms(5, 7)].map((now, i) => ease(this.passMs[i]!, now));
      }
      read.unmap();
      this.#reads.push(read);
    }, () => {});
  }
}

/** How much the camera looks into the sun, 0 to 1. Useful for exposure. */
export const facingSun = (view: View, look: Look) => clamp(dot(normalize(sub(view.target, view.eye)), look.sun), 0, 1);
