// The Grand Tour road book. Distances reset at each 4.2 km checkpoint.
// Each line is a sequence of [metres into the leg, target] pairs, eased from
// the previous target (initially zero). Separate profiles let a climb carry
// through several corners, or a long sweeper cross a crest without unwinding.
export type Profile = readonly [metres: number, target: number][];
export type RoadFeature = 'billion-bend' | 'blind-summit-west' | 'blind-summit-east';

interface Leg {
  curve: Profile; // positive turns right
  height: Profile; // metres above the checkpoint
  /** A single distance places a bridge deck, a pair marks both tunnel mouths. */
  overheads?: readonly ([bridgeM: number] | [entranceM: number, exitM: number])[];
  feature?: [name: RoadFeature, startM: number, endM: number];
}

export const GRAND_COURSE: readonly Leg[] = [
  // Amalfi Coast. Launch along the seafront, skim a headland then gather the
  // first rose on the level. A single long right teaches the drift. Stand up
  // through the cliff tunnel and race the rival out into daylight.
  {
    curve: [
      [460, 0], [580, -1.4], [740, 0], [1040, 0],
      [1220, 4], [1490, 5], [1750, 6.5], [1890, 6.5], [2080, 0],
      [2320, 0], [2400, -2], [2500, 0], [2960, 0],
      [3110, -5], [3260, -6.5], [3400, 4], [3520, 5], [3680, 0],
    ],
    height: [
      [460, 0], [740, 12], [1050, 12], [1700, 72], [2020, 56],
      [2330, 56], [2540, 30], [2960, 30], [3340, 60], [3720, 0],
    ],
    overheads: [[2080, 2310], [3520]],
  },
  // Tropico Bay. Trace the lagoon in two enormous arcs. The Billion Bend's
  // lazy left winds into a hairpin then flips directly into a long right.
  {
    curve: [
      [100, 0], [260, 4], [380, 5], [500, 0],
      [600, -2], [1120, -4], [1480, -6.5], [1540, -11], [1620, 6.5],
      [1980, 4], [2500, 2], [2600, 0],
      [2770, -5], [2900, -6], [3020, 4], [3120, 5], [3260, -4],
      [3390, -6.5], [3540, 3], [3790, 0],
    ],
    height: [[100, 0], [470, 15], [800, 0], [1530, 52], [2230, 0], [2950, 8], [3430, 20], [3790, 0]],
    overheads: [[460], [2720]],
    feature: ['billion-bend', 500, 2600],
  },
  // Alpine Pass. Climb through a snow shed to the roof of the tour. One
  // continuous descent, with ever shorter traverses down the valley wall.
  {
    curve: [
      [80, 0], [300, -5], [480, -8], [640, 5], [850, 6.5], [1030, 0],
      [1300, 0], [1460, -3], [1610, -10], [1720, -9], [1910, -2],
      [2040, 10], [2170, 9], [2350, 2], [2470, -11], [2560, -10],
      [2720, -2], [2840, 10], [2940, 9], [3060, 2], [3170, -11],
      [3260, -9], [3380, -2], [3480, 10], [3580, 8.5], [3780, 0],
    ],
    height: [[80, 0], [1430, 260], [3830, 0]],
    overheads: [[1040, 1280]],
  },
  // Desert Mesa. Climb a blind summit, drop left off the skyline, then
  // dive in and out of the canyon before the flat Taj Mahal approach.
  {
    curve: [
      [80, 0], [280, 5], [460, 7], [620, 0], [1080, 0],
      [1140, -11], [1340, -6.5], [1460, 0],
      [1640, 8.5], [1810, 2], [1910, 9], [2100, 0],
      [2300, 0], [2430, -5], [2630, -7], [2850, -3], [3040, 6],
      [3290, 4], [3450, -5], [3590, -4], [3750, 0],
    ],
    height: [
      [80, 0], [360, 28], [620, 0], [1080, 95], [1460, 0],
      [1880, -64], [2100, -48], [2310, -48], [2770, 58], [3130, -20], [3750, 0],
    ],
    overheads: [[410], [2110, 2290], [3230]],
    feature: ['blind-summit-west', 620, 1460],
  },
  // Neon City. Paired flyovers mark the interchanges. Square turns between
  // blocks lead into two illuminated expressway tunnels under the city.
  {
    curve: [
      [320, 0], [410, 8.5], [480, 8.5], [580, 0], [760, 0],
      [850, -9], [940, -9], [1040, 0], [1480, 0],
      [1590, -7], [1740, -7], [1850, 0], [2060, 0], [2150, 9], [2230, 9],
      [2330, 0], [2490, 0], [2600, -2], [2800, -2], [2930, 0],
      [3150, 0], [3260, 8.5], [3330, 8.5], [3450, 0], [3540, -6], [3750, 0],
    ],
    height: [[860, 0], [1080, -18], [1470, -18], [1700, 0], [2220, 0], [2430, -24], [2940, -24], [3190, 0]],
    overheads: [[170], [270], [1100, 1440], [1880], [2000], [2450, 2910], [3020], [3110]],
  },
  // Cherry Valley. Broad linked esses along the river, climbing on the
  // outsides of the meanders and crossing under bridges in the hollows.
  {
    curve: [
      [60, 0], [270, -4], [610, -6.5], [820, -3], [1060, 4],
      [1380, 6.5], [1630, 3], [1860, -4], [2170, -7], [2430, -3],
      [2670, 5], [2880, 7], [3040, 5], [3270, -6], [3490, -5], [3800, 0],
    ],
    height: [[60, 0], [510, 49], [920, -9], [1320, 54], [1730, -9], [2170, 45], [2550, -9], [3030, 62], [3800, 0]],
    overheads: [[920], [1730], [2550]],
  },
  // Autumn Forest. Short blind kinks over rolling ground. The second
  // summit drops right, then the tree line opens onto the lake.
  {
    curve: [
      [60, 0], [200, 5], [350, 2], [450, 9], [600, -6],
      [760, -4], [880, 7], [1010, -7], [1190, 0],
      [1370, 5], [1560, 8], [1730, -6], [1960, 0],
      [2190, -2], [2350, 0], [2410, 11], [2630, 4], [2760, 0],
      [2880, -8.5], [2960, -8.5], [3080, 6], [3180, 5], [3310, -9],
      [3430, -5], [3590, 4], [3770, 0],
    ],
    height: [
      [60, 0], [420, 51], [700, 6], [950, 46], [1190, -10], [1600, 54],
      [1960, 0], [2350, 82], [2760, 0], [3110, 44], [3380, -8], [3770, 0],
    ],
    feature: ['blind-summit-east', 1960, 2760],
  },
  // Salt Lake. Two drag strips across a dead-flat mirror. A quick dogleg
  // changes shore between them, then one long turn towards the mountain.
  {
    curve: [
      [1330, 0], [1450, 5], [1530, 5], [1700, -5], [1780, -5], [1900, 0],
      [3150, 0], [3350, 4], [3580, 5], [3800, 0],
    ],
    height: [],
  },
  // Volcano Road. Two runs of increasingly tight chicanes split by a
  // breather through the basalt. A downhill corkscrew spills onto the coast.
  {
    curve: [
      [100, 0], [300, -6.5], [440, -9], [540, 9], [620, 9], [720, -9],
      [820, -9], [940, 6.5], [1130, 4], [1290, 0], [1600, 0],
      [1740, 9.5], [1840, 9.5], [1940, -10], [2020, -10], [2120, 10],
      [2180, 10], [2280, -10], [2350, -10], [2480, 4], [2680, 5],
      [2840, -11], [2940, -10], [3060, 11], [3170, 10], [3280, -11],
      [3380, -10], [3520, 7], [3640, 6], [3840, 0],
    ],
    height: [[100, 0], [650, 78], [930, 42], [1290, 91], [1610, 91], [2190, 159], [2470, 106], [2780, 140], [3840, 0]],
    overheads: [[1330, 1570]],
  },
  // Golden Coast. An echo of the Amalfi right, a final double apex and
  // one last glimpse of the sea before the 760 m sprint to the tape.
  {
    curve: [
      [80, 0], [240, 4], [620, 6.5], [820, 6.5], [1010, -5], [1180, -7],
      [1370, 0], [1610, 0], [1760, -9], [1940, -3], [2110, -10],
      [2230, -8], [2440, 7], [2630, 5], [2830, -6.5], [3030, -4],
      [3220, 5], [3440, 0],
    ],
    height: [[80, 0], [780, 79], [1350, 34], [1630, 34], [2160, 89], [2730, 12], [3020, 49], [3440, 0]],
    overheads: [[1380, 1590], [3160]],
  },
];
