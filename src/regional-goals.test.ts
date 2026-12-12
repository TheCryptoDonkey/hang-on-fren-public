import { describe, expect, it } from 'vitest';
import { flowLabel } from './flow.js';
import { goalMet, REGIONAL_GOALS } from './regional-goals.js';
import { createScore, type ScoreState } from './scoring.js';
import { LEVELS, STAGE_M, stageAt } from './stages.js';

// Start with a well-travelled rider so an accidental lifetime comparison
// cannot pass a later checkpoint with no new actions.
const before = Object.freeze({ ...createScore(), score: 28000, fuel: 9, drifts: 7,
  crashes: 3, roses: 4, nearMisses: 8, overtakes: 42, bestDriftS: 3.5 });
const finished = (delta: Partial<ScoreState>) => Object.freeze({ ...before, ...delta });

describe('Grand Tour regional medals', () => {
  it('matches all ten road names in sequence and fits the goal captions', () => {
    expect(REGIONAL_GOALS).toHaveLength(LEVELS);
    REGIONAL_GOALS.forEach(({ region, goal }, i) => {
      expect(region).toBe(stageAt(i * STAGE_M).name);
      expect(goal.length).toBeGreaterThan(0);
      expect(goal.length).toBeLessThanOrEqual(20);
    });
    expect(new Set(REGIONAL_GOALS.map(g => g.goal)).size).toBe(LEVELS);
  });

  it.each([
    [0, 'roses', 1], [1, 'drifts', 1], [3, 'fuel', 1],
    [4, 'overtakes', 5], [5, 'drifts', 2], [6, 'nearMisses', 1],
  ] as const)('counts only new actions on leg index %i', (index, field, target) => {
    const met = (n: number) => goalMet(index, before, finished({ [field]: before[field] + n }), 100, 42);
    expect(met(target - 1)).toBe(false);
    expect(met(target)).toBe(true);
    expect(met(target + 1)).toBe(true);
  });

  it('forgives earlier wipeouts but requires clean riding through the pass and the final overtakes', () => {
    const clean = finished({ overtakes: before.overtakes + 3 });
    const crash = finished({ ...clean, crashes: before.crashes + 1 });
    expect(goalMet(2, before, clean, 0, 70)).toBe(true);
    expect(goalMet(2, before, crash, 100, 41)).toBe(false);
    expect(goalMet(9, before, finished({ overtakes: before.overtakes + 2 }), 100, 41)).toBe(false);
    expect(goalMet(9, before, clean, 0, 70)).toBe(true);
    expect(goalMet(9, before, crash, 100, 41)).toBe(false);
  });

  it('uses the precise Salt Lake split and the Volcano Road peak including higher tiers', () => {
    const salt = (s: number) => goalMet(7, before, before, 100, s);
    expect(salt(49.999)).toBe(true);
    for (const s of [50, 51, 0, -1, NaN]) expect(salt(s)).toBe(false);
    const volcano = (peak: number) => goalMet(8, before, before, peak, 60);
    expect(flowLabel({ value: 45, peak: 45, hold: 0 })).toBe('HOT');
    expect(volcano(44.99)).toBe(false);
    expect(volcano(45)).toBe(true);
    expect(volcano(100)).toBe(true);
  });

  it('awards nothing outside the route', () => {
    for (const i of [-1, 0.5, LEVELS, NaN]) expect(goalMet(i, before, before, 100, 42)).toBe(false);
  });
});
