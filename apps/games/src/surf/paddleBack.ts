import { clamp, dot, lerp, mad, mix3, qBetween, qMul, qSlerp, smoothstep, sub, type Vec3 } from "@haffi/engine/math";
import type { Ocean } from "./ocean.ts";
import type { Surfer } from "./surfer.ts";
import { FOLLOW } from "./takeoff.ts";

const DURATION = 1.48;

/** Leave the breaking face under the board, preserving momentum in both
 * coordinate systems until the last of the wake is in open water. */
export class PaddleBack {
  elapsed = 0;
  readonly #heading: number;
  readonly #speed: number;
  readonly #offset: Vec3;
  readonly #rise: number;
  readonly #follow: number;
  readonly #unfold: number;

  constructor(ocean: Ocean, surfer: Surfer, catchTime: number) {
    const b = surfer.board;
    this.#offset = sub(b.position, b.contact.position);
    this.#rise = clamp(dot(b.velocity, b.contact.up) / Math.max(b.contact.stretch, 0.05), -16, 16);
    this.#heading = Math.atan2(b.nose[0], b.nose[2]);
    this.#speed = clamp(b.speed, 4, 16);
    this.#follow = Math.min(catchTime, FOLLOW);
    this.#unfold = clamp(b.contact.phase + 0.75, 0, 3) * b.wave.options.phaseLength;
    // Quick ride has no open-water origin yet. Match the surf texture
    // under the board so the foam does not streak past during the blend.
    const fresh = !ocean.riding;
    ocean.paddle(b.position, true);
    if (fresh) {
      ocean.sea.advance += b.contact.material - ocean.z;
      ocean.z = b.contact.material;
    }
    ocean.heading = this.#heading;
    ocean.speed = this.#speed;
    // Start the first pull with one arm reaching towards the nose.
    ocean.stroke = -5.6;
  }

  get done() { return this.elapsed >= DURATION; }
  get face() { return 1 - smoothstep(0, 1.04, this.elapsed); }
  get standing() { return clamp(1 - (this.elapsed - 0.06) / 1.16, 0, 1); }
  get brace() { return 1 - smoothstep(0.91, 1.31, this.elapsed); }
  get follow() { return this.#follow * Math.max(0, 1 - this.elapsed / DURATION); }

  step(dt: number, ocean: Ocean, surfer: Surfer) {
    this.elapsed += dt;
    // Follow the same patch of face as it travels, bleeding off the last
    // climb or drop. The exit is committed, so no new launch or wipeout.
    const b = surfer.board;
    const { contact, wave } = b;
    // Open the curl before lowering it. Otherwise the falling lip
    // sweeps through the lens as the view rises out of a barrel.
    wave.front -= this.#unfold * smoothstep(0, 0.72, this.elapsed);
    const carry = Math.exp(-5 * this.elapsed);
    const x = contact.position[0] + lerp(wave.options.peel, b.velocity[0], carry) * dt;
    wave.evaluate(x, contact.u + this.#rise * carry * dt, contact);
    b.position = mad(contact.position, this.#offset, carry);
    const trimmed = qMul(qBetween(b.deck, contact.normal), b.rotation);
    b.rotation = qSlerp(b.rotation, trimmed, 1 - Math.exp(-14 * dt));
    surfer.lean *= Math.exp(-5 * dt);
    surfer.grab *= Math.exp(-10 * dt);
    surfer.trick *= Math.exp(-10 * dt);
    surfer.crouch = lerp(surfer.crouch, 0.85, 1 - Math.exp(-6 * dt));
    surfer.pump *= Math.exp(-9 * dt);
    surfer.up = mix3(surfer.up, [0, 1, 0], 1 - Math.exp(-4 * dt));

    // Round the shoulder and let the spent crest run on past the tail.
    ocean.sea.advance += ocean.sea.speed * dt;
    const seaward = this.#heading < 0 ? -Math.PI : Math.PI;
    ocean.heading = lerp(this.#heading, seaward, smoothstep(0, 1.38, this.elapsed));
    ocean.speed = lerp(this.#speed, 2.7, smoothstep(0, 1.16, this.elapsed));
    ocean.x += Math.sin(ocean.heading) * ocean.speed * dt;
    ocean.z += Math.cos(ocean.heading) * ocean.speed * dt;
    ocean.effort = smoothstep(1, 1.38, this.elapsed) * 0.8;
    ocean.stroke += (3.9 + 2.1 * ocean.effort) * dt;
  }
}
