import { REGIONAL_GOALS } from './regional-goals.js';
import { kv } from './kv.js';
import type { RunSummary } from './scoring.js';

export const PAINTS = [
  { name: 'Riviera', colour: '#65e3bc', goal: 'Original Vespa' },
  { name: 'Rosso', colour: '#ff464b', goal: 'Pick up a rose' },
  { name: 'Azzurro', colour: '#438fff', goal: 'Land a drift' },
  { name: 'Mandarin', colour: '#ff912f', goal: 'Win a duel' },
  { name: 'Ultraviolet', colour: '#bb72ff', goal: 'Finish a Daily Fren' },
  { name: 'Champion', colour: '#ffdf50', goal: 'Win 3 of 5 duels and finish the Grand Tour' },
  { name: 'Glacier', colour: '#aff8ff', goal: 'Earn all 10 regional medals' },
  { name: 'Rose gold', colour: '#ffa4ad', goal: 'Patron finish · 24 hours' },
] as const;
const STORAGE_KEY = 'hangonfren:garage:v1';
export const PATRON = PAINTS.length - 1;

export function unlocks(summary: RunSummary, wins: number, daily: boolean): number[] {
  const finished = summary.endedBy === 'finish';
  return [summary.roses > 0, summary.drifts > 0, wins > 0, daily && finished, wins >= 3 && finished]
    .flatMap((met, i) => met ? [i + 1] : []);
}

export class Garage {
  private owned = new Set([0]);
  readonly medals = new Set<number>();
  selected = 0;
  ghost = true;
  constructor(private blessed: () => boolean) {
    try {
      const data = JSON.parse(kv.getItem(STORAGE_KEY) ?? '{}');
      if (Array.isArray(data.paint)) {
        for (const i of data.paint) if (Number.isInteger(i) && i > 0 && i < PATRON) this.owned.add(i);
      }
      if (Array.isArray(data.medals)) {
        for (const i of data.medals) if (Number.isInteger(i) && REGIONAL_GOALS[i]) this.medals.add(i);
      }
      if (this.has(data.selected)) this.selected = data.selected;
      this.ghost = data.ghost !== false;
    } catch { /* no storage */ }
  }
  has(i: number): boolean { return i === PATRON ? this.blessed() : this.owned.has(i); }
  equip(i: number): boolean {
    if (!this.has(i)) return false;
    this.selected = i;
    this.save();
    return true;
  }
  get colour(): string | undefined {
    return this.selected && this.has(this.selected) ? PAINTS[this.selected].colour : undefined;
  }
  award(summary: RunSummary, wins: number, daily: boolean, medals: readonly number[] = []): string[] {
    const previous = this.medals.size;
    for (const i of medals) if (Number.isInteger(i) && REGIONAL_GOALS[i]) this.medals.add(i);
    const paints = unlocks(summary, wins, daily);
    if (this.medals.size === REGIONAL_GOALS.length) paints.push(PATRON - 1);
    const earned = paints.filter(i => !this.has(i));
    for (const i of earned) this.owned.add(i);
    if (earned.length || this.medals.size !== previous) this.save();
    return earned.map(i => PAINTS[i].name);
  }
  toggleGhost(): void { this.ghost = !this.ghost; this.save(); }
  private save(): void {
    try {
      kv.setItem(STORAGE_KEY, JSON.stringify({ selected: this.selected, paint: [...this.owned], medals: [...this.medals], ghost: this.ghost }));
    } catch { /* session only */ }
  }
}
