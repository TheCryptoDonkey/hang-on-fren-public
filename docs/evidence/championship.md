# Local championship checks

Checked on 12 December 2026. The preview used the working tree based on
`5fa781beeddd479d40f3b3da4c6779be2074b994` with Node 24.21.0. The web
build stamp is `20261212035510`. The entry script `index-BvfgmIF9.js` had
SHA-256 `109f7be879f5cfea6358c94dad6c03060822f8347e3fdcdbfd6e86c67e73081b`.

## Riding and controls

`npm run test:championship` drove the simulation with a virtual left stick
and accelerated clock in isolated Chromium. The test checks each intermediate
gate and finish, all five Grand Tour duel results, a local ghost retry and
an imported ghost race. The last of these remained unranked. All four main
rides reached victory. The captured run produced the following results.

| Ride | Distance | Gates | Time | Score |
| --- | ---: | ---: | ---: | ---: |
| Grand Tour | 42 km | 9 | 486 s | 254,271 |
| Daily Fren | 4.2 km | 0 | 46 s | 25,569 |
| 600B World Tour | 16.8 km | 3 | 194 s | 87,744 |
| 600B Years BC | 21 km | 4 | 267 s | 1,533,256 |

The Grand Tour rider passed the first car at 5 s, took a rose at 10 s,
got the drift hint at 14.3 s, slingshotted at 22.7 s and took petrol at
24.2 s. The browser test also exercised medals, paint, weekly standings,
the race card download, callsign entry and retry. It checked layouts at
320 × 568, 390 × 844, 568 × 320, 844 × 390 and 3840 × 2160.

In installed Chrome 158.0.8127.108 the built game started from the title,
loaded all 30 sheets over HTTP, and handled steer, brake, pause and resume
without page or frame errors. The development control object was absent.

The rival simulation ran 20 Grand Tours (840 km) across all difficulties
with swerves and changes of pace. The smallest rider centre separation
within four metres was 0.265 road half-widths. The minimum clearance beyond
the combined half-widths between a rival and traffic within 7.99 m was
0.035. These are world coordinates. The Riders gallery also shows staged
passes on each side using the in-game camera.

At the title, 25 seconds of inactivity started a silent demo. Keyboard,
touch and simulated controller input returned to the menu without starting
a race. The demo left storage unchanged. A second action started the ride.

## Artwork

The [Blender guide](../../tools/blender/README.md) gives the build and
review commands. The 30 sheets total 9,209,150 bytes. All 461 poses
decoded on both the modern and prehistoric tours. The studio stages
traffic for inspection and is separate from the timed rides above.

The browser checked tyre or roller pixels and the shadow immediately below
them at 1,115 projected contact points. These cover all 13 views of 21
traffic models and all nine lean poses of the prehistoric cart. The On road
tab shows all 21 vehicles using the game renderer.

Both British racing green Bentleys have tinted glass and `N1 NDY` plates,
checked in the rear and three-quarter renders. The close-ups include the
Continental, the police car (`JED F3D`) and DNI with Monkey.
The prehistoric rider is a stylised interpretation of the opening artwork.
His long hair, beard and satchel carry over to the cart, which also has a
`DNI 600` plate.

The Riders gallery plays the scooter tumble and the prehistoric cart
spin at race speed and half speed. The staging script forced a collision
on each ride, checked the crash count, captured the midpoint and verified
the return to play. The game uses 32 frames per wipeout, with dust,
stones or sparks emitted from measured points on the models.

The Chrome gallery loaded all 864 tiles at 1440 × 900 and 390 × 844 with
no missing or empty cards. Both overviews fitted the window. Hiding
originals and fallbacks left 745. Checked the viewer, keyboard navigation,
the eight studio tabs and the direct links. The downloaded ZIP matched the
local archive of 27 Blender projects and the Winter Grid licence. The
review material stays out of the web build.

## Adaptive rendering

Run `ADAPTIVE=1 REPS=1 DURATION=2500 node tools/perf/championship.mjs`.
The baseline samples used the Git revision above. A second run with
`BUILDS=current` measured the final fleet. Both runs used an Apple M1,
headless Chromium 156.0.8078.4 and software Canvas. Each scene warmed up
for 4.5 seconds before one 2.5 second sample. The script counts game
paints and keeps four vehicles in the ride or ten in the turbo drift.

| Viewport and scene | Baseline fps | Baseline buffer | Preview fps | Preview buffer | Preview p95 frame gap |
| --- | ---: | --- | ---: | --- | ---: |
| 844 × 390 at 2×, ride | 43.09 | 1182 × 546 | 56.06 | 1182 × 546 | 33.3 ms |
| 844 × 390 at 2×, turbo drift | 29.80 | 1182 × 546 | 55.69 | 1182 × 546 | 33.4 ms |
| 1920 × 1080, ride | 29.70 | 1138 × 640 | 58.40 | 1138 × 640 | 16.8 ms |
| 1920 × 1080, turbo drift | 25.88 | 1138 × 640 | 46.00 | 1138 × 640 | 33.4 ms |
| 3840 × 2160, ride | 38.11 | 1427 × 803 | 46.80 | 1427 × 803 | 33.4 ms |
| 3840 × 2160, turbo drift | 27.38 | 1199 × 674 | 50.20 | 1011 × 569 | 33.4 ms |

The governor can change resolution during a sample. Buffer sizes are the
final values. The short samples are sensitive to machine load and include
resolution changes. Physical phone, TV, controller and sustained native
4K performance remain unmeasured.

## Builds and service boundary

- `npm test -- --maxWorkers=4` passed 456 tests across 41 files.
- `npm run build`, `npm run build:server` and `npm run build:migrate`
  passed, including the client and server type checks.
- `npm run test:qr` decoded the expected raw and displayed payloads in
  six browser cases. A physical camera was outside this check.
- `node tools/claim-recovery-smoke.mjs` passed locally with a disposable
  journal, including restart, replay, separate boards and midnight rollover.
  The championship harness intercepted submissions and checked the bodies
  against the service parser. No live score or identity was published.
- `npm run build:napplet` produced art and vehicle packs of 6,136,620 and
  9,211,853 bytes. The packs plus 12 music beds totalled 33,024,729 bytes
  under the 32 MiB (33,554,432 byte) limit. `npm run test:napplet` passed six checks and skipped
  four manifest checks and one lifecycle check.
- A disposable local soyLI project passed `soyli check` with the
  `space-playback-6` profile. Artifact hash
  `3ca1be93f8841ed1e9df78d617a80fbfa1775ab6182ea890226a3390b5019e71`.
  `BROWSER_CHANNEL=chrome npm run test:napplet:play -- <preview-url>`
  exercised the actual soyLI iframe and asset bridge, all 30 vehicle sheets,
  music decoding, attract mode, wake, ride, steering and brake inputs, pause,
  resume and return to the title in all four modes. No napplet was published.

## Release and cart follow-up

The initial preview above preceded the [scoreboard v2 rollout](../deployment.md).
The checked API passed recovery against an isolated copy of the existing
journal. The live service retained the journal, signer and relay settings.
No historic scores were migrated. The [first deployment](https://github.com/TheCryptoDonkey/hang-on-fren-public/actions/runs/48928676372)
served revision `1b009523e94adee4bbbd9f800cf9e9a0d12cf0f4`.

The next local build, `20261212042001`, added a 72,712-byte lossless
roller map. In all nine steering poses the browser compared the cart
at rest, after 3 cm of travel and after a complete turn on each axle.
All four stones moved, returned to their original phase after their own
circumference and stayed still without travel. No pixels changed outside
the visible stone. The Riders gallery now shows this in slow motion.
Both staged passes remain in the screenshot collection.

All 457 unit tests passed, along with the four championship finishes,
the 1,115 contact checks and the two wipeouts. The layout checks now
include a 200 × 160 touch player. The rebuilt napplet uses 33,097,527
bytes of managed resources, with 456,905 bytes to spare. The same six
conformance checks passed and five were skipped.
