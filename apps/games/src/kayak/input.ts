import type { KayakInput } from "./physics.ts";

type Key = keyof KayakInput;
const bindings: Record<string, Key[]> = {
  KeyA: ["left"], ArrowLeft: ["left"], KeyD: ["right"], ArrowRight: ["right"],
  ArrowUp: ["left", "right"], KeyW: ["left", "right"], KeyS: ["back"], ArrowDown: ["back"], Space: ["roll"],
};

/** Track individual sources so releasing one thumb never cancels another. */
export function controls(send: (keys: KayakInput) => void) {
  const held = new Map<string | number, Key[]>();
  function publish() {
    const keys = { left: false, right: false, back: false, roll: false };
    for (const values of held.values()) for (const k of values) keys[k] = true;
    send(keys);
  }
  function press(id: string | number, keys: Key[]) {
    if (held.has(id)) return;
    held.set(id, keys);
    publish();
  }
  function release(id: string | number) { if (held.delete(id)) publish(); }
  return {
    release,
    clear() { held.clear(); publish(); },
    key(e: KeyboardEvent) {
      const keys = bindings[e.code];
      if (!keys || e.altKey || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      if (e.type === "keyup") release(e.code);
      else if (!e.repeat) press(e.code, keys);
    },
    pointer(element: Pick<HTMLElement, "setPointerCapture">, id: number, key: Key) {
      element.setPointerCapture(id);
      press(id, [key]);
    },
  };
}
