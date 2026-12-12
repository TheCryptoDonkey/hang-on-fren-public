import { expect,it } from 'vitest';
import { dailyRace } from './competition.js';
import { openingPickups } from './race-pickups.js';

it('replays the daily field and keeps the opener unique to the championship road', () => {
  const today = dailyRace(1731000000000);
  const drops = openingPickups(today);
  expect(drops).toEqual(openingPickups(today));
  expect(drops).not.toEqual(openingPickups(dailyRace(1731086400000)));
  expect(drops.map(p => p.kind)).toEqual(['rose','petrol','shield','rose','petrol','rose']);
  expect(openingPickups({...today,day:undefined})).toEqual(drops.slice(0,1));
  expect(openingPickups({...today,day:undefined,tour:'stone'})).toEqual([]);
});
