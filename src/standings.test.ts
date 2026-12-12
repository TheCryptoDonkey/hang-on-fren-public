import { expect, it } from 'vitest';
import { standings, mondayUtc, type BoardEntry } from './standings.js';
const row: BoardEntry = { pubkey: 'a', score: 42, at: 1, name: 'Fren', distanceM: 4200, tour:'daily', day:'2026-12-12' };

it('separates tours and counts each best once across relays and UTC day boundaries', () => {
  const entries: BoardEntry[] = [row, row, {...row, score: 90}, {...row, day:'2026-12-07'}, {...row, day:'2026-12-06'},
    {...row, pubkey:'b', score:107}, {...row, day:'2026-12-13'}, {...row, tour:'world'}, {...row, score: 99, tour:'grand'}];
  const scores = (id: Parameters<typeof standings>[1]) => standings(entries,id,'2026-12-12').map(s=>s.score);
  expect(scores('daily')).toEqual([107,90]);
  expect(scores('weekly')).toEqual([132,107]);
  expect(scores('grand')).toEqual([99]);
  expect(scores('world')).toEqual([42]);
  expect(scores('stone')).toEqual([]);
  expect(mondayUtc('2027-01-03')).toBe('2026-12-28');
  expect(mondayUtc('2027-01-04')).toBe('2027-01-04');
});
