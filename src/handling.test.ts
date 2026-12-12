import { describe, expect, it } from 'vitest';
import { createFlick, updateFlick } from './flick.js';
import { PAD, PadInput } from './gamepad.js';
import { KeyboardDriveState } from './keyboard-drive.js';
import {
  buildStoneTrack, buildTrack, createPlayer, driftIntent, findSegment, releaseSteer,
  UNITS_PER_M, updatePlayer, type Track,
} from './road.js';

const grand = buildTrack();
const DT = 1 / 240;

function controller(axis: number, ...buttons: number[]): Gamepad {
  return {
    connected: true, axes: [axis, 0],
    buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: buttons.includes(i) })),
  } as unknown as Gamepad;
}

// One input sample per display frame. Physics and the flick gesture share
// the same 240 Hz clock, even if the screen shows only one in eight steps.
function ride(track: Track = grand) {
  const player = createPlayer();
  player.speed = player.maxSpeed;
  const pad = new PadInput();
  const flick = createFlick();
  let previous = 0;
  let widest = 0;
  let slid = false;
  function drive(steer: number, ticks: number, brake = false) {
    releaseSteer(player, previous, steer);
    previous = steer;
    const input = { left: steer < 0, right: steer > 0, magnitude: Math.abs(steer), throttle: !brake, brake, flick: 0 };
    for (let step = 0; step < ticks; step++) {
      input.flick = updateFlick(flick, driftIntent(steer), DT);
      updatePlayer(player, track, input, DT);
      widest = Math.max(widest, Math.abs(player.x));
      slid ||= player.drifting || player.spinOut;
    }
  }
  function sample(gamepad: Gamepad | null, ticks: number) {
    pad.sample([gamepad]);
    drive(pad.steer, ticks, !!(pad.drive & PAD.brake));
  }
  return { player, drive, sample, get widest() { return widest; }, get slid() { return slid; } };
}

describe('steering across control sources', () => {
  it.each([30, 60, 120, 240])('keeps full lock, small corrections and release consistent at %i Hz', hz => {
    const keys = new KeyboardDriveState();
    const keyboard = ride();
    const button = ride();
    const stick = ride();
    const dpad = ride();
    const fine = ride();
    keys.press('ArrowRight');
    const ticks = 240 / hz;
    function advance(held: boolean, frames: number) {
      for (let i = 0; i < frames; i++) {
        keyboard.drive(keys.direction(), ticks);
        button.drive(held ? 1 : 0, ticks); // touch button contract
        stick.sample(controller(held ? 1 : 0), ticks);
        dpad.sample(held ? controller(-0.5, 15) : null, ticks);
        fine.sample(controller(held ? 0.25 : 0), ticks);
      }
    }
    advance(true, hz / 5);
    const atRelease = keyboard.player.x;
    expect(atRelease).toBeGreaterThan(0.18);
    expect(fine.player.x).toBeGreaterThan(0);
    expect(fine.player.x).toBeLessThan(atRelease * 0.2);
    keys.release('ArrowRight');
    advance(false, hz);
    for (const { player } of [keyboard, button, stick, dpad]) {
      expect(player.x).toBeCloseTo(keyboard.player.x, 8);
      expect(player.x - atRelease).toBeGreaterThan(0.03);
      expect(player.x - atRelease).toBeLessThan(0.1);
      expect(Math.abs(player.vx)).toBeLessThan(0.01);
    }
  });

  it('preserves corner forces, direct reversals and a live slide on release', () => {
    const player = createPlayer();
    player.vx = -1;
    releaseSteer(player, 1, 0);
    expect(player.vx).toBe(-1);
    releaseSteer(player, -1, 1);
    expect(player.vx).toBe(-1);
    player.drifting = true;
    releaseSteer(player, -1, 0);
    expect(player.vx).toBe(-1);
  });

  it('rejects small oscillations and gentle brake corrections while accepting deliberate counter-flicks', () => {
    for (const axis of [0.2, -0.2, 1, -1]) {
      const { player, sample } = ride();
      sample(controller(axis), 48);
      sample(controller(-axis), 24);
      sample(controller(axis), 1);
      expect(player.drifting).toBe(Math.abs(axis) === 1);
      if (player.drifting) expect(player.driftDir).toBe(axis);
    }
    const { player, sample } = ride();
    sample(controller(0.35, 6), 24);
    expect(player.speed).toBeLessThan(player.maxSpeed);
    expect(player.drifting).toBe(false);
  });

  it('holds a brake drift with partial lock, tightens under countersteer and catches on release', () => {
    const { player, sample } = ride();
    player.z = 1770 * UNITS_PER_M; // sustained right turn in Amalfi
    player.x = -0.85;
    sample(controller(0.75, 7), 24);
    expect(player.driftDir).toBe(1);
    sample(controller(0.4), 96);
    const wide = player.yaw;
    expect(wide).toBeGreaterThan(0.4);
    sample(controller(-0.45), 72);
    expect(player.drifting).toBe(true);
    expect(player.yaw).toBeLessThan(wide);
    expect(player.yaw).toBeGreaterThan(0);
    sample(controller(0), 72);
    expect(player.drifting).toBe(false);
    expect(player.slip).toBe(0);
    expect(player.offRoad).toBe(false);
  });
});

it('can hold a line around both authored roads with five digital or analogue corrections a second', () => {
  // A handling check in clear traffic. The rider looks at the present bend
  // and lateral position only, without knowledge of the road ahead.
  for (const track of [grand, buildStoneTrack()]) {
    const stick = ride(track);
    const button = ride(track);
    const ticks = 48;
    const steps = Math.ceil(track.length / (stick.player.maxSpeed * ticks * DT));
    for (let i = 0; i < steps; i++) {
      const bend = findSegment(track, stick.player.z).curve;
      const axis = 0.1 * Math.sign(bend) + bend * 0.034 - stick.player.x * 0.9 - stick.player.vx * 0.2;
      stick.sample(controller(axis), ticks);
      // Full left/right buttons need space for an entire 200 ms press.
      const correction = findSegment(track, button.player.z).curve * 0.04 - button.player.x * 1.3 - button.player.vx * 0.12;
      button.drive(Math.abs(correction) < 0.33 ? 0 : Math.sign(correction), ticks);
    }
    for (const rider of [stick, button]) {
      expect(rider.widest).toBeLessThan(0.5);
      expect(rider.slid).toBe(false);
      expect(rider.player.speed).toBe(rider.player.maxSpeed);
      expect(rider.player.z).toBeLessThan(rider.player.maxSpeed * ticks * DT);
    }
  }
});
