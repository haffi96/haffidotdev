import { fragment, vertex } from "./orb-shader";

// One orb for the whole app. It is the planet on the welcome screen and the voice during a
// call. Moving a single canvas between them keeps its compiled shader and lets it travel.
export type OrbState = "rest" | "connecting" | "listening" | "thinking" | "speaking";

const still = matchMedia("(prefers-reduced-motion: reduce)");
const canvas = document.createElement("canvas");
canvas.className = "orb";
canvas.setAttribute("aria-hidden", "true");

const uniforms = ["size", "turn", "time", "spin", "level", "open", "rings", "holes", "radius"] as const;
let gl: WebGLRenderingContext | null = null;
let at: Record<(typeof uniforms)[number], WebGLUniformLocation | null>;
let state: OrbState = "rest";
let meter = () => 0;
let frame = 0;
let last = 0;
// Lower the resolution if this device can't keep up.
let quality = 1;
let slowFrames = 0;
// The planet fills its canvas and is seen from above. A call pulls back to fit the rings.
const planet = { open: 0.9, rings: 0, holes: 5200, radius: 0.97, y: 1 };
const voice = { open: 1, rings: 1, holes: 1500, radius: 0.66, y: 0.25 };
const now = { ...planet, open: 0, time: 1, spin: 1.3, level: 0, x: -1.2 };
let turnTo = 0;
let settling = true;

function start() {
  gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
  if (!gl) return fallback();
  const program = gl.createProgram()!;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "p");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return fallback();
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const found = {} as typeof at;
  for (const name of uniforms) found[name] = gl.getUniformLocation(program, name);
  at = found;
}

// Without WebGL the orb is a plain gradient ball. CSS draws it.
function fallback() {
  gl = null;
  canvas.classList.add("flat");
}

function paint(moving: boolean) {
  if (!gl || !canvas.clientWidth) return;
  const width = Math.round(Math.min(canvas.clientWidth * Math.min(devicePixelRatio, 2), moving ? 1100 : 1800) * quality);
  if (canvas.width !== width) {
    canvas.width = canvas.height = width;
    gl.viewport(0, 0, width, width);
  }
  gl.uniform2f(at.size, width, width);
  gl.uniform2f(at.turn, now.x, now.y);
  for (const name of ["time", "spin", "level", "open", "holes", "radius"] as const) gl.uniform1f(at[name], now[name]);
  // Hide the rings until the orb is small enough for them to fit the canvas.
  gl.uniform1f(at.rings, now.rings * Math.max(0, Math.min(1, (0.76 - now.radius) / 0.08)));
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

// Ease towards the current state. Returns whether anything is still moving.
function advance(seconds: number) {
  const active = state !== "rest";
  const pose = active ? voice : planet;
  const ease = (rate: number) => (still.matches ? 1 : 1 - Math.exp(-seconds * rate));
  // Close the grille before changing its pattern, then open the new one.
  const swapping = now.holes !== pose.holes;
  now.open += ((swapping ? 0 : pose.open) - now.open) * ease(swapping ? 12 : 3.2);
  if (swapping && now.open < 0.03) now.holes = pose.holes;
  now.rings += (pose.rings - now.rings) * ease(3.2);
  now.radius += (pose.radius - now.radius) * ease(4);
  // Leave the angle alone once settled, so dragging can change it.
  if (settling) now.y += (pose.y - now.y) * ease(3.2);
  if (Math.abs(pose.y - now.y) < 0.002) settling = false;
  const thinking = state === "thinking";
  const target = thinking ? 0.16 + 0.12 * Math.sin(now.time * 3) : active ? 0.05 + meter() : 0;
  now.level += (Math.min(1, target) - now.level) * ease(14);
  if (still.matches) {
    if (!active) now.x = turnTo;
    return active || swapping;
  }
  now.time += seconds;
  now.spin += seconds * (thinking ? 2.6 : 0.75);
  if (active) now.x += seconds * (thinking ? 0.36 : 0.09);
  else now.x += (turnTo - now.x) * ease(1.6);
  return (
    active || swapping || settling || Math.abs(turnTo - now.x) > 0.002 || planet.open - now.open > 0.002
  );
}

function tick(time: number) {
  const elapsed = time - last;
  last = time;
  // Ignore long gaps from a hidden tab.
  if (elapsed > 26 && elapsed < 200) slowFrames++;
  else slowFrames = Math.max(0, slowFrames - 0.5);
  if (slowFrames > 20 && quality > 0.5) {
    quality *= 0.75;
    slowFrames = 0;
  }
  const moving = advance(Math.min(0.05, elapsed / 1000));
  if (!moving) now.rings = now.level = 0;
  paint(moving);
  frame = moving && canvas.isConnected ? requestAnimationFrame(tick) : 0;
}

// The planet turns into place and then stops, so it costs nothing while you read or type.
function wake() {
  if (frame || !canvas.isConnected) return;
  last = performance.now();
  frame = requestAnimationFrame(tick);
}

canvas.addEventListener("webglcontextlost", (event) => {
  event.preventDefault();
  gl = null;
});
canvas.addEventListener("webglcontextrestored", () => {
  start();
  wake();
});
new ResizeObserver(() => {
  if (!frame) paint(false);
}).observe(canvas);

let drag: { x: number; y: number; turnX: number; turnY: number } | undefined;
canvas.addEventListener("pointerdown", (event) => {
  if (state === "rest") return;
  drag = { x: event.clientX, y: event.clientY, turnX: now.x, turnY: now.y };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", (event) => {
  if (!drag) return;
  now.x = drag.turnX - (event.clientX - drag.x) * 0.008;
  now.y = Math.max(-1.3, Math.min(1.3, drag.turnY - (event.clientY - drag.y) * 0.008));
});
for (const end of ["pointerup", "pointercancel"]) canvas.addEventListener(end, () => (drag = undefined));

export function setOrb(next: OrbState) {
  if ((next === "rest") !== (state === "rest")) {
    settling = true;
    if (next === "rest") turnTo = now.x + 0.6;
  }
  state = next;
  wake();
}

// A quarter turn or so when the language changes
export function turnPlanet() {
  turnTo += 0.9;
  if (state === "rest") wake();
}

export function setOrbMeter(read: () => number) {
  meter = read;
}

// The newest place wins. Leaving it sends the orb back to the one before.
const places: HTMLElement[] = [];
function move(place: HTMLElement, from: DOMRect | undefined) {
  if (!gl && !canvas.classList.contains("flat")) start();
  place.append(canvas);
  wake();
  if (!from?.width || still.matches) return;
  const to = canvas.getBoundingClientRect();
  const x = from.x + from.width / 2 - (to.x + to.width / 2);
  const y = from.y + from.height / 2 - (to.y + to.height / 2);
  canvas.animate(
    [{ transform: `translate(${x}px, ${y}px) scale(${from.width / to.width})` }, { transform: "none" }],
    { duration: 1000, easing: "cubic-bezier(.3, 1.2, .4, 1)" },
  );
}

export function placeOrb(place: HTMLElement, from?: Element) {
  const origin = canvas.isConnected ? canvas : from;
  const box = origin?.getBoundingClientRect();
  places.push(place);
  move(place, box);
  return () => {
    const current = places.at(-1) === place;
    places.splice(places.indexOf(place), 1);
    const back = places.at(-1);
    if (!current) return;
    const box = canvas.isConnected ? canvas.getBoundingClientRect() : undefined;
    if (back) move(back, box);
    else canvas.remove();
  };
}
