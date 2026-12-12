# Hang On, Fren vehicle art

The game draws 461 poses from 30 WebP sheets. The source for all 27
models lives here as Blender Python. The 21 road vehicles each have a rear
view and independent left and right views at 2°, 4°, 6°, 9°, 12° and 16°.
That keeps lettering readable on either side of the road. The rival
scooter uses all 13 views at five lean angles. The player scooter and prehistoric cart each
have nine lean poses. The rider's hair uses a separate set of 17 poses.
The T. rex, raptor and mammoth each have eight frames per stride.
Two 32-frame wipeouts use the same scooter, rider, cart and passengers as
the race. The Blender script animates the models in three dimensions.

## Build the fleet

Run from the repository root with Blender 5.2.2 LTS, Node 22 or 24, the project's
npm dependencies and WebP's `cwebp` on the path. The game sheets were
rendered with Cycles on an M4 Max using Metal. The renderer falls back to
CPU on machines without Metal. Rendering is an offline step.

```sh
out="$(mktemp -d)"
blender -b --factory-startup --python-exit-code 1 -P tools/blender/render.py -- "$out" --projects --studio --samples 32
node tools/blender/pack.mjs "$out"
blender -b --factory-startup --python-exit-code 1 -P tools/blender/rollers.py -- "$out/rollers.ppm"
cwebp -lossless -m 6 "$out/rollers.ppm" -o public/art/stone-rollers.webp
npm test -- src/vehicle-art.test.ts
```

The example uses 32 samples throughout. The preview used 20 to 36
depending on the model. For a partial bake, use a fresh output directory,
append e.g. `--only car-continental stone-hero` to the Blender command
and run `node tools/blender/pack.mjs --partial "$out"`. This keeps the
existing frames and revisions for unchanged models. The packer accepts
several directories. The last directory containing a given model wins.

The packer writes `public/art/motor-*.webp`, `src/vehicle-frames.json` and
`src/vehicle-revisions.json`. The latter contains a short SHA-256 digest
per sheet so even a lettering change gets a fresh URL. Each frame records
left, top, width, height and the local x/y anchor point. Traffic uses the
rear axle contact point. A shifted lens keeps the camera looking along the
road. A low diffuser can project below the tyre contact line at close range.
Rider frames also store the crown position relative to the wheel so the
hair can swing independently of the scooter. Its own anchor is the crown.
The wipeout frames instead record the ground contact and lift, in pixels.
The renderer uses the seated pose for scale throughout the 1.1-second
sequence. A change to the rider or cart also needs a bake of
`hero-wipeout` or `caveman-wipeout`, respectively.

The renderer also measures each road vehicle at the ground plane and
writes the track, tread widths, wheelbase and pixel scale. To measure the
whole fleet again without rendering, use `--contacts-only` in an empty
output directory, then pack with `--partial`. The game projects these
values from `src/vehicle-contacts.json` with the same lens as the sprites.
The cart has a separate orthographic projection. The browser review checks
both the wheel pixels and the cached shadows at 1,115 contact points.

Rebuild the lossless roller map when the cart mesh, camera or steering
changes. Blender traces each pose from the same chase camera. The red
channel holds the axle and position across the tread, green holds the
angle around it and blue holds the fixed lighting. The last 64 rows hold
a seamless stone texture. The game turns the texture using distance and
the two wheel radii. The browser review checks all four wheels in each
pose at rest, after three centimetres and after one revolution per axle.

## Review in a browser

For a local preview, build into a separate directory. The optional studio
stills and Blender files stay out of the shipped client.

```sh
web="$(mktemp -d)"
npm run build -- --outDir "$web"
HOF_SHOTS_DIR="$web/review/shots" npm run test:championship
node tools/vehicle-review.mjs "$web/review"
cp "$out"/*-{quarter,rear,detail}.jpg "$web/review/studio/"
zip -qj "$web/review/vehicles.zip" "$out"/*.blend tools/blender/LICENSE-Winter-Grid.txt
node tools/art-gallery.mjs "$web"
npm run preview -- --outDir "$web" --host 127.0.0.1
```

Open `/review/#overview` to fit everything in one window. Gold outlines
identify original files and fallback graphics. Untick **Originals & fallbacks**
to hide these. Select a tile to zoom. Use the arrow keys to move between
views and Escape to close.

Open `/review/#studio` for the grid or choose Classics, City, Off-road
or 600B BC. Each column pairs two studio views with a staged pass using
the game renderer. The 600B BC cart shows DNI and Monkey from the front
and rear. Choose `/review/#studio-road` to compare the 21 traffic models
on the road. Select a vehicle to see the full frame.
Open `/review/#studio-action` to see DNI look into both turns, a staged
Fren pass, the rolling cart and both wipeouts at full speed and half speed. Reduced motion
shows stills. The staging script also checks collision and recovery in
the actual game on both tours.
Open `/review/#studio-detail` for the cockpit, DNI and Monkey, the police
car's `JED F3D` plate, sponsor and van decals. The staged shots fix the
camera, speed and traffic.
The championship shots capture a separate race with a simulated rider.

## Models and decals

- The Alder Valley Grid Response van adapts the proportions, fittings and
  **R3T 4RD** registration from The Winter Grid, revision `d8dccb4`,
  `src/expedition/van-body.mjs` and `world.mjs`. Its 600 Billion roundel
  comes from `assets/600-billion.webp` in the same project. See the
  [ForgeSworn MIT notice](LICENSE-Winter-Grid.txt).
- The Crypto Donkey decal on both sides and the right rear door comes from
  the [profile picture](https://image.nostr.build/c8edf4ae78887b6a99f0ebb96e617e6b0c05effacba9f1f857a11f4d235a0588.jpg)
  of `npub1mgvlrnf5hm9yf0n5mf9nqmvarhvxkc6remu5ec3vf8r0txqkuk7su0e7q2`.
  The verified kind 0 event
  `cc759b288fc33975278f36d0b789b40aeb34533b62272c2008763cbeefae848f`
  signs the picture URL. The local `crypto-donkey.jpg` has SHA-256
  `22034075a7adb1cd169862533a5ca3d0bb769043a35e0b3a1203c55d4ebe7a6f`.
  The artwork is packed into the model and baked into every road view.
  No live profile lookup is needed to draw the van.
- The anvil comes from `forgesworn/branding` revision `75ce9c0`,
  `forgesworn/svg/forgesworn-anvil-transparent-800.png`. The Formula car
  carries the anvil and **ForgeSworn.dev** on the rear wing and both
  sidepods. The 600 Billion roundels sit beside the sidepod lettering.
- The sports cars are original game models. Design references include
  the [Ferrari 488 GTB](https://www.ferrari.com/en-EN/auto/488-gtb)
  (`R0SE 21`), [Lamborghini Huracán EVO](https://www.lamborghini.com/en-en/history/huracan-evo)
  (`K1TH M00T`), [Bentley Continental GT](https://downloads.regulations.gov/NHTSA-2023-0022-0060/attachment_9.pdf#page=1)
  (`N1 NDY`) and [Mazda MX-5](https://uk.cdn.mazda.media/b9977fd220104fe3891822edce4a1b9c/688cb37ff3ea457aaad648b2e88d6bf1.pdf#page=16)
  (`AJ M4N`). The Continental and vintage saloon share British racing
  green (`#004225`), tinted windows and the `N1 NDY` registration.
  The Continental has a reflective yellow plate and the vintage car
  has silver lettering on black.
- AJ's cockpit uses [the supplied photograph](https://bitfest.uk/wp-content/uploads/2026/11/aj-1080.jpg)
  as a reference for her hair, jacket and spiral earrings. The driver and
  accessories are modelled in Blender. The game does not load the
  reference photograph.
