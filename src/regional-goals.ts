import { flowTier } from './flow.js';
import type { ScoreState } from './scoring.js';

interface Goal {
  readonly region: string;
  readonly goal: string;
}
type Check = (before: ScoreState, after: ScoreState, peakFlow: number, elapsedS: number) => boolean;

// Indexed in Grand Tour order. Judge completed legs from the two checkpoint
// snapshots. Only the opening rose is guaranteed, so later goals don't rely
// on the random treat draw. These medals never change the rider's score.
const legs: readonly (Goal & { met: Check })[] = [
  { region: 'AMALFI COAST', goal: 'Grab a rose',
    met: (a, b) => b.roses > a.roses },
  { region: 'TROPICO BAY', goal: 'Land a drift',
    met: (a, b) => b.drifts > a.drifts },
  { region: 'ALPINE PASS', goal: 'Avoid wipeouts',
    met: (a, b) => b.crashes === a.crashes },
  { region: 'DESERT MESA', goal: 'Grab a petrol can',
    met: (a, b) => b.fuel > a.fuel },
  { region: 'NEON CITY', goal: 'Pass 5 cars',
    met: (a, b) => b.overtakes - a.overtakes >= 5 },
  { region: 'CHERRY VALLEY', goal: 'Land 2 drifts',
    met: (a, b) => b.drifts - a.drifts >= 2 },
  { region: 'AUTUMN FOREST', goal: 'Get a near miss',
    met: (a, b) => b.nearMisses > a.nearMisses },
  { region: 'SALT LAKE', goal: 'Beat 50 seconds',
    met: (_a, _b, _peak, seconds) => seconds > 0 && seconds < 50 },
  { region: 'VOLCANO ROAD', goal: 'Reach HOT flow',
    met: (_a, _b, peak) => flowTier({ value: peak, peak, hold: 0 }) >= 2 },
  { region: 'GOLDEN COAST', goal: 'Pass 3, no wipeouts',
    met: (a, b) => b.overtakes - a.overtakes >= 3 && b.crashes === a.crashes },
];

export const REGIONAL_GOALS: readonly Goal[] = legs.map(({ region, goal }) => ({ region, goal }));

export function goalMet(index: number, before: ScoreState, after: ScoreState, peakFlow: number, elapsedS: number): boolean {
  return legs[index]?.met(before, after, peakFlow, elapsedS) ?? false;
}
