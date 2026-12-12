import { it, expect } from 'vitest';
import { PAD, PadInput, readButtons } from './gamepad.js';
import { layout, moveCursor } from './nameentry.js';

function pad(...keys: number[]) {
  return { connected: true, axes: [0, 0], buttons: Array.from({length: 16}, (_, i) => ({pressed: keys.includes(i)})) } as unknown as Gamepad;
}

it('fires a single edge, ignores launch brake and accepts a fresh brake press', () => {
  const input = new PadInput();
  expect(input.sample([null, pad(0)]) & PAD.accept).toBeTruthy();
  input.clearDrive();
  expect(input.sample([pad(0)])).toBe(0);
  expect(input.drive & PAD.brake).toBe(0);
  input.sample([pad(0, 14)]);
  expect(input.drive).toBe(PAD.left);
  input.sample([]);
  input.sample([pad(0)]);
  expect(input.drive & PAD.brake).toBeTruthy();
  expect(readButtons([pad(9, 12)])).toBe(PAD.start | PAD.up);
});

it('can reach every callsign key and wrap onto DONE on a pad', () => {
  const keys = layout(844, 390, 0.78).rects;
  const seen = new Set([keys.length - 1]);
  for (const i of seen) {
    for (const [x,y] of [[0,1],[1,0],[0,-1],[-1,0]]) seen.add(moveCursor(keys,i,x,y));
  }
  expect(seen.size).toBe(keys.length);
  expect(keys[moveCursor(keys, 9, 0, -1)].act).toBe('ok');
});

it('preserves small analogue corrections and reaches full lock in either direction', () => {
  const input = new PadInput();
  const steer = (x:number) => { input.sample([{ ...pad(), axes:[x,0] }]); return input.steer; };
  expect(steer(.11)).toBe(0);
  expect(steer(.21)).toBeGreaterThan(0);
  expect(steer(.5)).toBeLessThan(.5);
  expect(steer(-.5)).toBe(-steer(.5));
  expect(steer(1)).toBe(1);
  input.clearDrive();
  expect(steer(1)).toBe(0);
  steer(0);
  expect(steer(-1)).toBe(-1);
});
