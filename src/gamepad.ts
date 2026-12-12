// One sample per display frame. Edge detection belongs above the 240 Hz
// simulation so a held button never advances two successive screens.
export const PAD = {
  left: 1, right: 2, up: 4, down: 8, accept: 16, back: 32, garage: 64,
  boards: 128, start: 256, brake: 512, prev: 1024, next: 2048, select: 4096,
} as const;

export function readButtons(pads: readonly (Gamepad | null)[]): number {
  let held = 0;
  for (const pad of pads) {
    if (!pad?.connected) continue;
    const x = pad.axes[0] ?? 0;
    const y = pad.axes[1] ?? 0;
    const down = (i: number) => pad.buttons[i]?.pressed;
    if (x < -0.3 || down(14)) held |= PAD.left;
    if (x > 0.3 || down(15)) held |= PAD.right;
    if (y < -0.45 || down(12)) held |= PAD.up;
    if (y > 0.45 || down(13)) held |= PAD.down;
    if (down(0)) held |= PAD.accept;
    if (down(1)) held |= PAD.back;
    if (down(2)) held |= PAD.garage;
    if (down(3)) held |= PAD.boards;
    if (down(4)) held |= PAD.prev;
    if (down(5)) held |= PAD.next;
    if (down(8)) held |= PAD.select;
    if (down(9)) held |= PAD.start;
    if (down(0) || down(2) || down(6) || down(7)) held |= PAD.brake;
  }
  return held;
}

/** Radial centre slack for worn sticks, then full scale by 95% travel.
 * Small corrections stay fine while the d-pad always gives full lock. */
export function stickSteer(x: number): number {
  const magnitude = Math.min(1, Math.max(0, (Math.abs(x) - 0.12) / 0.83));
  return magnitude ? Math.sign(x) * magnitude * (.65 + .35 * magnitude) : 0;
}

export class PadInput {
  steer = 0;
  private blockStick = false;
  held = 0;
  private releaseMask = 0;
  sample(pads: readonly (Gamepad | null)[]): number {
    const next = readButtons(pads);
    let axis = 0;
    for (const pad of pads) {
      if (!pad?.connected) continue;
      const digital = Number(!!pad.buttons[15]?.pressed) - Number(!!pad.buttons[14]?.pressed);
      const steer = digital || stickSteer(pad.axes[0] ?? 0);
      if (Math.abs(steer) > Math.abs(axis)) axis = steer;
    }
    if (!axis) this.blockStick = false;
    this.steer = this.blockStick ? 0 : axis;
    const pressed = next & ~this.held;
    this.releaseMask &= next;
    this.held = next;
    return pressed;
  }
  get drive(): number { return this.held & ~this.releaseMask; }
  // A player holding A to begin should launch at full throttle.
  clearDrive(): void { this.releaseMask = this.held; this.blockStick = !!this.steer; this.steer = 0; }
}
