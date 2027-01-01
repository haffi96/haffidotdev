/** Turns fingers, mouse and keys into the things a surfer can ask for. */
import { clamp } from "@haffi/engine/math";
import { HANDS_OFF, type Controls } from "../surf/surfer.ts";

const KEYS: Record<string, [steer: number, pace: number]> = {
  ArrowLeft: [1, 0], KeyA: [1, 0], ArrowRight: [-1, 0], KeyD: [-1, 0],
  ArrowUp: [0, 1], KeyW: [0, 1], ArrowDown: [0, -1], KeyS: [0, -1],
};

/** The wave is on the left of the view, so left climbs it. Forwards runs ahead of the break, back sinks into the barrel. */
export const listen = (pad: HTMLElement, jump: HTMLElement, change: (c: Controls) => void) => {
  const held = new Set<string>();
  let space = false;
  let finger: { id: number; x: number; y: number } | undefined;
  let drag: Controls = HANDS_OFF;
  /** A second finger anywhere, or the space bar, is the jump. */
  const extra = new Set<number>();
  const tell = () => {
    let { steer, pace } = drag;
    for (const key of held) {
      steer += KEYS[key]![0];
      pace += KEYS[key]![1];
    }
    change({ steer: clamp(steer, -1, 1), pace: clamp(pace, -1, 1), press: extra.size > 0 || space });
  };
  const soften = (v: number) => {
    const reach = Math.min(110, Math.min(innerWidth, innerHeight) * 0.24);
    const t = clamp(v / reach, -1, 1);
    return Math.abs(t) < 0.12 ? 0 : (Math.sign(t) * (Math.abs(t) - 0.12)) / 0.88;
  };
  const on = { signal: undefined as AbortSignal | undefined };
  const stop = new AbortController();
  on.signal = stop.signal;
  pad.addEventListener("pointerdown", (e) => {
    if (finger) {
      extra.add(e.pointerId);
      pad.setPointerCapture(e.pointerId);
      return tell();
    }
    finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
    pad.setPointerCapture(e.pointerId);
  }, on);
  pad.addEventListener("pointermove", (e) => {
    if (e.pointerId !== finger?.id) return;
    drag = { steer: -soften(e.clientX - finger.x), pace: -soften(e.clientY - finger.y), press: false };
    tell();
  }, on);
  jump.addEventListener("pointerdown", (e) => {
    extra.add(e.pointerId);
    jump.setPointerCapture(e.pointerId);
    tell();
  }, on);
  for (const end of ["pointerup", "pointercancel"] as const) jump.addEventListener(end, (e) => extra.delete(e.pointerId) && tell(), on);
  const lift = (e: PointerEvent) => {
    if (extra.delete(e.pointerId)) return tell();
    if (e.pointerId !== finger?.id) return;
    finger = undefined;
    drag = HANDS_OFF;
    tell();
  };
  pad.addEventListener("pointerup", lift, on);
  pad.addEventListener("pointercancel", lift, on);
  addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || (!KEYS[e.code] && e.code !== "Space")) return;
    // Arrow keys still move between choices in the menu.
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || document.querySelector("dialog[open]")) return;
    if (e.code === "Space") {
      // Space still presses a focused button.
      if (e.target instanceof HTMLButtonElement) return;
      space = true;
    } else held.add(e.code);
    e.preventDefault();
    tell();
  }, on);
  addEventListener("keyup", (e) => {
    if (e.code === "Space") space = false;
    else if (!held.delete(e.code)) return;
    tell();
  }, on);
  addEventListener("blur", () => {
    held.clear();
    extra.clear();
    space = false;
    tell();
  }, on);
  return () => stop.abort();
};
