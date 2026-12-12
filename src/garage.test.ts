import { expect, it, vi } from 'vitest';
import { Garage, PATRON } from './garage.js';
import { createScore, summarise } from './scoring.js';

it('unlocks once per achievement, keeping the patron paint separate', () => {
  let patron = false;
  const garage = new Garage(() => patron);
  const result = summarise({ ...createScore(), roses: 1, drifts: 1 }, 200, 'time');
  expect(garage.equip(2)).toBe(false);
  expect(garage.award(result, 3, false)).toEqual(['Rosso','Azzurro','Mandarin']);
  expect(garage.award({...result, endedBy:'finish'}, 3, false)).toEqual(['Champion']);
  expect(garage.award({...result, endedBy:'finish'}, 0, true)).toEqual(['Ultraviolet']);
  expect(garage.equip(PATRON)).toBe(false);
  patron = true;
  expect(garage.equip(PATRON)).toBe(true);
  expect(garage.colour).toBe('#ffa4ad');
  patron = false;
  expect(garage.colour).toBeUndefined();
});

it('keeps unique medals across rides and unlocks Glacier on the tenth region only', () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key),
    setItem: (key: string, value: string) => values.set(key,value) });
  try {
    const result = summarise(createScore(), 100, 'time');
    new Garage(() => false).award(result, 0, false, [0,0,1,2,3,4,5,6,7,8,10,-1]);
    const garage = new Garage(() => false);
    expect(garage.medals.size).toBe(9);
    expect(garage.equip(PATRON - 1)).toBe(false);
    expect(garage.award(result,0,false,[8,9])).toEqual(['Glacier']);
    expect(garage.award(result,0,false,[9])).toEqual([]);
    expect(new Garage(() => false).equip(PATRON - 1)).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});
