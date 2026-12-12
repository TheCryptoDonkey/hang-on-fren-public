// A ghost is just a drawing at an elapsed simulation time. It never feeds
// physics, collisions or the score service. Keep the full sample rate locally,
// and simplify the line only when someone chooses to send a link.
import type { RunSummary } from './scoring.js';
import type { Race } from './competition.js';
import { clamp, lerp } from './util.js';

/** Fade only the replay as its recorded line approaches a real road user.
 * Keep the HUD delta and the original timing even when it is invisible. */
export function ghostVisibility(distanceM: number, lateral: number, clearance: number): number {
  const fade = Math.max((Math.abs(distanceM)-3)/7, (Math.abs(lateral)-clearance)/.16);
  const t = clamp(fade,0,1);
  return t*t*(3-2*t);
}

const HZ = 5;
const MAX_SECONDS = 3600;
const START = { tick: 0, distanceM: 0, x: 0, lean: 0 };
type Frame = typeof START;
export interface Ghost {
  race: Race;
  score: number;
  distanceM: number;
  durationS: number;
  frames: readonly Frame[];
}

export class GhostRecorder {
  private frames: Frame[] = [START];
  private time = 0;
  private x = 0;
  private lean = 0;

  /** Call after addDistance, on the same clock as the score. No allocations
   *  on the 235 out of 240 steps each second that don't need a sample. */
  sample(time: number, distanceM: number, x: number, lean: number): void {
    this.time = time;
    this.x = x;
    this.lean = lean;
    const tick = this.frames.length;
    if (time * HZ + 1e-6 < tick || time > MAX_SECONDS) return;
    this.frames.push({ tick, distanceM: Math.round(distanceM), x, lean });
  }

  finish(race: Race, summary: RunSummary): Ghost | null {
    if (!(this.time > 0 && this.time <= MAX_SECONDS) || summary.distanceM <= 0) return null;
    // RunSummary rounds to whole seconds. Keep the actual finish instant to
    // avoid stretching the final metres or cutting off the last corner.
    const durationS = Math.round(this.time * 1000) / 1000;
    const tick = Math.ceil(durationS * HZ);
    const frames = this.frames.slice(0, tick);
    const { distanceM, score } = summary;
    frames.push({ tick, distanceM, x: this.x, lean: this.lean });
    return { race, score, distanceM, durationS, frames };
  }
}

function frameTime(ghost: Ghost, i: number): number {
  return i === ghost.frames.length - 1 ? ghost.durationS : ghost.frames[i].tick / HZ;
}

export function ghostAt(ghost: Ghost | null, time: number, playerM: number) {
  if (!ghost || time < 0 || time > ghost.durationS) return;
  const frames = ghost.frames;
  let a = 0;
  let b = frames.length - 1;
  while (b - a > 1) {
    const mid = (a + b) >> 1;
    if (frames[mid].tick <= time * HZ) a = mid;
    else b = mid;
  }
  const start = frameTime(ghost, a);
  const t = (time - start) / (frameTime(ghost, b) - start);
  return {
    distanceM: lerp(frames[a].distanceM, frames[b].distanceM, t) - playerM,
    x: lerp(frames[a].x, frames[b].x, t),
    lean: lerp(frames[a].lean, frames[b].lean, t),
  };
}

// Four URL-safe characters per point: elapsed ticks (6 bits), metres since
// the previous point (9), lateral position (6) and lean (3). Always use
// absolute recorded odometer readings when forming deltas, so rounding never
// accumulates, even after an entire grand tour.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const X_SCALE = 31 / 2.4;

function fits(a: Frame, b: Frame): boolean {
  return b.tick - a.tick <= 63 && b.distanceM - a.distanceM <= 511;
}

/** Spend the link budget first on mandatory waypoints, then on the largest
 *  remaining interpolation errors. A flat-out straight usually needs only
 *  its endpoints. Braking, changing lanes and leaning into a bend add detail. */
function waypoints(ghost: Ghost, budget: number): readonly Frame[] {
  const frames = ghost.frames;
  if (frames.length - 1 <= budget) return frames;
  function segment(a: number, b: number) {
    const left = frames[a];
    const right = frames[b];
    const start = frameTime(ghost, a);
    const span = frameTime(ghost, b) - start;
    let error = 0;
    let split = a;
    for (let i = a + 1; i < b; i++) {
      const t = (frameTime(ghost, i) - start) / span;
      const point = frames[i];
      // Relative weights: 1 metre on the road, 0.1 lane offset or 1/3 lean.
      const diff = Math.max(
        Math.abs(lerp(left.distanceM, right.distanceM, t) - point.distanceM),
        Math.abs(lerp(left.x, right.x, t) - point.x) * 10,
        Math.abs(lerp(left.lean, right.lean, t) - point.lean) * 3,
      );
      if (diff > error) { error = diff; split = i; }
    }
    return { a, b, error, split };
  }
  const parts: ReturnType<typeof segment>[] = [];
  for (let a = 0; a < frames.length - 1;) {
    let b = a + 1;
    while (b + 1 < frames.length && fits(frames[a], frames[b + 1])) b++;
    parts.push(segment(a, b));
    a = b;
  }
  while (parts.length < budget) {
    let worst = 0;
    for (let i = 1; i < parts.length; i++) if (parts[i].error > parts[worst].error) worst = i;
    const { a, b, error, split } = parts[worst];
    if (error < 0.5) break;
    parts.splice(worst, 1, segment(a, split), segment(split, b));
  }
  return [START, ...parts.map(p => frames[p.b])];
}

export function packFrames(ghost: Ghost, budget = Infinity): string {
  const frames = waypoints(ghost, budget);
  if (frames.length - 1 > budget) throw new Error('Run too long for link');
  let result = '';
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    if (!fits(a, b) || b.distanceM < a.distanceM || b.tick <= a.tick) throw new Error('Invalid replay');
    const metres = b.distanceM - a.distanceM;
    const x = Math.round(clamp(b.x, -2.4, 2.4) * X_SCALE) + 31;
    const lean = Math.round(clamp(b.lean, -1, 1) * 3) + 3;
    result += ALPHABET[b.tick - a.tick] + ALPHABET[metres >> 3]
      + ALPHABET[((metres & 7) << 3) | lean] + ALPHABET[x];
  }
  return result;
}

export function unpackFrames(data: string, durationS: number, distanceM: number): Frame[] | null {
  if (typeof data !== 'string' || !data.length || data.length % 4 || data.length > MAX_SECONDS * HZ * 4
    || !Number.isFinite(durationS) || durationS <= 0 || durationS > MAX_SECONDS || !/^[\w-]+$/.test(data)) return null;
  const frames = [START];
  let tick = 0;
  let distance = 0;
  for (let i = 0; i < data.length; i += 4) {
    const dt = ALPHABET.indexOf(data[i]);
    const packed = ALPHABET.indexOf(data[i + 2]);
    const metres = (ALPHABET.indexOf(data[i + 1]) << 3) | (packed >> 3);
    const lean = packed & 7;
    const x = ALPHABET.indexOf(data[i + 3]);
    // Even with every boost stacked a rider covers < 40 m per 200 ms.
    // Allow for metre and millisecond rounding on the partial last step.
    const elapsed = i + 4 === data.length ? durationS - tick / HZ : dt / HZ;
    if (!dt || metres > elapsed * 200 + 1.2 || lean > 6 || x > 62) return null;
    tick += dt;
    distance += metres;
    frames.push({ tick, distanceM: distance, x: (x - 31) / X_SCALE, lean: (lean - 3) / 3 });
  }
  return tick === Math.ceil(durationS * HZ) && distance === distanceM ? frames : null;
}
