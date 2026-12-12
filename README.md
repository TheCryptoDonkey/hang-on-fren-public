# Hang On, Fren

[Play Hang On, Fren](https://hang-on-fren.playechoseven.com/) in a browser.
Race a Vespa from the Amalfi Coast to the Golden Coast, take on five rivals
or chase a friend's ghost. The game uses TypeScript, Vite and Canvas 2D.

## Choose your ride

| Ride | Distance | Challenge |
| --- | --- | --- |
| Grand Tour | 42 km | Ten distinct regions, from Alpine switchbacks to Neon City tunnels and volcanic chicanes. Beat at least three of Fren, Whale, Degen, HODLer and Donkey **and finish** to win the championship. |
| 600B World Tour | 16.8 km | Ride from Manchester through Prague and Mallorca to the Taj Mahal rose garden. |
| 600B Years BC | 21 km | Dodge prehistoric traffic and outrun the eruption across five eras. |
| Daily Fren | 4.2 km | Race the Amalfi opener on Classic without rivals. Everyone gets the same traffic and pickup seed, renewed at midnight UTC. |

Choose Cruise, Classic or Degen for the three longer tours. In the Garage,
check the ten Grand Tour medal goals, equip unlocked paint or toggle your
personal best ghost.

Leave the main menu idle for 25 seconds to watch a silent demonstration
of the selected ride. Press a key, use the controller or tap to return.
It respects reduced motion and leaves your scores and saves alone.

The five Grand Tour rivals look through bends and brake for traffic.
They leave passing room and hold their side when you draw level.
Replay ghosts fade near riders and cars so you can see the road ahead.

## Controls

| Action | Keyboard | Gamepad |
| --- | --- | --- |
| Choose tour | ↑ ↓ or T | Up or down |
| Choose difficulty | ← → or A D | Left or right |
| Ride or retry | Enter or Space | A |
| Steer | ← → or A D | Left stick or D-pad |
| Brake | ↓, S or Space | A or either trigger |
| Pause or resume | Esc | Start |
| Garage / Standings | G / L | X / Y |

On touchscreens, tap the menu buttons, steer with the arrows, brake with
**SLOW** and pause with **Ⅱ**. On the title screen, press H for Riding School
or N for Nostr sign-in on the web. Press Q while paused to quit. After entering
a callsign, press Enter to confirm. From results, R retries and Esc returns to
the tours.

Throttle is automatic. Petrol adds 21 seconds and roses give turbo. Slip in
behind traffic, then pull out when the gauge lights up for a slingshot.
Brake into a bend or flick out and back to drift. Countersteer to tighten
the line and release to bank the points. Chain clean passes, near misses,
pickups and slingshots for up to 2× action points.

Press `+` twice quickly to skip to the next gate or finish. Skipped metres
earn no points. The whole ride becomes **Practice**, with no standings entry,
personal best, unlocks, medals, sharing or public score submission.

## Standings and privacy

- **Local** shows this device's top five rides for the selected tour or daily
  date. **Archive** keeps the original mixed board. Personal records and
  ghosts are stored by tour and difficulty, or by day for Daily Fren.
- **My week** adds your local Daily Fren bests since Monday UTC. On the web,
  **Gamestr** shows each rider's best for the tour or day. **Cup** sums each
  rider's best published Daily Fren score per day since Monday UTC. Both
  online views depend on what the relays return and may be incomplete.
- The web game automatically tries to submit positive ranked scores to the
  same-origin claim service, including guest scores. Published results link
  your callsign and ride statistics to your guest or signed-in Nostr public
  key. Creating or renaming a guest also sends a public profile to relays.
  Retry a pending personal claim with the same account. Removing a local
  receipt leaves any published score in place.

Ghosts stay on your device until you choose **Race a Fren**. The web link
contains your name, ride settings, score, distance, duration and sampled
riding line and lean. It includes your Nostr public key if signed in. It omits
guest keys and sign-in credentials. Anyone with the link can read or forward
it. Ghosts are unverified and cannot collide with you. Riding against an
imported ghost is a friendly match with no rankings, personal records or
unlocks. **Race card** shares or downloads a PNG of your name and result,
including after a friendly match.

## Development and checks

Use Node.js 22. Run `npm ci` and `npm run dev` for the local web client.
Install Chromium once with `npx playwright install chromium` for browser checks.

```sh
npm test
npm run build
npm run test:championship
npm run test:qr
npm run build:server
node tools/claim-recovery-smoke.mjs
```

The championship check runs all four rides in Chromium with an accelerated
clock, simulated gamepad and isolated network. The QR check uses the built
client. Claim recovery uses the compiled server, disposable keys and a local
relay. For an optional same-machine comparison with Git revision `5fa781b`,
run `ADAPTIVE=1 REPS=1 node tools/perf/championship.mjs`.

## Support

[Support the ride](https://hang-on-fren.playechoseven.com/support.html)
via Lightning (`profusemeat89@walletofsatoshi.com`),
[Geyser](https://geyser.fund/project/forgesworn?hero=geyserannually1) or
[Ko-fi](https://ko-fi.com/brays). Self-confirming support unlocks Rose Gold
paint for 24 hours. It has no effect on handling, time or scores.

## Deployment

See the [deployment guide](docs/deployment.md) for the checked custom-domain
client, the separate score API rollout and the static GitHub Pages build.
[game.json](game.json) supplies the phone controller profile and publisher
metadata for the [Gamestr listing](docs/gamestr-listing.md).

## Napplet edition

The [NIP-5D](https://github.com/nostr-protocol/nips/pull/2303) napplet for
shells such as [napplet.soy](https://napplet.soy) includes all four rides,
the Garage and local standings. Riders play as guests. The shell's storage
NAP holds saved state. Nostr sign-in, public claims and boards, phone pairing,
challenge links and race card sharing are web-only.

```sh
npm run build:napplet   # dist-napplet/index.html + dist-napplet-assets/
npm run test:napplet    # conformance checks in headless Chromium
```

`vite.napplet.config.ts` selects the shell adapters in `src/napplet/`. The
playable HTML contains all the graphics, Blender sheets and effects. This
keeps the large packs out of the host's resource decoder. The napplet
queues stereo AAC tracks one at a time and prioritises the active stage.
The first bars of Amalfi, Manchester and Dawn are in the game itself.
They loop if a download stalls. When the full track arrives, Web Audio
continues from the current position. Daily shares Amalfi with Grand.
The public frame disables HTML audio. The website still streams music
through its media elements.
The build checks the 10 MiB limit per resource and 32 MiB across all managed
assets. The shell fetches music from Blossom by SHA-256. A slow active
track can retry through the same shell's HTTPS resource service on
`blossom.napplet.soy`. The game checks that response against the pinned
SHA-256 before playback. Install `ffmpeg`
to build music or set `HOF_NAPPLET_MUSIC=none`.

Keep a dedicated `soyli new` project at `../hang-on-fren-napplet` or set
`HOF_NAPPLET_PROJECT`. soyLI publishes the entire project Git tree.
`npm run napplet:release` builds, copies the files there and runs `soyli check`.
For the existing Hang On, Fren listing, run the following from this game
repository. The commit belongs to the separate napplet project.

```sh
HOF_NAPPLET_BASE=86054b2e53bb49e347ebcbeb2443bf996281fd6f npm run napplet:release
```

The base reuses the published soundtrack. Omit it for a new project or
when evaluating fresh audio masters. When replacing a starting track,
cut its matching `public/sfx/opening-<track>.m4a` from the finished AAC
with `ffmpeg -i <track> -t <seconds> -vn -c:a copy -map_metadata -1 -movflags +faststart <output>`.
The current cuts run for 7.22, 7.29 and 9.62 seconds respectively.
The existing publisher's `hof-art.mjs`
rebuilds the HTML from `game.html.br` and `art.json`. Keep this game
checkout alongside it or set `HOF_GAME_PROJECT` in the build environment.
Commit the artwork before syncing. The publisher reads that revision and
verifies the combined pack against its SHA-256. A standalone project
receives the complete HTML directly.

Check the 25 MiB HTML limit and the two separate 40 MiB budgets before
releasing. The current source includes the built HTML, cover and music.
Public Git history counts each unique blob in the commit ancestry.

In the napplet project, use `soyli dev` to test. When ready to publish, run
`soyli checkpoint "…"`, `soyli publish --dry-run` and `soyli publish`. Preserve the project's
`napplet.json` because its `identifier` selects the listing.

With the default soundtrack and `soyli dev` running, pass its local preview
URL to `npm run test:napplet:play -- <url>` from this repository. The test
checks vehicle sheets, music decoding, idle demo, wake and controls in all
four modes. Set `BROWSER_CHANNEL=chrome` to use installed Chrome.

## Art and licence

The game loads assets from `public/`, including compressed `.m4a` music.
Tracked originals live in `art-originals/` alongside the WAV masters.
Local references in `.art-ref/` are optional.

See the [vehicle art guide](tools/blender/README.md) for the Blender
sources, decal credits and local Chrome gallery. The
[championship checks](docs/evidence/championship.md) cover gameplay,
controls and local rendering performance.

MIT. See [LICENSE](LICENSE).
