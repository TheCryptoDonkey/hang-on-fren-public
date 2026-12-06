const FAST_TICK_MS = 10;
const SLOW_TICK_MS = 13.5;
const CONFIRM_FRAMES = 6;
const MIN_PAINT_GAP_MS = 12;

/** Paint on every 60/90 Hz tick, and pace faster displays to reduce heat. */
export class MobileRenderPacer {
  private lastPaintAt = -Infinity;
  private limited = false;
  private confirmation = 0;

  shouldPaint(now: number, frameMs: number): boolean {
    if (frameMs > 0 && frameMs < SLOW_TICK_MS) {
      const fast = frameMs < FAST_TICK_MS;
      if (fast === this.limited) this.confirmation = 0;
      else if (++this.confirmation >= CONFIRM_FRAMES) {
        this.limited = fast;
        this.confirmation = 0;
      }
    } else if (!this.limited || frameMs > 250) {
      // A missed fast tick can take 16.7 ms. Keep the cap through those
      // misses. At 60 Hz the cap already allows every callback to paint.
      this.confirmation = 0;
    }

    if (this.limited && now - this.lastPaintAt < MIN_PAINT_GAP_MS) return false;
    this.lastPaintAt = now;
    return true;
  }
}
