import { RIDER_FWD, UNITS_PER_M } from './road.js';
import { makeRng } from './util.js';
import type { Pickup, PickupKind } from './world.js';
import type { Race } from './competition.js';

// Daily items are placed by road distance, never by elapsed time. Taking
// a turbo, braking or crashing cannot change what the next rider encounters.
export function openingPickups(race: Race): Pickup[] {
  if (race.tour !== 'grand') return [];
  const rng = makeRng(race.seed ^ 0x524f5345);
  const item = (metres: number, offset: number, kind: PickupKind): Pickup =>
    ({z: metres * UNITS_PER_M + RIDER_FWD, offset, kind, taken: false, bob: rng() * Math.PI * 2});
  const items = [item(825, -.15, 'rose')];
  if (race.day) {
    const lane = () => (Math.floor(rng() * 3) - 1) * .48;
    items.push(item(1540, lane(), 'petrol'), item(2040, lane(), 'shield'), item(2520, lane(), 'rose'),
      item(3020, lane(), 'petrol'), item(3640, lane(), 'rose'));
  }
  return items;
}
