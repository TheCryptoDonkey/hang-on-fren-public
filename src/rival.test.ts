import { describe, expect, it } from 'vitest';
import { createRivalProgress, DUELS, resolveRivalResult, RIVAL_TOUR_FINISH_M, rivalGapM, rivalOffset, updateRival } from './rival.js';

describe('Fren rival tour', () => {
  it('runs a deterministic, bounded three-region race', () => {
    const a = createRivalProgress(88.9);
    const b = createRivalProgress(88.9);
    let playerM = 0;
    for (let i = 0; i < 60 * 180; i += 1) {
      playerM += 78 * (1 / 60);
      const frame = { dt: 1 / 60, playerDistanceM: playerM, maxSpeedMps: 88.9 };
      updateRival(a, frame);
      updateRival(b, frame);
    }
    expect(a).toEqual(b);
    expect(a.distanceM).toBe(RIVAL_TOUR_FINISH_M);
    expect(a.finishTimeS).not.toBeNull();
  });

  it('uses only bounded pace correction when either rider opens a gap', () => {
    const ahead = createRivalProgress(90);
    const behind = createRivalProgress(90);
    updateRival(ahead, { dt: 1, playerDistanceM: -500, maxSpeedMps: 90 });
    updateRival(behind, { dt: 1, playerDistanceM: 500, maxSpeedMps: 90 });
    expect(ahead.speedMps).toBeGreaterThan(90 * 0.58);
    expect(behind.speedMps).toBeLessThanOrEqual(90 * 0.91);
    expect(behind.speedMps).toBeGreaterThan(ahead.speedMps);
  });

  it('reports the gap and resolves wins without inventing a teleport', () => {
    const rival = createRivalProgress(80, 50);
    expect(rivalGapM(rival, 20)).toBe(30);
    rival.distanceM = RIVAL_TOUR_FINISH_M - 160;
    rival.speedMps = 80;
    const win = resolveRivalResult(rival, 150);
    expect(win.won).toBe(true);
    expect(win.deltaS).toBeCloseTo(2);
    rival.finishTimeS = 147.5;
    const loss = resolveRivalResult(rival, 150);
    expect(loss).toEqual({ won: false, deltaS: 2.5 });
  });
});

describe('championship riders', () => {
  it('gives Whale a straight-line advantage, Degen bursts and HODLer a stable pace and line', () => {
    const sample = (index: number, metres: number, curve = 0) => {
      const p = createRivalProgress(90, metres, DUELS[index]);
      updateRival(p, { dt: 1, playerDistanceM: p.distanceM, maxSpeedMps: 90, curve });
      return { speed: p.speedMps, x: rivalOffset(p) };
    };
    expect(sample(1, 240).speed).toBeGreaterThan(sample(1, 240, 8).speed + 12);
    expect(sample(2, 190).speed).toBeGreaterThan(sample(2, 580).speed + 12);
    expect(sample(3, 190).speed).toBe(sample(3, 580, 8).speed);
    const lines = (index: number) => {
      const samples = Array.from({ length: 30 }, (_, k) => sample(index, 100 * k).x);
      return Math.max(...samples) - Math.min(...samples);
    };
    expect(lines(3)).toBeLessThan(0.11);
    expect(lines(2)).toBeGreaterThan(1);
    expect(lines(4)).toBeGreaterThan(1);
    expect(new Set(DUELS.map(d => d.colour))).toHaveLength(5);
  });

  it('uses both finish times when riders cross during the same update', () => {
    const racer = createRivalProgress(90, 4199, DUELS[4], 444);
    updateRival(racer, { dt: 0.03, playerDistanceM: 42001, maxSpeedMps: 90 });
    expect(racer.distanceM).toBe(42000);
    expect(racer.finishTimeS).toBeGreaterThan(444);
    expect(racer.finishTimeS).toBeLessThan(444.03);
    expect(resolveRivalResult(racer, 444.001).won).toBe(true);
    expect(resolveRivalResult(racer, 444.025).won).toBe(false);
  });
});
