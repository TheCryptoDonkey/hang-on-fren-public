import {installArcadeGameController} from '@forgesworn/joystick-protocol/browser';
import {controllerProfileFromGameDefinition} from '@forgesworn/joystick-protocol';
import gameDefinition from '../game.json';
const controllerProfile=controllerProfileFromGameDefinition(gameDefinition);
if (!controllerProfile) throw new Error('Invalid game controller definition');
installArcadeGameController({allowedOrigins:['https://gamestr.62-238-98-53.sslip.io','https://arcade.600.wtf'],profile:controllerProfile});
// Hang On, Fren — bootstrap, game states, main loop and input. Orchestrates the
// road (road.ts), dynamic world (world.ts), clock economy (timer.ts), scoring
// (scoring.ts), audio (audio.ts), rendering (render.ts) and HUD (hud.ts).

import { buildTrack, buildStoneTrack, decorateTrack, createPlayer, updatePlayer, resetDrift, driftIntent, releaseSteer, speedKph, riderScreenX, enclosureAt, alignFinishToStraight, DEFAULT_TUNING, ROAD, RIDER_FWD, RIDER_SCREEN_FRAC, BOOST_SPEED_MUL, SLING_SPEED_MUL, BEER_SPEED_MUL, type DriveInput } from './road.js';
import { createWorld, resetWorld, updateWorld, addPickup, addPickupTrail, addHazard, addMarker, signedForward, draftAt, audibleTraffic, getRival, getRivalGapM, finishDuel, DRAFT_CHARGE_TIME, SLING_MIN_CHARGE } from './world.js';
import { createTimer, tickTimer, addRoseTime, addCanTime, timerUrgency, DEFAULT_TIMER } from './timer.js';
import { createScore, PILL_INTERVAL, PILL_TRAIL, PILL_POINTS, addDistance, addRose, addFuel, addBonus, addStuntBonus, addDrift, driftPayout, penalise, addOvertake, addNearMiss, registerCrash, summarise, type RunSummary } from './scoring.js';
import type { PickupKind } from './world.js';
import { SpriteStore, loadSpritesInto, buildSignVariants, buildBillboardVariants, brandPetrol, buildSponsorStrip } from './sprites.js';
import { ensureTourArt, titleArt } from './tour-art.js';
import { renderScene, drawTitleArt } from './render.js';
import { spawnSmoke, updateSmoke, type Smoke } from './smoke.js';
import { setPickupScale } from './geometry.js';
import { riderSize } from './rider.js';
import { drawHud, addPopup, updatePopups, makeBanner, offerBanner, tickBanner, BANNER_KINDS, type HudState, type Popup, type Banner, type Rect } from './hud.js';
import { loadBoard, saveBoard, insertScore, qualifies, rankOf, topScore, type HighScore } from './highscore.js';
import { unlockAudio, updateEngine, updateRumble, updateScreech, updateTurbo, updateTraffic, silenceTraffic, updateEcho, playSfx, playPassBy, playVoiceClip, preloadVoiceClip, resetGearbox, currentGear, toggleMuted, isMuted, getMusicDestination, getMusicGain } from './audio.js';
import { initMusic, preloadMusic, startMusic, currentMusicUrl } from './music.js';
import { paletteAt, stageAt, stageIndexAt, sceneryKitAt, terrainAt, timeOfDayAt, setActiveTour, getActiveTour, levelCount, finishDistanceM, roseRichAt, CHECKPOINT_BONUS, STAGE_M, TOUR_TITLES, type TourId } from './stages.js';
import { loadSelectedTour, saveSelectedTour } from './progress.js';
import { appendChar, backspace, cleanName, keyAt as nameKeyAt, drawNameEntry, moveCursor, type KeyRect } from './nameentry.js';
import { cardLayout, entryLayout, summaryLines, type Measure } from './scorecard.js';
import { connectNostr, fetchGlobalBoard, getIdentity, renameGuest, restoreIdentity, submitScore, retryPersonalScore, discardSavedPersonalScore, personalScoreIsPending, ScoreSigningError, useGuestMode, type Identity } from './nostr.js';
import { pendingPersonalScores } from './score-recovery.js';
import { MODES, loadModeIndex, saveModeIndex } from './difficulty.js';
import { approach, clamp, makeRng } from './util.js';
import { MobileRenderPacer } from './mobile-render-pacer.js';
import { KeyboardDriveState } from './keyboard-drive.js';
import { createFlick, updateFlick, resetFlick } from './flick.js';
import { DRIFT_HINT, createBendHold, driftHintText, loadDriftTaught, resetBendHold, saveDriftTaught, shouldShowDriftHint, tickBendHold } from './drifthint.js';
import { assetUrl } from './asset-url.js';
import { watchForUpdate } from './game-update.js';
import { fetchBtcSnapshot, type BtcSnapshot } from './bitcoin.js';
import { breakFlow, createFlow, flowLabel, flowMultiplier, gainFlow, tickFlow, FLOW_GAINS } from './flow.js';
import { type DuelResult } from './rival.js';
import { gradeStage, overallGrade, type StageResult } from './grade.js';
import { isBlessed, thankPatron } from './v4v.js';
import { PAD, PadInput } from './gamepad.js';
import { goalMet, REGIONAL_GOALS } from './regional-goals.js';
import { Garage, PATRON } from './garage.js';
import { Paddock, el, label, showMenu, showResult, TOURS, type Selection } from './cabinet.js';
import { bestGhost, bestMetrics, consumeChallenge, dailyRace, ghostAt, GhostRecorder, saveResult, type Ghost, type Race } from './competition.js';
import { shareChallenge, shareRaceCard } from './race-share.js';
import { openingPickups } from './race-pickups.js';
import { AttractRide, drawAttractCaption, MenuIdle } from './attract.js';

// The napplet edition (vite.napplet.config.ts) is a local-only guest build: no
// nostr sign-in, no gamestr claims, no service worker.
const NAPPLET = (import.meta as { env?: { MODE?: string } }).env?.MODE === 'napplet';

// Voice one-liners lifted from Neon Sentinel for the special treat pickups.
const VOICE: Partial<Record<PickupKind, string>> = {
  rose: assetUrl('sfx/want-rose-fren.m4a'),
  cake: assetUrl('sfx/slice-of-cake.m4a'),
  wholecake: assetUrl('sfx/whole-cake-sir.m4a'),
  meme: assetUrl('sfx/600b-meme.m4a'),
  ath: assetUrl('sfx/600b-all-time-high.m4a'),
  timelock: assetUrl('sfx/600b-time-lock.m4a'),
  fiatnam: assetUrl('sfx/600b-fiat-nam.m4a'),
  fourtwenty: assetUrl('sfx/four-twenty.m4a'),
  joint: assetUrl('sfx/four-twenty.m4a'), // the stone age smokes to the same clip
};
const MUSIC_URL = assetUrl('music/the-descent.m4a');
// Bespoke per-region music beds, keyed by tour and stage index; regions
// without an entry ride the main theme. Adding a bed = drop the compressed
// m4a in public/music/ and add a line here (originals live in art-originals/).
const STAGE_MUSIC: Readonly<Record<TourId, Readonly<Record<number, string>>>> = {
  grand: {
    0: assetUrl('music/amalfi-coast-coastal-velocity.m4a'),
  },
  world: {
    0: assetUrl('music/old-manchester-loose-gears.m4a'),
    1: assetUrl('music/old-prague-allegretto.m4a'),
    2: assetUrl('music/old-mallorca-tramuntana-motion.m4a'),
    3: assetUrl('music/taj-mahal-roses-at-dawn.m4a'),
  },
  stone: {
    // A bespoke bed per prehistoric leg, tracking the day's arc from the palettes
    // (JURASSIC → MIRE → AMBER → PRIMAL → ERUPTION): dawn, the namesake mid-tour
    // theme, dusk, the long night, then the fiery run home.
    0: assetUrl('music/dawn-of-everything.m4a'), // S1 THE STONED AGE — dawn
    1: assetUrl('music/two-cavemen-one-broken-timeline.m4a'), // S2 FERN MIRE
    2: assetUrl('music/dusk-of-the-dinosaurs.m4a'), // S3 RAPTOR ALLEY — dusk
    3: assetUrl('music/the-longest-night.m4a'), // S4 TREX COUNTRY — night
    4: assetUrl('music/the-crooked-time-machine.m4a'), // S5 THE ERUPTION — climax
  },
};

// The goal-screen (girls) celebration for a 600B YEARS BC run — "timeline
// restored!" — instead of the main theme every other tour's victory rides.
const STONE_VICTORY_URL = assetUrl('music/timeline-restored.m4a');

/** The music bed for wherever the rider currently is. */
function stageMusicUrl(): string {
  return STAGE_MUSIC[getActiveTour()][stageIndexAt(score.distance)] ?? MUSIC_URL;
}
// Arcade vocal stings (The Crypto Donkey / Dubstep Cult). Short DJ-style shouts
// layered over the action — fired rate-limited so they punctuate rather than
// nag. Missing files simply no-op (playVoiceClip tolerates a 404/decode fail).
const STING = {
  overtake: assetUrl('sfx/sting-wuh.m4a'), // "wuh!" — a stab when you carve past traffic
  checkpoint: assetUrl('sfx/sting-whoo.m4a'), // "whoo hooooo!" — the triumphant checkpoint holler
} as const;
const STING_COOLDOWN = 2.2; // min seconds between stings so they stay a treat
// Clock-scheduled pickups (the 21 / 4.20 / 42 numerology).
const CAN_INTERVAL = 21; // a petrol can every 21s
const ROSE_INTERVAL = 42; // a rose (or a rarer special treat) every 42s
const EMERGENCY_AT = 2.1; // and a rescue can when only 2.1s remain
const SPIN_TIME = 1.1; // seconds of wipeout before remount
const INVULN_TIME = 1.4; // grace after remount
const VOICE_COOLDOWN = 1.3;
const PICKUP_GRACE = 0.3; // brief crash-immunity when grabbing a pickup
const ROSE_BOOST_TIME = 4.5; // seconds of nitro after a rose
// BOOST_SPEED_MUL lives in road.ts with the base top speed, so the claim
// service derives its plausibility cap from the same numbers the game runs on.
// Beer: a cheeky speed-up whose wobbly-vision hangover OUTLASTS the speed —
// the classic risk/reward trade: take the pace, ride the wobble.
const BEER_INTERVAL = 34; // a beer rolls onto the road every 34s
const BEER_SPEED_TIME = 5; // seconds of beer speed-up
const BEER_WOBBLE_TIME = 8; // seconds of wobbly vision
// Fly agaric: a few seconds of invincibility inside a full psychedelic trip.
// It gets its own clock slot (like beer) — buried in the 42s treat lottery it
// only had a 9% roll, so whole runs went by without a single one spawning.
const SHROOM_INTERVAL = 63; // a fly agaric sprouts every 63s (3 × 21 numerology)
const SHROOM_TIME = 6;
// --- 600 BILLION BC (the prehistoric tour's own clocks) ---
// The pill trails are the ROUTE: laid frequently and long, each in the lane
// that will be safest when the rider reaches it (world.ts addPickupTrail), so
// following the orange line IS the way through the beasts and the craters.
// At this cadence the trails all but join up — a near-continuous orange line
// the whole 21 km, which is precisely what 600 billion pills should look like.
const HOLE_INTERVAL = 12; // a fresh pothole opens in the gravel every 12s
// Joints ride their own 21s clock in the stone age (the road tours' beer slot
// runs at 34s) — over a 21 km trip that is a LOT of joints, which is the point:
// each one chills the clock, and the tally is half the fun of the stats card.
const JOINT_INTERVAL = 21;
const JOINT_FREEZE = 10; // seconds the clock chills after a joint
const JOINT_HAZE_TIME = 5; // …and how long the mellow haze lingers
const CRYSTAL_FREEZE = 3; // a timelock crystal also locks the clock briefly
// The SACRED STONE — the 600.wtf relic itself, on the road every 42s. Grabbing
// one grants STONE GRIP: for a few seconds the drift never goes hot (the slip
// angle stops creeping toward the spin-out), so a monster corner can be ridden
// sideways END TO END. The run keeps a tally, worth flexing on the stats card.
const SACRED_INTERVAL = 42;
const SACRED_POINTS = 2100;
const STONE_GRIP_TIME = 10;
// STONE GRIP is exactly one knob: driftCreep 0. Everything else about the
// slide — entry, angles, drag, spin threshold on OVER-rotation — stays honest;
// only the "held too long" bill stops accruing.
const STONE_GRIP_TUNING = { ...DEFAULT_TUNING, driftCreep: 0 };
// Slipstream: tuck in behind a car to charge a draft, then break out of the
// wake for a slingshot — the classic risk-for-speed overtaking move.
const DRAFT_DECAY_TIME = 0.7; // charge bleed once out of the wake
const SLING_TIME_MAX = 1.5; // slingshot duration at full charge
const SLING_COOLDOWN = 2.5; // seconds before the next slingshot can fire
// A gate/finish arch is dropped onto the road this many metres before its
// boundary, so it scrolls in and the rider drives through it as the region
// turns over (or the run is won).
const MARKER_LOOKAHEAD_M = 460;
// The finish arch is dropped further out than the checkpoint gates: it stands on
// a straight (alignFinishToStraight), so a long lead makes the tape visible down
// the whole run-in. Capped by how far the road is actually drawn ahead.
const FINISH_LOOKAHEAD_M = 620;
// End-of-race time bonus: every whole second still on the clock at the finish
// line is worth this many points (classic OutRun goal bonus).
const TIME_BONUS_PER_SEC = 100;
const RIVAL_WIN_BONUS = 3000;
// Hold on the bespoke goal celebration before the score/name card appears.
// Long enough to soak in the finish cast and a good few firework volleys —
// and a tap / Enter skips ahead, so repeat runs still flow like an arcade game.
const VICTORY_SHOW_TIME = 9;
// Level-skip cheat: two + presses inside this window jump to the next stage.
// Cheating is honest about itself — a cheated run NEVER submits to gamestr.
const CHEAT_PLUS_WINDOW = 0.6;

/**
 * The camera. A pseudo-3D road is a flat scrolling texture until the EYE moves,
 * so these three are doing most of the work of making the game feel three-
 * dimensional — more than any amount of extra scenery would.
 *
 *  YAW   — the eye turns INTO the corner (and part-way along a slide), so you
 *          see round the bend you are taking rather than staring at a wall.
 *  ROLL  — the whole world banks with the bike. Cheap; enormous.
 *  LAG   — the eye TRAILS the bike laterally, so a hard steer or a powerslide
 *          swings the bike across the frame instead of pinning it dead-centre.
 *
 * All three are smoothed: they should swing, never snap. The lag is capped hard,
 * because the bike is drawn where its true road position projects to, and the
 * road under it is wider than the screen — a lag of 0.1 road-offset units would
 * throw the bike clean out of frame.
 */
const CAM = {
  yawFromCurve: 0.05, // rad at full speed through the sharpest bend
  yawFromSlip: 0.5, // fraction of the bike's slip angle the eye follows
  maxYaw: 0.2,
  rollFromLean: 0.034, // rad at full lean
  rollFromCurve: 0.018,
  maxRoll: 0.052,
  lagRate: 25, // how hard the eye chases the bike (per second)
  maxLag: 0.06, // road-offset units — see above, this cap matters
  yawRate: 5, // smoothing (per second)
  rollRate: 6,
} as const;

/** Curve magnitude treated as "the sharpest bend" when normalising camera swing. */
const CURVE_REF = 6.5;

// Tyre smoke pours off the back once the slide is deep enough to be worth
// looking at, and off both wheels whenever a wheel is in the dirt. The ramp
// SATURATES early (a slide only a third of the way to full lock is already
// smoking hard) — scaling the rate linearly all the way to the spin limit meant
// an ordinary, well-held drift trickled out a handful of puffs a second and
// barely appeared to smoke at all.
const SMOKE_SLIP = 0.22; // slip fraction below which a slide doesn't smoke
const SMOKE_FULL = 0.5; // …and the slip at which it is already pouring
const SMOKE_RATE = 120; // puffs/sec once it is

type Phase = 'loading' | 'title' | 'playing' | 'victory' | 'gameover';

const canvas = document.getElementById('game') as HTMLCanvasElement;
// The frozen finish layer temporarily retargets this context.
let ctx = canvas.getContext('2d')!;

// Two roads through the game: the Riviera loop the road tours lap, and the
// prehistoric drift valley. `track` points at whichever the CURRENT run rides
// (startRun swaps it before anything touches the world) — everything downstream
// reads this binding, so the swap is one assignment.
const roadTrack = buildTrack();
const stoneTrack = buildStoneTrack();
let track = roadTrack;
const player = createPlayer();
const BASE_MAX_SPEED = player.maxSpeed;
const world = createWorld();
let timer = createTimer();
let score = createScore();
const garage = new Garage(isBlessed);
const pad = new PadInput();
let padActive = false;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const menuIdle = new MenuIdle();
let showcase: AttractRide | undefined;
let showcasePaint = 0;
let nameCursor = -1;
let board: HighScore[] = [];
let modeIndex = loadModeIndex();
let challenge = NAPPLET ? null : consumeChallenge();
let selection: Selection = challenge?.race.day ? 'daily' : challenge?.race.tour ?? loadSelectedTour();
let selectedTour: TourId = selection === 'daily' ? 'grand' : selection;
let race: Race = { tour:selectedTour, mode:modeIndex, seed:0 };
let recorder = new GhostRecorder();
let rivalGhost: Ghost | null = null;
let recorded: Ghost | null = null;
let livery: string | undefined;
let menuKey = '';
let resultNotice = '';
let cupWins = 0;
let paintEarned: string[] = [];
let legStart = createScore();
let medals: number[] = [];
function regionalGoal(): string {
  if (race.tour !== 'grand' || race.day || challenge || state.cheated) return '';
  const i = state.lastStageIndex;
  if (i === 0 && score.roses > 0) return '★  ROSE COLLECTED';
  return (garage.medals.has(i) ? '★  ' : '☆  ') + REGIONAL_GOALS[i].goal.toUpperCase();
}
let previousBest = 0;
let runName = '';

// Keep keyboard activation on a tabbed button, but a mouse selection should
// still let Enter launch the race advertised by the primary button.
el('lobby').addEventListener('click', event => {
  const button = event.target instanceof Element ? event.target.closest('button') : null;
  if (event.detail && button?.matches('[data-race], [data-mode], #prev-tour, #next-tour')) button.blur();
});

function cycleMode(step: number): void {
  if (selection === 'daily' || challenge) return;
  modeIndex = (modeIndex + step + MODES.length) % MODES.length;
  saveModeIndex(modeIndex);
  playSfx('combo', 0.8, 1 + modeIndex * 0.12);
}

function selectTour(tour: Selection): void {
  if (tour === selection && !challenge) return;
  challenge = null;
  menuKey = '';
  selection = tour;
  selectedTour = tour === 'daily' ? 'grand' : tour;
  if (tour !== 'daily') saveSelectedTour(tour);
  playSfx('combo', 0.8, tour === 'world' ? 1.35 : tour === 'stone' ? 0.7 : 1);
  if (state.store) void ensureTourArt(state.store, selectedTour);
}
function cycleTour(step:number): void {
  selectTour(TOURS[(TOURS.indexOf(selection) + step + TOURS.length) % TOURS.length]);
}

const state = {
  phase: 'loading' as Phase,
  loadDone: 0,
  loadTotal: 1,
  store: null as SpriteStore | null,
  paused: false, // Escape mid-run: clock, physics and audio all hold
  invuln: 0,
  wipeout: 0, // 0 = riding, else 0..1 spin progress
  spinTimer: 0,
  time: 0,
  runTime: 0,
  lastMilestoneKm: 0,
  voiceCooldown: 0,
  stingCooldown: 0,
  tickAccum: 0,
  canAccum: 0,
  roseAccum: 0,
  emergencyArmed: true,
  timeFrozen: 0, // seconds of clock-freeze remaining (timelock / 4:20)
  endedBy: 'time' as 'time' | 'crashes',
  // How the run ended: ran out of time, or reached the finish line (a win).
  outcome: 'time' as 'time' | 'finish',
  finishBonus: 0, // end-of-race time bonus banked at the finish
  finishTimeLeft: 0, // clock reading as the finish was crossed
  summary: null as RunSummary | null,
  popups: [] as Popup[],
  banner: null as Banner | null, // the big WIPEOUT / TURBO! banner, drawn by the HUD
  hitStop: 0, // seconds of crash hit-stop left: the simulation holds still while it runs
  impactFlash: false, // paint one pale flash on the next frame drawn after a crash
  nameValue: '',
  lastStageIndex: 0,
  lastGateSpawned: 0, // highest checkpoint boundary index a gate has been dropped for
  finishSpawned: false, // finish arch dropped yet?
  finishDistance: 0, // the finish distance, nudged to land the tape on a straight
  confettiAccum: 0, // drip-feeds confetti on the victory screen
  fireworkAccum: 0,
  victoryTime: 0,
  qualifies: false,
  // --- gamestr (nostr) layer ---
  runId: '',
  runIdentity: null as Identity | null,
  runStartedAt: 0, // wall-clock ms — the claim service sanity-checks the run window
  runFinishedAt: 0,
  submitted: false, // this run's score has been handed to the claim service
  submitStatus: '', // shown on the game-over card
  cheated: false, // ++ level-skip used — the run stays local, never claims on gamestr
  stoneAge: false, // a 600B YEARS BC run — claims namespaced onto its own board
  tour: 'grand' as TourId, // which tour THIS run rode (stamped onto the claim)
  joints: 0, // joints smoked this run (the stone age keeps count)
  stones: 0, // sacred stones found this run — the 600.wtf relic tally
  stoneGrip: 0, // seconds of STONE GRIP left (drift creep suspended)
  lastPlusAt: -1, // state.time of the last + press (cheat chord detection)
  btc: {} as BtcSnapshot, // block height + price stamped onto saved scores
  titleNotice: { text: '', until: 0 }, // transient identity/publish notice on the title
  sparks: [] as Spark[],
  fireworks: [] as FireworkParticle[],
  flash: 0, // brief flash on pickup
  boost: 0, // seconds of rose nitro remaining
  beerAccum: 0,
  beerSpeed: 0, // seconds of beer speed-up remaining
  beerWobble: 0, // seconds of beer wobbly-vision remaining (outlasts the speed)
  pillAccum: 0, // stone tour: the 600B pill-trail clock
  holeAccum: 0, // stone tour: the pothole clock
  sacredAccum: 0, // stone tour: the sacred-stone relic clock
  shroomAccum: 0,
  shroom: 0, // seconds of fly-agaric invincibility/trip remaining
  shield: false, // HODL shield held — absorbs one wipeout
  drafting: 0, // current slipstream intensity 0..1
  draftCharge: 0, // banked draft 0..1 — converts to a slingshot on wake exit
  slingshot: 0, // seconds of slingshot speed remaining
  slingCooldown: 0,
  /** 0..1 how deep under a tunnel or bridge the BIKE is. Drives light and echo. */
  enclosure: 0,
  // ---- camera (see CAM) ----
  camYaw: 0,
  camRoll: 0,
  camX: 0, // the eye's lateral position; trails player.x
  // ---- powerslide ----
  smoke: [] as Smoke[],
  smokeAccum: 0,
  /** ∫ |slip| × speed-fraction dt over the slide in progress — what it pays out. */
  driftArea: 0,
  driftHeld: 0, // seconds the current slide has been held
  wasDrifting: false,
  // ---- drift lesson (drifthint.ts) ----
  driftTaught: loadDriftTaught(), // a drift has been completed on this device
  driftHintShown: false, // the prompt has shown in this run
  bend: createBendHold(),
  flow: createFlow(),
  stageStartedAt: 0,
  stageStartCrashes: 0,
  stageFlowPeak: 0,
  stageResults: [] as StageResult[],
  rivalIntro: 0,
  rivalResult: null as DuelResult | null,
  checkpoint: '',
  checkpointDetail: '',
};

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  ttl: number;
  size: number;
  rot: number;
  vr: number;
  color: string;
  petal: boolean;
  /** A tiny spinning bitcoin — the prehistoric tour's confetti. */
  coin?: boolean;
}

interface FireworkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  ttl: number;
  color: string;
  size: number;
  twinkle: number;
}

function spawnRoseBurst(x: number, y: number, kind: 'petrol' | 'rose' = 'rose'): void {
  const petalColors = kind === 'rose' ? ['#e5344e', '#ff5d78', '#c81e3a', '#ff8aa0'] : ['#e23b2e', '#ff7a3c', '#ffb43c', '#c62828'];
  const sparkColors = kind === 'rose' ? ['#ffd76b', '#ffffff', '#8fe6c4'] : ['#ffd76b', '#ffffff', '#ff9d3c'];
  const petalCount = kind === 'rose' ? 20 : 12;
  for (let i = 0; i < petalCount; i += 1) {
    const a = (i / 14) * Math.PI * 2 + Math.random() * 0.5;
    const sp = 120 + Math.random() * 220;
    state.sparks.push({
      x, y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - 120,
      life: 0.7 + Math.random() * 0.4,
      ttl: 1.0,
      size: 6 + Math.random() * 8,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 12,
      color: petalColors[i % petalColors.length],
      petal: true,
    });
  }
  for (let i = 0; i < 12; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const sp = 80 + Math.random() * 300;
    state.sparks.push({
      x, y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - 80,
      life: 0.35 + Math.random() * 0.3,
      ttl: 0.6,
      size: 2 + Math.random() * 3,
      rot: 0,
      vr: 0,
      color: sparkColors[i % sparkColors.length],
      petal: false,
    });
  }
  state.flash = 0.5;
}

/** Rain a burst of celebratory confetti petals from the top of the screen —
 *  fired on the finish line and drip-fed while the victory card is up. The
 *  prehistoric tour rains tiny spinning BITCOINS instead: thousands of them (some
 *  would say 600 billion). */
function spawnConfetti(count = 60, coins = false): void {
  if (coins) {
    for (let i = 0; i < count; i += 1) {
      state.sparks.push({
        x: Math.random() * W,
        y: -20 - Math.random() * H * 0.25,
        vx: (Math.random() - 0.5) * 140,
        vy: 90 + Math.random() * 240,
        life: 1.8 + Math.random() * 1.8,
        ttl: 3.4,
        size: 4 + Math.random() * 7,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 9,
        color: i % 3 ? '#f7931a' : '#ffb84d', // bitcoin orange, glinting
        petal: false,
        coin: true,
      });
    }
    return;
  }
  const colors = ['#ff5d78', '#ffd76b', '#8fe6c4', '#8fd0ff', '#c8ff8f', '#ff9d3c', '#ffffff', '#ff7ac4'];
  for (let i = 0; i < count; i += 1) {
    state.sparks.push({
      x: Math.random() * W,
      y: -20 - Math.random() * H * 0.25,
      vx: (Math.random() - 0.5) * 180,
      vy: 60 + Math.random() * 200,
      life: 1.8 + Math.random() * 1.6,
      ttl: 3.2,
      size: 6 + Math.random() * 9,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 16,
      color: colors[i % colors.length],
      petal: true,
    });
  }
}

/** Explode a saturated arcade firework in the upper half of the screen. */
function spawnFireworkBurst(x = W * (0.12 + Math.random() * 0.76), y = H * (0.08 + Math.random() * 0.38)): void {
  const palettes = [
    ['#ff3b72', '#ff9bc4', '#fff3f8'],
    ['#ffd23f', '#ff8c2a', '#fff4b0'],
    ['#42e8ff', '#58a6ff', '#e7fbff'],
    ['#8cff66', '#34d399', '#efffe8'],
    ['#c86bff', '#ff71ce', '#f8e6ff'],
  ];
  const colors = palettes[Math.floor(Math.random() * palettes.length)];
  const spokes = 42;
  const twist = Math.random() * Math.PI * 2;
  for (let i = 0; i < spokes; i += 1) {
    const a = twist + (i / spokes) * Math.PI * 2 + (Math.random() - 0.5) * 0.06;
    const speed = 90 + Math.random() * 230;
    state.fireworks.push({
      x, y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      life: 0.95 + Math.random() * 0.65,
      ttl: 1.6,
      color: colors[i % colors.length],
      size: 2 + Math.random() * 3.5,
      twinkle: Math.random() * Math.PI * 2,
    });
  }
}

function updateSparks(dt: number): void {
  if (state.flash > 0) state.flash = Math.max(0, state.flash - dt * 2.2);
  for (let i = state.sparks.length - 1; i >= 0; i -= 1) {
    const s = state.sparks[i];
    s.life -= dt;
    if (s.life <= 0) {
      state.sparks.splice(i, 1);
      continue;
    }
    s.vy += 520 * dt; // gravity
    s.vx *= 1 - dt * 1.6;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.rot += s.vr * dt;
  }
}

function updateFireworks(dt: number): void {
  for (let i = state.fireworks.length - 1; i >= 0; i -= 1) {
    const p = state.fireworks[i];
    p.life -= dt;
    if (p.life <= 0) {
      state.fireworks.splice(i, 1);
      continue;
    }
    p.vy += 105 * dt;
    p.vx *= 1 - dt * 0.42;
    p.vy *= 1 - dt * 0.18;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }
}

function drawFireworks(ctx2: CanvasRenderingContext2D): void {
  ctx2.save();
  ctx2.globalCompositeOperation = 'lighter';
  for (const p of state.fireworks) {
    const a = Math.min(1, p.life / Math.min(0.45, p.ttl));
    const trail = 0.085;
    const flicker = a * (0.65 + Math.sin(state.time * 18 + p.twinkle) * 0.25);
    const tx = p.x - p.vx * trail;
    const ty = p.y - p.vy * trail;
    ctx2.strokeStyle = p.color;
    // Bloom WITHOUT shadowBlur: a canvas shadow re-renders a Gaussian-blurred
    // copy of the stroke per draw call, and with a hundred live particles that
    // alone took the goal screen to a slideshow on phones. A fat faint stroke
    // under the bright one reads the same through the additive blend.
    ctx2.globalAlpha = flicker * 0.28;
    ctx2.lineWidth = Math.max(7, p.size * 3);
    ctx2.beginPath();
    ctx2.moveTo(p.x, p.y);
    ctx2.lineTo(tx, ty);
    ctx2.stroke();
    ctx2.globalAlpha = flicker;
    ctx2.lineWidth = Math.max(2, p.size);
    ctx2.beginPath();
    ctx2.moveTo(p.x, p.y);
    ctx2.lineTo(tx, ty);
    ctx2.stroke();
    // Square hot core keeps the burst unmistakably 32-bit arcade rather than
    // soft modern particle fluff.
    ctx2.fillStyle = p.color;
    ctx2.fillRect(Math.round(p.x - p.size / 2), Math.round(p.y - p.size / 2), Math.ceil(p.size + 1), Math.ceil(p.size + 1));
  }
  ctx2.restore();
}

function drawSparks(ctx2: CanvasRenderingContext2D): void {
  if (state.flash > 0) {
    ctx2.fillStyle = `rgba(143, 230, 196, ${state.flash * 0.18})`;
    ctx2.fillRect(0, 0, W, H);
  }
  for (const s of state.sparks) {
    const a = Math.min(1, s.life / s.ttl);
    ctx2.globalAlpha = a;
    ctx2.fillStyle = s.color;
    if (s.petal) {
      ctx2.save();
      ctx2.translate(s.x, s.y);
      ctx2.rotate(s.rot);
      ctx2.beginPath();
      ctx2.ellipse(0, 0, s.size, s.size * 0.55, 0, 0, Math.PI * 2);
      ctx2.fill();
      ctx2.restore();
    } else if (s.coin) {
      // A spinning bitcoin: the disc squashes as it turns edge-on, and carries
      // its ₿ once it's big enough to read.
      ctx2.save();
      ctx2.translate(s.x, s.y);
      const face = 0.15 + Math.abs(Math.cos(s.rot)) * 0.85;
      ctx2.scale(face, 1);
      ctx2.beginPath();
      ctx2.arc(0, 0, s.size, 0, Math.PI * 2);
      ctx2.fill();
      if (s.size > 5) {
        ctx2.fillStyle = 'rgba(122,58,0,0.9)';
        ctx2.font = `900 ${Math.round(s.size * 1.35)}px 'Trebuchet MS', sans-serif`;
        ctx2.textAlign = 'center';
        ctx2.textBaseline = 'middle';
        ctx2.fillText('₿', 0, 1);
      }
      ctx2.restore();
    } else {
      ctx2.beginPath();
      ctx2.arc(s.x, s.y, s.size, 0, Math.PI * 2);
      ctx2.fill();
    }
  }
  ctx2.globalAlpha = 1;
}

let previousSteer = 0;
const input: DriveInput = { left: false, right: false, throttle: true, brake: false, flick: 0 };
const keyboard = new KeyboardDriveState();
// The counter-steer flick that breaks the tyres loose (flick.ts). Fed the net
// steer direction each step; its output arms `input.flick` for the drift entry.
const flick = createFlick();
let touchSteer = 0; // -1,0,1
let touchBrake = false;

// ---- sizing ----------------------------------------------------------------

let W = 1280;
let H = 720;
/** Actual backing pixels per CSS pixel after the budget cap (≤ dpr). The UI
 *  scale floor reads this — perceived text size is css px, not device px. */
let renderScale = 1;
/**
 * Hard ceiling on the drawing buffer, in pixels. Canvas2D rasterises every
 * one of them ~twice a frame; a Retina Mac window is 3200×1800 = 5.8M px and
 * that IS the slowdown. ~2.3M keeps full-HD-class sharpness; past the cap we
 * render smaller and let the browser upscale the road smoothly.
 */
const MAX_BACKING_PX = 2_300_000;

// ---- adaptive resolution ----------------------------------------------------
// Canvas2D raster cost scales almost linearly with buffer pixels (measured:
// halving the area halves the frame time), and it is the single biggest lever
// on phones — where "painfully slow in every mode" reports came from. So the
// buffer scale is DYNAMIC: sustained over-budget frames step it down, and only
// long, comfortably-fast stretches step it back up. With `image-rendering:
// pixelated` the upscale reads as more chunky-authentic, not blurrier.
/** Extra multiplier on the buffer scale, stepped by adaptQuality(). Phones
 *  START a notch down: "slow to start" was the first seconds spent janking
 *  through four step-downs from full scale — a phone with real headroom earns
 *  full resolution back within seconds via the probe instead. */
let quality = matchMedia('(pointer: coarse)').matches && devicePixelRatio > 1 ? 0.7 : 1;
const Q_MIN = 0.5; // floor: quarter the pixels of full scale
const Q_STEP = 0.84; // ~30% fewer pixels per step down
/** Frame-time thresholds, ms. Down when sustained above JANK; up only when
 *  sustained below FAST — the gap is the hysteresis that stops ping-ponging
 *  (after a step down a borderline device lands between the two and stays). */
const Q_JANK_MS = 25;
const Q_PRESSURE = 14;
// A rotated canvas turns every horizontal road strip into an antialiased
// polygon. Protect the steering cadence before cutting texture detail.
let bankCamera = true;
const Q_FAST_MS = 20;
let qJank = 0; // recent over-budget frames
let qFast = 0; // consecutive comfortably-fast frames
let qUpNeed = 360; // fast frames required before stepping back up (~6s at 60fps)
let qLastUp = 0; // timestamp of the last step up, for revert detection
/** Highest quality worth attempting. Every failed upward probe costs the player
 *  a jank window plus two buffer reallocs (up, then back down) — on a phone that
 *  can only ever hold the lower level, endless retries read as "it keeps going
 *  laggy". Two failed probes at a level and the ceiling locks below it. */
let qCeil = 1;
let qProbeFails = 0;
/** The rung below the resolution floor: a device that still janks at Q_MIN is
 *  almost certainly software-rasterising its canvas, and there it's the FILL
 *  COUNT that costs, not the pixels — so the texture passes go instead
 *  (renderScene detail:'low'). Sticky for the session: flip-flopping the
 *  world's dressing mid-run looks broken. */
let lowDetail = false;
/** True when the last rendered frame painted the live ride. Only those frames
 *  feed adaptQuality(): the title, a held pause and the cached finish screens
 *  cost next to nothing, and counting them as headroom stepped the buffer back
 *  up while the player sat there, so the ride resumed at half the frame rate. */
let sceneSampled = false;
function adaptQuality(frameMs: number, now: number): void {
  // Ignore hiccups that are not rendering load: tab switches, huge GC pauses.
  if (document.visibilityState !== 'visible' || frameMs > 250) return;
  if (frameMs > Q_JANK_MS) {
    qJank += frameMs > 40 ? 2 : 1;
    qFast = 0;
  } else {
    qJank = Math.max(0, qJank - 0.75);
    if (frameMs < Q_FAST_MS) qFast += 1;
    else qFast = 0;
  }
  if (qJank >= Q_PRESSURE && bankCamera && Math.abs(state.camRoll) >= .0005) {
    bankCamera = false;
    qJank = 0;
    qFast = 0;
  } else if (qJank >= Q_PRESSURE && quality > Q_MIN) {
    quality = Math.max(Q_MIN, quality * Q_STEP);
    qJank = 0;
    qFast = 0;
    // A step up that promptly janks back down was a failed probe — demand a
    // longer proof of headroom next time, and after two failures stop probing
    // above the level that actually holds.
    if (qLastUp && now - qLastUp < 5000) {
      qUpNeed = Math.min(qUpNeed * 2, 7200);
      qProbeFails += 1;
      if (qProbeFails >= 2) qCeil = quality;
    }
  } else if (qJank >= Q_PRESSURE && !lowDetail) {
    lowDetail = true; // pinned at the floor and still janking: ditch textures
    qJank = 0;
    qFast = 0;
  } else if (qFast >= qUpNeed && quality < qCeil) {
    quality = Math.min(qCeil, quality / Q_STEP);
    qFast = 0;
    qLastUp = now;
  }
}

/**
 * Size the DRAWING BUFFER to match the canvas element's actual laid-out size.
 *
 * The element itself always fills the viewport via CSS (`position:fixed;
 * inset:0` in style.css) — we deliberately never set its width/height from JS.
 * The old code drove the element width from `innerWidth` in px, which desynced
 * on desktop/Retina and left the scene drawn into only part of the window with
 * a black bar. Reading `getBoundingClientRect()` takes the size straight from
 * layout, so the buffer can never disagree with what's on screen. Only the
 * (expensive) buffer realloc is gated on an actual change, so this is safe to
 * call every frame.
 */
function resize(): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  // Fall back to the viewport if layout hasn't settled yet (rect can read 0
  // for a frame right after attach / an orientation change).
  const cssW = rect.width || window.innerWidth;
  const cssH = rect.height || window.innerHeight;
  const cap = showcase ? 1_000_000 : MAX_BACKING_PX;
  const budget = Math.min(1, Math.sqrt(cap / Math.max(1, cssW * cssH * dpr * dpr)));
  const tier = state.phase === 'playing' ? quality : 1;
  const scale = dpr * budget * tier;
  const nw = Math.max(1, Math.round(cssW * scale));
  const nh = Math.max(1, Math.round(cssH * scale));
  if (canvas.width !== nw || canvas.height !== nh) {
    canvas.width = nw;
    canvas.height = nh;
    canvas.style.imageRendering = state.phase === 'playing' && budget * tier < 0.999 ? 'pixelated' : '';
  }
  renderScale = scale;
  W = nw;
  H = nh;
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 120));
window.visualViewport?.addEventListener('resize', resize);
window.visualViewport?.addEventListener('scroll', resize);

const isTouch = matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('touch-device', isTouch);
// Pickups draw a third bigger on phones — small screens, and they're the thing
// you steer for. Purely visual: collection has its own (wider) window.
setPickupScale(isTouch ? 1.35 : 1);

type TouchControl = 'left' | 'right' | 'slow';
type ActiveTouchControl = { action: TouchControl; button: HTMLButtonElement; seq: number };
// Monotonic press order, so when both steer buttons are held at once the one
// pressed MOST RECENTLY wins. Without this, holding → and then pressing ← nets
// to zero (right − left), so the ← button reads as dead while the bike keeps
// drifting right — the "player stuck on the right, left button does nothing" bug.
let touchControlSeq = 0;

const touchControlButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-touch-control]'));
const activeTouchControls = new Map<number, ActiveTouchControl>();

function isTouchControl(value: string | undefined): value is TouchControl {
  return value === 'left' || value === 'right' || value === 'slow';
}

function touchControlButtonFromTarget(target: EventTarget | null): HTMLButtonElement | null {
  if (!(target instanceof Element)) return null;
  const button = target.closest<HTMLButtonElement>('[data-touch-control]');
  return button && isTouchControl(button.dataset.touchControl) ? button : null;
}

function refreshTouchControlButtons(): void {
  for (const button of touchControlButtons) button.classList.remove('is-active');
  for (const active of activeTouchControls.values()) active.button.classList.add('is-active');
}

function setActiveTouchControl(pointerId: number, button: HTMLButtonElement): void {
  const action = button.dataset.touchControl;
  if (!isTouchControl(action)) return;
  const existing = activeTouchControls.get(pointerId);
  // Keep a stable seq while a pointer stays on the same button (pointermove
  // re-fires); only re-stamp when it actually lands on a different control, so
  // sliding a held thumb onto the other button makes THAT the latest.
  const seq = existing && existing.action === action ? existing.seq : (touchControlSeq += 1);
  activeTouchControls.set(pointerId, { action, button, seq });
  refreshTouchControlButtons();
}

function releaseActiveTouchControl(pointerId: number): void {
  if (!activeTouchControls.delete(pointerId)) return;
  refreshTouchControlButtons();
}

function clearTouchInput(): void {
  if (!touchSteer && !touchBrake && !activeTouchControls.size) return;
  touchSteer = 0;
  touchBrake = false;
  activeTouchControls.clear();
  refreshTouchControlButtons();
}

function controlButtonSteer(): number {
  // Latest-pressed steer button wins. Holding both no longer cancels to zero;
  // pressing the opposite button always overrides the one you're still holding.
  let bestSeq = -1;
  let dir = 0;
  for (const active of activeTouchControls.values()) {
    if (active.action !== 'left' && active.action !== 'right') continue;
    if (active.seq > bestSeq) {
      bestSeq = active.seq;
      dir = active.action === 'left' ? -1 : 1;
    }
  }
  return dir;
}

function isControlSlowActive(): boolean {
  for (const active of activeTouchControls.values()) {
    if (active.action === 'slow') return true;
  }
  return false;
}

function mobileHudBottomInset(): number {
  return isTouch && state.phase === 'playing' ? 126 * uiScale() : 0;
}

/** Width of `text` at 100px in the card's face, for fitting lines to the screen. */
const measureCardText: Measure = (text, weight) => {
  ctx.font = `${weight} 100px 'Trebuchet MS', sans-serif`;
  return ctx.measureText(text).width;
};

/** Name-entry keyboard layout, lifted clear of the browser's bottom tap-zone on
 *  touch devices (Safari steals taps on the last ~40px for its own chrome). */
function nameEntryLayout(): ReturnType<typeof entryLayout> {
  const u = uiScale();
  return entryLayout(W, H, u, renderScale, isTouch ? 44 * u : 0, measureCardText);
}

function syncDomState(): void {
  // Guard the writes: re-setting an attribute to its current value every frame
  // still dirties style in some engines, and this runs 60+ times a second.
  const { body } = document;
  // This is a display mode only. The race lifecycle stays parked on title.
  const phase = showcase ? 'attract' : state.phase;
  const changed = body.dataset.phase !== phase;
  if (changed) {
    body.dataset.phase = phase;
    recoveryRefreshAt = 0;
  }
  if (changed || state.phase === 'title' || state.phase === 'gameover') syncCabinet();
  // While the high-score keyboard owns the lower screen, keep the floating
  // SUPPORT button out of the way (CSS hides it on data-naming).
  const naming = state.phase === 'gameover' && state.qualifies ? '1' : '';
  if (body.dataset.naming !== naming) body.dataset.naming = naming;
  // The touch pause button turns into a resume button and the quit button
  // appears (CSS, on data-paused); leaving the pause screen disarms the quit.
  const paused = state.phase === 'playing' && state.paused ? '1' : '';
  if (body.dataset.paused !== paused) {
    body.dataset.paused = paused;
    pauseBtn?.setAttribute('aria-label', paused ? 'Resume' : 'Pause');
    if (!paused) disarmQuit();
  }
}

// ---- touch pause and quit ---------------------------------------------------
// A phone has no Escape or Q key. The pause button toggles the pause; on the
// pause screen a quit button abandons the run, and asks for a second tap first
// because any stray tap on the canvas there is meant to resume.
const pauseBtn = document.getElementById('pause-btn');
const quitBtn = document.getElementById('quit-btn');
const QUIT_LABEL = 'QUIT TO TITLE';
const QUIT_CONFIRM_LABEL = 'TAP AGAIN TO QUIT';
let quitArmed = false;
function disarmQuit(): void {
  if (!quitArmed) return;
  quitArmed = false;
  if (quitBtn) {
    quitBtn.textContent = QUIT_LABEL;
    quitBtn.classList.remove('is-armed');
  }
}
/** Where the touch pause button sits, in canvas px, so popups keep clear of it.
 *  Measured once per buffer size: the button only moves when the screen does. */
let pauseKeepOut: { key: string; rects: Rect[] } | null = null;
function pauseButtonKeepOut(): readonly Rect[] | undefined {
  if (!isTouch || !pauseBtn) return undefined;
  const key = `${W}|${H}|${renderScale}`;
  if (pauseKeepOut?.key === key) return pauseKeepOut.rects;
  const r = pauseBtn.getBoundingClientRect();
  if (r.width === 0) return undefined; // not laid out yet
  const c = canvas.getBoundingClientRect();
  const sx = W / (c.width || 1);
  const sy = H / (c.height || 1);
  const m = 6 * renderScale;
  pauseKeepOut = {
    key,
    rects: [{ x0: (r.left - c.left) * sx - m, y0: (r.top - c.top) * sy - m, x1: (r.right - c.left) * sx + m, y1: (r.bottom - c.top) * sy + m }],
  };
  return pauseKeepOut.rects;
}
/** Pause or resume the run, dropping any held input either way. */
function setPaused(on: boolean): void {
  if (state.phase !== 'playing' || state.paused === on) return;
  state.paused = on;
  clearAllInput();
  playSfx('combo', 0.6, on ? 0.8 : 1.15);
}
pauseBtn?.addEventListener('pointerdown', e => {
  // Cancelled so no compatibility mouse event follows the tap onto the canvas,
  // where a mousedown on the pause screen would resume straight away.
  e.preventDefault();
  setPaused(!state.paused);
});
function pressQuit(): void {
  if (!quitBtn || state.phase !== 'playing' || !state.paused) return;
  if (!quitArmed) {
    quitArmed = true;
    quitBtn.textContent = QUIT_CONFIRM_LABEL;
    quitBtn.classList.add('is-armed');
    return;
  }
  disarmQuit();
  quitRun();
}
// A touch acts on pointerdown: with a steering thumb still resting on the glass
// the pinch lockout cancels the second finger's touchstart, so no click follows
// and a click-only button would be dead. The click stays for keyboard users
// only (detail 0): the one a pointer press ends with must not count as the
// second tap, however long the press was held.
quitBtn?.addEventListener('pointerdown', pressQuit);
quitBtn?.addEventListener('click', e => {
  if (e.detail === 0) pressQuit();
});

// ---- value-for-value support modal -----------------------------------------
// A floating SUPPORT button (title + game-over) opens a modal with Lightning /
// on-chain / silent-payment tabs — each a scannable QR plus a copyable
// address — and links to Geyser / Ko-fi. All optional, and wholly separate
// from gameplay/score.
const supportBtn = document.getElementById('support-btn');
const donateOverlay = document.getElementById('donate-overlay');
const donateClose = document.getElementById('donate-close');
const donateTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.donate-tab'));
const donatePanes = Array.from(document.querySelectorAll<HTMLElement>('.donate-pane'));
const donateCopies = Array.from(document.querySelectorAll<HTMLButtonElement>('.donate-addr[data-copy]'));

function openDonate(): void {
  if (!donateOverlay) return;
  donateOverlay.hidden = false;
  donateClose?.focus({preventScroll:true});
  document.body.classList.add('donate-open');
}
function closeDonate(): void {
  if (!donateOverlay) return;
  (document.activeElement as HTMLElement | null)?.blur();
  donateOverlay.hidden = true;
  document.body.classList.remove('donate-open');
}

function selectDonateTab(method: string): void {
  for (const tab of donateTabs) {
    const active = tab.dataset.method === method;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  for (const pane of donatePanes) pane.hidden = pane.dataset.method !== method;
}

async function copyDonateAddress(btn: HTMLButtonElement): Promise<void> {
  const address = btn.dataset.copy ?? '';
  let ok = false;
  try {
    await navigator.clipboard.writeText(address);
    ok = true;
  } catch {
    // Fallback for browsers without async clipboard (older iOS Safari).
    try {
      const ta = document.createElement('textarea');
      ta.value = address;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch {
      ok = false;
    }
  }
  const label = btn.querySelector('.donate-copy-label');
  if (label) {
    btn.classList.add('is-copied');
    label.textContent = ok ? 'COPIED!' : 'COPY FAILED — LONG-PRESS TO SELECT';
    setTimeout(() => {
      btn.classList.remove('is-copied');
      label.textContent = 'TAP TO COPY';
    }, 1800);
  }
}

supportBtn?.addEventListener('click', openDonate);
donateClose?.addEventListener('click', closeDonate);
for (const tab of donateTabs) {
  tab.addEventListener('click', () => selectDonateTab(tab.dataset.method ?? 'lightning'));
}
for (const btn of donateCopies) {
  btn.addEventListener('click', () => { void copyDonateAddress(btn); });
}
// Backdrop tap closes; taps inside the card do not.
donateOverlay?.addEventListener('click', e => { if (e.target === donateOverlay) closeDonate(); });

// The donkey says thank you in person — same recorded lines as the ledger.
const THANKS_VOICES = [assetUrl('sfx/thanks-fren.m4a'), assetUrl('sfx/thanks-legend.m4a')];
for (const url of THANKS_VOICES) preloadVoiceClip(url);
el('patron').onclick = () => {
  if (!thankPatron()) { label('patron','Storage unavailable'); return; }
  garage.equip(PATRON);
  playVoiceClip(THANKS_VOICES[Math.floor(Math.random() * THANKS_VOICES.length)]);
  closeDonate();
  setTitleNotice('THANK YOU, FREN  ·  ROSE GOLD EQUIPPED');
};

const pit = new Paddock(garage, () => state.store, NAPPLET, () => padActive ? 'pad' : isTouch ? 'touch' : 'keys');
el('ride').onclick = () => startRun();
el('logo').onclick = () => { selectTour('stone'); startRun(); };
el('identity').onclick = toggleIdentity;
el('prev-tour').onclick = () => cycleTour(-1);
el('next-tour').onclick = () => cycleTour(1);
for (const tour of TOURS) {
  document.querySelector<HTMLButtonElement>(`[data-race="${tour}"]`)!.onclick = () => selectTour(tour);
}
document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b,i) => { b.onclick = () => cycleMode(i - modeIndex); });
for (const page of ['boards','garage','guide'] as const) el(page).onclick = () => pit.open(page,selection);
el('retry').onclick = () => retryRun();
el('menu').onclick = () => returnToTitle();
el('challenge').onclick = () => { void shareResult(true); };
el('share').onclick = () => { void shareResult(false); };

let resultKey = '';
let menuIdentity: Identity | null = null;
let menuIdentityAt = 0;
// A shared cabinet asks once per player per session.
let callsign: Identity | null = null;
el('change-rider').onclick = () => {
  callsign = null;
  el('change-rider').hidden = true;
  label('pit-hint','Enter a name after your next top five ride');
};
function syncCabinet(): void {
  const title = state.phase === 'title' && !showcase;
  const result = state.phase === 'gameover' && !state.qualifies;
  const lobby = el('lobby');
  if (lobby.hidden === title) lobby.hidden = !title;
  if (el('results').hidden === result) el('results').hidden = !result;
  if (title) {
    if (!menuIdentity || !menuKey || state.time >= menuIdentityAt) {
      menuIdentity = getIdentity();
      menuIdentityAt = state.time + .5;
    }
    const identity = menuIdentity;
    const key = [selection, modeIndex, identity.mode, identity.name, padActive, Math.floor(Date.now()/86400000)].join('|');
    if (key !== menuKey) {
      showMenu({tour:selection, mode:modeIndex, identity, challenge, pad:padActive, napplet:NAPPLET, touch:isTouch});
      const same = callsign?.pubkey === identity.pubkey && callsign.mode === identity.mode;
      el('change-rider').hidden = !same;
      if (same && callsign) label('change-rider',callsign.name + '  ·  Change callsign');
      label('support-btn','♥ SUPPORT');
      menuKey = key;
    }
    const notice = state.time < state.titleNotice.until ? state.titleNotice.text : '';
    if (el('title-notice').hidden === !!notice) el('title-notice').hidden = !notice;
    label('title-notice', notice);
  }
  if (result && state.summary) {
    if (resultKey !== state.runId) {
      showResult({ summary:state.summary, race, grade:overallGrade(state.stageResults.filter(Boolean)),
        wins:cupWins, duels:world.rivalResults, medals:medals.length, bonus:state.finishBonus, best:previousBest,
        finalLeg:!!race.day || state.lastStageIndex === levelCount() - 1,
        target:race.day || state.lastStageIndex === levelCount() - 1 ? state.finishDistance : (state.lastStageIndex + 1) * STAGE_M,
        paint:paintEarned, friend:challenge, cheated:state.cheated, share:!NAPPLET && !state.cheated,
        ghost:!!recorded && !challenge, personal:state.runIdentity?.mode === 'nostr' });
      const pb = !state.cheated && !challenge && state.summary.score > previousBest;
      label('support-btn', pb ? '♥ SUPPORT THE RIDE' : '♥ SUPPORT');
      resultKey = state.runId;
    }
    label('result-status',resultNotice || state.submitStatus);
  }
}

async function shareResult(link: boolean): Promise<void> {
  if (!state.summary || !state.runIdentity || state.cheated || NAPPLET || (link && (!recorded || challenge))) return;
  const id = state.runId;
  const rider = { ...state.runIdentity, name: runName || state.runIdentity.name };
  const duel = world.rivalResults.length ? `${cupWins} / ${world.rivalResults.length} DUELS WON` : '';
  try {
    const notice = link && recorded && !challenge ? await shareChallenge(recorded,rider)
      : await shareRaceCard(race,state.summary,duel,rider,state.store?.get('title-art')?.canvas);
    if (id === state.runId) resultNotice = notice;
  } catch {
    if (id === state.runId) resultNotice = 'Could not share this ride. Try again.';
  }
}


for (const button of touchControlButtons) {
  button.addEventListener('pointerdown', e => {
    if (state.phase !== 'playing') return;
    e.preventDefault();
    unlockAudio();
    setActiveTouchControl(e.pointerId, button);
    try {
      button.setPointerCapture(e.pointerId);
    } catch {
      // Capture can fail if the pointer has already ended; the window fallback still releases it.
    }
  });
  button.addEventListener('pointermove', e => {
    if (!activeTouchControls.has(e.pointerId)) return;
    e.preventDefault();
    const nextButton = touchControlButtonFromTarget(document.elementFromPoint(e.clientX, e.clientY));
    if (nextButton) setActiveTouchControl(e.pointerId, nextButton);
  });
  button.addEventListener('pointerup', e => {
    e.preventDefault();
    releaseActiveTouchControl(e.pointerId);
  });
  button.addEventListener('pointercancel', e => {
    releaseActiveTouchControl(e.pointerId);
  });
  button.addEventListener('lostpointercapture', e => {
    releaseActiveTouchControl(e.pointerId);
  });
}
window.addEventListener('pointerup', e => releaseActiveTouchControl(e.pointerId));
window.addEventListener('pointercancel', e => releaseActiveTouchControl(e.pointerId));
// Losing focus (Cmd+Tab, a phone call, a system dialog) can eat keyup / touch
// end events — drop EVERY held input so steering can never latch on, and hold
// the run so nobody rides blind into the clock while they're away.
function clearAllInput(): void {
  previousSteer = 0;
  resetFlick(flick);
  keyboard.clear();
  pad.clearDrive();
  input.left = false;
  input.right = false;
  input.brake = false;
  input.throttle = true;
  clearTouchInput();
}
function onFocusLost(): void {
  dismissShowcase();
  clearAllInput();
  if (state.phase === 'playing') state.paused = true;
}
window.addEventListener('blur', onFocusLost);
window.addEventListener('pagehide', onFocusLost);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) onFocusLost();
  else menuIdle.reset();
});

// Diagonal-based UI scale so text is legible in both portrait and landscape.
// The diagonal alone under-sizes badly on phones: the buffer is dpr-doubled
// but the glass is small, so the 15px labels tuned on a 720p desktop land at
// ~8 CSS px. Floor the PERCEIVED scale on touch devices — the layouts are
// u-spaced and width-capped, so they grow coherently rather than overflowing.
function uiScale(): number {
  const u = Math.hypot(W, H) / 1468;
  if (!isTouch) return u;
  // renderScale, not devicePixelRatio: the buffer may be budget-capped below
  // the display density, and perceived text size is buffer px ÷ renderScale.
  return Math.max(u, 0.78 * renderScale);
}

/** Haptic pulse on touch devices; silently no-ops where unsupported. */
function vibrate(pattern: number | number[]): void {
  if (!isTouch || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(pattern);
  } catch {
    /* blocked by browser policy — purely a nicety */
  }
}

// ---- input -----------------------------------------------------------------

function onKeyDown(e: KeyboardEvent): void {
  const k = e.key.toLowerCase();
  if (document.getElementById('signet-login-dialog')?.getClientRects().length) return;
  padActive = false;
  if (pit.screen) {
    if (k === 'escape') pit.close();
    if (k === 'm') pit.navigate(PAD.garage);
    if (k === 'y') pit.navigate(PAD.boards);
    if (k === 'arrowleft' || k === 'arrowright') pit.navigate(k === 'arrowleft' ? PAD.left : PAD.right);
    if (k === 'enter' && document.activeElement === el('close-pit') && pit.screen === 'garage') {
      e.preventDefault();
      pit.navigate(PAD.accept);
    }
    return;
  }
  if (e.target instanceof HTMLButtonElement && (k === 'enter' || k === ' ')) {
    // Preserve native Tab + Enter activation. After a pointer selection,
    // Enter should launch the selected tour, not change it a second time.
    if (state.phase !== 'title' || !e.target.closest('#lobby') || e.target.matches(':focus-visible')) return;
    e.preventDefault();
  }
  if (e.repeat && (k === 'escape' || k === 'enter' || k === ' ' || k === '+')) return;
  // While the support modal is open it owns the keyboard: Escape/Enter close it,
  // and nothing leaks through to start a run behind it.
  if (donateOverlay && !donateOverlay.hidden) {
    if (k === 'escape' || k === 'enter') closeDonate();
    return;
  }
  if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' '].includes(k)) e.preventDefault();
  keyboard.press(e.code);

  // Escape pauses/resumes a run; Q from the pause screen abandons it.
  if (state.phase === 'playing') {
    if (k === 'escape') {
      setPaused(!state.paused);
      return;
    }
    if (state.paused && k === 'q') {
      quitRun();
      return;
    }
    // ++ cheat: two quick + presses skip to the next level (and flag the run
    // so it never claims on gamestr).
    if (!state.paused && k === '+') {
      if (state.time - state.lastPlusAt <= CHEAT_PLUS_WINDOW) {
        state.lastPlusAt = -1;
        skipLevelCheat();
      } else {
        state.lastPlusAt = state.time;
      }
      return;
    }
  }

  // The victory tableau lingers; Enter/space skips straight to the score card.
  if (state.phase === 'victory' && (k === 'enter' || k === ' ')) {
    state.phase = 'gameover';
    return;
  }

  if (state.phase === 'title') {
    if (k === 'enter' || k === ' ') startRun();
    else if (k === 'arrowleft' || k === 'a') { unlockAudio(); cycleMode(-1); }
    else if (k === 'arrowright' || k === 'd') { unlockAudio(); cycleMode(1); }
    else if (k === 'arrowup' || k === 'arrowdown' || k === 't') {
      unlockAudio();
      cycleTour(k === 'arrowup' ? -1 : 1);
    } else if (k === 'g') { pit.open('garage',selection);
    } else if (k === 'l') { pit.open('boards',selection);
    } else if (k === 'h') { pit.open('guide',selection);
    } else if (k === 'n') { unlockAudio(); toggleIdentity(); }
  } else if (state.phase === 'gameover') handleGameOverKey(e.key);
  // While typing a name, M is a letter — don't hijack it for mute.
  const typingName = state.phase === 'gameover' && state.qualifies;
  if (!typingName) {
    if (k === 'm') toggleMuted();
  }
}
function onKeyUp(e: KeyboardEvent): void {
  const k = e.key.toLowerCase();
  // macOS swallows the keyup of any key released while ⌘ is held, so that key
  // would stay "down" forever and the bike would grind into the verge. When
  // the Cmd key itself comes up, drop everything held.
  if (k === 'meta') keyboard.clear();
  else keyboard.release(e.code);
}
window.addEventListener('keydown', onKeyDown);
window.addEventListener('keyup', onKeyUp);

/** Map a viewport pointer position into canvas BUFFER coordinates (dpr-aware). */
function canvasPoint(clientX: number, clientY: number): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  const sx = canvas.width / (rect.width || 1);
  const sy = canvas.height / (rect.height || 1);
  return { x: (clientX - rect.left) * sx, y: (clientY - rect.top) * sy };
}

function pressNameKey(key: KeyRect): void {
  if (key.act === 'char' && key.ch) state.nameValue = appendChar(state.nameValue, key.ch);
  else if (key.act === 'space') state.nameValue = appendChar(state.nameValue, ' ');
  else if (key.act === 'del') state.nameValue = backspace(state.nameValue);
  else if (key.act === 'ok') confirmGameOver();
}

function pointerAction(clientX: number, clientY: number): void {
  // A tap on the victory tableau skips ahead to the score card.
  if (state.phase === 'victory') {
    state.phase = 'gameover';
    return;
  }
  if (state.phase !== 'gameover' || !state.summary) return;
  if (!state.qualifies) return;
  const { x, y } = canvasPoint(clientX, clientY);
  const key = nameKeyAt(nameEntryLayout().rects, x, y);
  nameCursor = -1;
  if (key) pressNameKey(key);
}

function updateTouchFromEvent(touches: TouchList): void {
  touchSteer = 0;
  touchBrake = false;
  for (let i = 0; i < touches.length; i += 1) {
    const t = touches[i];
    // Only touches that began on the canvas steer: the control clusters and the
    // pause and quit buttons own theirs.
    if (t.target !== canvas) continue;
    const x = (t.clientX / window.innerWidth);
    const y = (t.clientY / window.innerHeight);
    if (y < 0.35) touchBrake = true;
    else if (x < 0.5) touchSteer = -1;
    else touchSteer = 1;
  }
}
canvas.addEventListener('touchstart', e => {
  e.preventDefault();
  unlockAudio();
  if (state.phase === 'playing') {
    // A paused game must never trap a touch player — any tap resumes.
    if (state.paused) state.paused = false;
    else updateTouchFromEvent(e.touches);
  } else pointerAction(e.touches[0]?.clientX ?? 0, e.touches[0]?.clientY ?? 0);
}, { passive: false });
canvas.addEventListener('touchmove', e => {
  e.preventDefault();
  if (state.phase === 'playing') updateTouchFromEvent(e.touches);
}, { passive: false });
canvas.addEventListener('touchend', e => {
  e.preventDefault();
  if (state.phase === 'playing') updateTouchFromEvent(e.touches);
}, { passive: false });
// A system gesture (edge swipe, notification shade) CANCELS the touch rather
// than ending it — without this the last steer direction stays latched and the
// bike grinds into the barrier until the player taps again.
canvas.addEventListener('touchcancel', e => {
  if (state.phase === 'playing') updateTouchFromEvent(e.touches);
  else clearTouchInput();
});
canvas.addEventListener('mousedown', e => {
  unlockAudio();
  if (state.phase !== 'playing') pointerAction(e.clientX, e.clientY);
  else if (state.paused) state.paused = false;
});

// ---- pinch-zoom lockout -----------------------------------------------------
// This is a fixed-viewport arcade canvas: there is nothing to zoom into, and
// once a mobile browser zooms in there is no in-game way to get back out — the
// player is just stuck peering at a corner of the scene. The viewport meta's
// `user-scalable=no` stops this on Android but is IGNORED by iOS Safari (10+),
// and Safari also ignores `touch-action` for pinches (it scales the viewport,
// not the element), so the lockout has to live in JS. It takes several layers
// because no single hook sees every pinch on iOS:
//   1. `gesture*` events — Safari's own pinch pipeline.
//   2. Multi-finger touchstart — WebKit can start a pinch WITHOUT ever firing
//      gesturestart when the second thumb lands while the first is already
//      down steering, which is exactly how this game is held.
//   3. touchmove carrying a pinch `scale` — the same leak, caught mid-gesture.
//   4. ctrl+wheel — how iPadOS trackpads (and desktop browsers) pinch.
// Every touch guard stands down while the page IS zoomed, otherwise they would
// also block the pinch-OUT a trapped player needs to escape (that trap was the
// original "stuck zoomed in" bug); the automatic rescue below usually snaps
// the page back before anyone has to pinch at all.
const pageZoomed = (): boolean => (window.visualViewport?.scale ?? 1) > 1.02;
let fingersDown = 0;

for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, e => {
    if (!pageZoomed()) e.preventDefault();
  }, { passive: false, capture: true });
}
document.addEventListener('touchstart', e => {
  fingersDown = e.touches.length;
  if (e.touches.length > 1 && !pageZoomed()) e.preventDefault();
}, { passive: false, capture: true });
document.addEventListener('touchmove', e => {
  const scale = (e as TouchEvent & { scale?: number }).scale;
  if (scale !== undefined && scale !== 1 && !pageZoomed()) e.preventDefault();
}, { passive: false, capture: true });
// Double-tap smart-zoom rides a third pipeline and fires no gesture events at
// all. Buttons and links already opt out via `touch-action` (which iOS honours
// for double-tap, unlike pinch), and eating THEIR touchend would kill the
// click they synthesise — so only rapid re-taps on everything else are
// suppressed. A double-tap while zoomed is left alone: on iOS it zooms back
// OUT, which is one more escape hatch.
let lastTapEnd = 0;
document.addEventListener('touchend', e => {
  fingersDown = e.touches.length;
  const interactive = e.target instanceof Element && e.target.closest('button, a') !== null;
  if (!interactive && !pageZoomed() && e.timeStamp - lastTapEnd < 350) e.preventDefault();
  lastTapEnd = e.timeStamp;
  if (e.touches.length === 0) scheduleZoomRescue();
}, { passive: false, capture: true });
document.addEventListener('touchcancel', e => {
  fingersDown = e.touches.length;
  if (e.touches.length === 0) scheduleZoomRescue();
}, { passive: true, capture: true });
document.addEventListener('wheel', e => {
  if (e.ctrlKey) e.preventDefault();
}, { passive: false, capture: true });

// ---- zoom rescue --------------------------------------------------------------
// Prevention is best-effort — Safari has changed the pinch rules more than
// once, and a zoom that lands before this module runs (mid page-load) predates
// every guard above. If the page is still zoomed once all fingers lift,
// re-inserting the viewport <meta> forces WebKit to reprocess it, which snaps
// the page back to maximum-scale=1. (Mutating `content` in place is not
// enough: WebKit ignores viewport updates once a user zoom has latched.)
let viewportMeta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
let zoomRescueTimer: number | undefined;
function rescueZoom(): void {
  if (fingersDown > 0 || !pageZoomed() || !viewportMeta) return;
  const fresh = viewportMeta.cloneNode(true) as HTMLMetaElement;
  viewportMeta.remove();
  document.head.appendChild(fresh);
  viewportMeta = fresh;
}
function scheduleZoomRescue(): void {
  window.clearTimeout(zoomRescueTimer);
  zoomRescueTimer = window.setTimeout(rescueZoom, 250);
}
window.visualViewport?.addEventListener('resize', scheduleZoomRescue);
scheduleZoomRescue();

// ---- gamepad ----------------------------------------------------------------
// Polled alongside keys/touch: left stick or d-pad steers, bottom/left face
// button or either trigger brakes, and face/Start buttons advance the menus
// (edge-detected so a held button doesn't machine-gun through screens).

function pollPad(): void {
  let pads: readonly (Gamepad | null)[] = [];
  try { pads = navigator.getGamepads?.() ?? []; } catch { /* sandboxed frame */ }
  const edge = pad.sample(pads);
  // A phone controller and a napplet shell pad use this same input path.
  // Wait for neutral so a stick crossing two thresholds in a single motion
  // cannot wake the cabinet and then change the difficulty.
  if (state.phase === 'title' && (pad.held || pads.some(p => p?.connected &&
    (p.buttons.some(b => b.pressed) || Math.abs(p.axes[0]) > .24 || Math.abs(p.axes[1]) > .24)))) {
    if (dismissShowcase()) {
      padActive = true;
      padWakeHeld = true;
    }
    if (padWakeHeld) return;
  } else padWakeHeld = false;
  if (!edge || document.hidden || document.getElementById('signet-login-dialog')?.getClientRects().length) return;
  padActive = true;
  const accept = edge & (PAD.accept | PAD.start);
  if (donateOverlay && !donateOverlay.hidden) {
    if (edge & (PAD.back | PAD.start)) closeDonate();
    else {
      const choices = Array.from(donateOverlay.querySelectorAll<HTMLElement>('button, a')).filter(b => b.offsetWidth);
      const index = choices.indexOf(document.activeElement as HTMLElement);
      const step = edge & (PAD.up | PAD.left) ? -1 : 1;
      if (edge & PAD.accept) choices[index]?.click();
      else choices[(Math.max(index,0) + step + choices.length) % choices.length]?.focus();
    }
    return;
  }
  if (pit.screen) return pit.navigate(edge);
  if (state.phase === 'title') {
    if (edge & PAD.left) cycleMode(-1);
    if (edge & PAD.right) cycleMode(1);
    if (edge & (PAD.up | PAD.prev)) cycleTour(-1);
    if (edge & (PAD.down | PAD.next)) cycleTour(1);
    if (edge & PAD.garage) pit.open('garage',selection);
    else if (edge & PAD.boards) pit.open('boards',selection);
    else if (edge & PAD.back) pit.open('guide',selection);
    else if (edge & PAD.select) openDonate();
    else if (accept) startRun();
  } else if (state.phase === 'playing') {
    if (edge & PAD.start) setPaused(!state.paused);
    else if (state.paused && (edge & PAD.back)) quitRun();
    else if (state.paused && accept) setPaused(false);
  } else if (state.phase === 'victory' && accept) {
    state.phase = 'gameover';
  } else if (state.phase === 'gameover' && state.qualifies) {
    const keys = nameEntryLayout().rects;
    if (nameCursor < 0) nameCursor = keys.length - 1;
    const dx = Number(!!(edge & PAD.right)) - Number(!!(edge & PAD.left));
    const dy = Number(!!(edge & PAD.down)) - Number(!!(edge & PAD.up));
    if (dx || dy) nameCursor = moveCursor(keys, nameCursor, dx, dx ? 0 : dy);
    if (edge & PAD.start) confirmGameOver();
    else if (edge & PAD.accept) pressNameKey(keys[nameCursor]);
    else if (edge & PAD.back) state.nameValue = backspace(state.nameValue);
  } else if (state.phase === 'gameover') {
    if (accept) retryRun();
    else if (edge & PAD.back) returnToTitle();
    else if (edge & PAD.garage && !el('challenge').hidden) el('challenge').click();
    else if (edge & PAD.boards) el('share').click();
    else if (edge & PAD.select) openDonate();
  }
}

function readInput(): void {
  const touch = controlButtonSteer() || touchSteer;
  keyboard.applyTo(input);
  const steer = keyboard.direction() || touch || pad.steer;
  releaseSteer(player, previousSteer, steer);
  previousSteer = steer;
  input.left = steer < 0;
  input.right = steer > 0;
  input.magnitude = Math.abs(steer);
  input.brake = input.brake || touchBrake || isControlSlowActive() || !!(pad.drive & PAD.brake);
  input.throttle = !input.brake;
}

// ---- run lifecycle ---------------------------------------------------------

// Longest a run start waits for its tour's opening horizons: past this the run
// goes ahead on the code-drawn backdrop while they keep arriving.
const TOUR_ART_BAIL_MS = 20_000;
let tourGate = false;

function startRun(tour: TourId = selectedTour, daily = tour === 'grand' && selection === 'daily'): void {
  if (dismissShowcase()) return;
  if (tourGate || pit.screen || (donateOverlay && !donateOverlay.hidden)) return;
  (document.activeElement as HTMLElement | null)?.blur();
  const pendingRace = challenge?.race ?? (daily ? dailyRace() : { tour, mode:modeIndex, seed:Date.now() >>> 0 });
  race = pendingRace;
  const pending = state.store
    ? ensureTourArt(state.store, tour, {
      streamRest: true,
      onProgress: (done, total) => { state.loadDone = done; state.loadTotal = total; },
    })
    : null;
  if (!pending) {
    beginRun(tour);
    return;
  }
  // Reuse the loading screen and bar. Audio is unlocked inside the player's
  // gesture, before the wait, so the run's music can still start after it.
  unlockAudio();
  tourGate = true;
  state.loadDone = 0;
  state.loadTotal = 1;
  state.phase = 'loading';
  let bail: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>(resolve => { bail = setTimeout(resolve, TOUR_ART_BAIL_MS); });
  void Promise.race([pending, timeout]).finally(() => {
    clearTimeout(bail);
    tourGate = false;
    if (state.store) void ensureTourArt(state.store, tour, { streamRest: true });
    beginRun(tour);
  });
}

function beginRun(tour: TourId = selectedTour): void {
  // Menu navigation and the previous run's lateral momentum must never leak
  // into a fresh race. Both used to make the bike veer with no key held.
  clearAllInput();
  unlockAudio();
  // A run always opens on its tour's first region — start that region's bed
  // (score.distance still holds the LAST run here, so don't use stageMusicUrl).
  startMusic(STAGE_MUSIC[tour][0] ?? MUSIC_URL);
  // Warm EVERY bed the tour will play, right now: the run's start absorbs the
  // fetches (once a bed has been fetched in full, the service worker serves it
  // from Cache Storage, offline too) instead of the network spiking mid-run at
  // each checkpoint — which on a phone connection was another face of "it goes
  // laggy while you ride".
  for (const bed of Object.values(STAGE_MUSIC[tour])) if (bed) preloadMusic(bed);
  // The stone tour's short goal-screen sting is tiny — warm it up front so it's
  // ready the instant the rider crosses the 600B YEARS BC finish.
  if (tour === 'stone') preloadMusic(STONE_VICTORY_URL);
  for (const url of Object.values(VOICE)) if (url) preloadVoiceClip(url);
  for (const url of Object.values(STING)) preloadVoiceClip(url);
  playSfx('rev', 1);
  player.z = 0;
  player.x = 0;
  player.vx = 0;
  player.maxSpeed = BASE_MAX_SPEED;
  player.offRoad = false;
  player.speed = player.maxSpeed * 0.35;
  player.lean = 0;
  player.hair = player.hairVelocity = 0;
  state.runStartedAt = Date.now();
  // A download can straddle midnight. Lock the seed to actual launch.
  if (race.day && !challenge) race = dailyRace(state.runStartedAt);
  const mode = MODES[race.mode];
  board = loadBoard(race.day ? 'daily' : tour, race.day);
  recorder = new GhostRecorder();
  recorder.sample(0, 0, 0, 0);
  rivalGhost = challenge ?? (garage.ghost ? bestGhost(race) : null);
  if (rivalGhost) race = rivalGhost.race;
  previousBest = bestMetrics(race)?.score ?? 0;
  cupWins = 0;
  nameCursor = -1;
  runName = '';
  livery = garage.colour;
  resultNotice = '';
  resultKey = '';
  recorded = null;
  paintEarned = [];
  state.checkpoint = '';
  state.checkpointDetail = '';
  state.tickAccum = 0;
  state.summary = null;
  state.qualifies = false;
  // The tour must be active BEFORE the world resets: traffic rosters and
  // scenery kits are resolved through the active tour's stage data.
  setActiveTour(tour);
  // …and the tour picks its road: the stone age rides its own drift valley.
  // Swapped before resetWorld/alignFinishToStraight, which both read the track.
  track = tour === 'stone' ? stoneTrack : roadTrack;
  timer = createTimer(DEFAULT_TIMER);
  score = createScore(mode.scoreMul);
  legStart = { ...score };
  medals = [];
  world.mods.density = mode.density;
  world.mods.speed = mode.speed;
  world.rng = makeRng(race.seed);
  world.lastTrailOffset = 0;
  resetWorld(world, player, track, { rival: tour === 'grand' && !race.day, dailySeed:race.day ? race.seed : undefined });
  world.pickups.push(...openingPickups(race));
  state.invuln = INVULN_TIME;
  state.wipeout = 0;
  state.spinTimer = 0;
  state.runTime = 0;
  state.lastMilestoneKm = 0;
  state.lastStageIndex = 0;
  state.lastGateSpawned = 0;
  state.finishSpawned = false;
  // Land the finish tape at the end of a straight so the arch reads from far out
  // (the nominal distance falls mid-corner — see alignFinishToStraight). The
  // stone track is mostly monster corners, so give the search a longer leash —
  // the nearest straight can be further away than on the Riviera loop.
  state.finishDistance = race.day ? STAGE_M : alignFinishToStraight(track, finishDistanceM(), 260, tour === 'stone' ? 2600 : 900);
  state.outcome = 'time';
  state.finishBonus = 0;
  state.finishTimeLeft = 0;
  state.confettiAccum = 0;
  state.fireworkAccum = 0;
  state.victoryTime = 0;
  state.canAccum = 0;
  state.roseAccum = 0;
  state.emergencyArmed = true;
  state.timeFrozen = 0;
  state.voiceCooldown = 0;
  state.stingCooldown = 0;
  state.popups = [];
  state.banner = null;
  state.hitStop = 0;
  state.impactFlash = false;
  state.sparks = [];
  state.fireworks = [];
  state.flash = 0;
  state.boost = 0;
  state.beerAccum = 0;
  state.beerSpeed = 0;
  state.beerWobble = 0;
  state.pillAccum = 0;
  state.holeAccum = 0;
  state.sacredAccum = 0;
  state.shroomAccum = 0;
  state.shroom = 0;
  state.shield = false;
  state.drafting = 0;
  state.draftCharge = 0;
  state.slingshot = 0;
  state.slingCooldown = 0;
  state.flow = createFlow();
  state.stageStartedAt = 0;
  state.stageStartCrashes = 0;
  state.stageFlowPeak = 0;
  state.stageResults = [];
  state.rivalIntro = tour === 'grand' || challenge ? 3.2 : 0;
  if (challenge || race.day) {
    state.checkpoint = challenge ? 'RACE A FREN' : 'DAILY FREN  /  4.2 KM';
    state.checkpointDetail = challenge ? `BEAT ${challenge.name}  ·  ${challenge.score.toLocaleString('en-GB')}` : `${race.day}   ·   ONE STAGE   ·   CLASSIC`;
  }
  state.rivalResult = null;
  state.stoneAge = tour === 'stone';
  state.tour = tour;
  state.joints = 0;
  state.stones = 0;
  state.stoneGrip = 0;
  resetGearbox();
  resetDrift(player);
  resetFlick(flick);
  state.enclosure = 0;
  state.camYaw = 0;
  state.camRoll = 0;
  state.camX = 0;
  state.smoke = [];
  state.smokeAccum = 0;
  state.driftArea = 0;
  state.driftHeld = 0;
  state.wasDrifting = false;
  state.driftHintShown = false;
  resetBendHold(state.bend);
  player.maxSpeed = BASE_MAX_SPEED;
  state.runId = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  state.runIdentity = getIdentity();
  state.runFinishedAt = 0;
  state.submitted = false;
  state.submitStatus = '';
  state.cheated = false;
  state.lastPlusAt = -1;
  state.paused = false;
  state.phase = 'playing';
  // The prehistoric tour still announces itself as the timeline shatters —
  // it's a regular tour now, but the entrance kept its drama.
  if (tour === 'stone') {
    playSfx('milestone', 1);
    playSfx('combo', 0.9, 0.7);
    addPopup(state.popups, 'THE TIMELINE BREAKS!', W / 2, H * 0.3, '#ffd23f', 2.4);
    addPopup(state.popups, '600 BILLION YEARS BC', W / 2, H * 0.38, '#8fe6c4', 2.8);
    addPopup(state.popups, 'TWO CAVEMEN · ONE BROKEN TIMELINE', W / 2, H * 0.45, '#ff9d2e', 3.2);
  }
}

// ---- race verdict -----------------------------------------------------------

function settleRace(summary: RunSummary): void {
  state.summary = summary;
  // Challenge replays are informal matches. A shared seed or a level skip
  // can never unlock paint, become a PB, or put a rider on a ranked board.
  if (state.cheated || challenge) {
    state.qualifies = false;
    return;
  }
  recorded = recorder.finish(race, summary);
  saveResult(race, summary, recorded);
  paintEarned = garage.award(summary, cupWins, !!race.day, medals);
  state.qualifies = summary.score > 0 && qualifies(board, summary.score);
  if (state.qualifies && callsign && state.runIdentity?.mode === callsign.mode && state.runIdentity.pubkey === callsign.pubkey) {
    saveCallsign(callsign.name);
  } else if (state.qualifies && padActive) nameCursor = nameEntryLayout().rects.length - 1;
}

function returnToTitle(): void {
  if (state.phase !== 'gameover' || state.qualifies) return;
  state.phase = 'title';
  menuKey = '';
  challenge = null;
  (document.activeElement as HTMLElement | null)?.blur();
}

function retryRun(): void {
  if (state.phase !== 'gameover' || state.qualifies) return;
  startRun(state.tour, !!race.day);
}

// ---- gamestr submission ------------------------------------------------------

function setTitleNotice(text: string, seconds = 4): void {
  state.titleNotice = { text, until: state.time + seconds };
}

/**
 * Hand the finished run to the gamestr claim service exactly once (it signs
 * the board event with the GAME key after plausibility checks). For a
 * board-qualifying run this is deferred to confirmGameOver so the typed
 * callsign rides along on the event (and renames the guest profile).
 */
function submitRunScore(playerName?: string): void {
  if (state.submitted || !state.summary) return;
  if (challenge || NAPPLET) {
    state.submitted = true;
    state.submitStatus = challenge ? 'FRIENDLY MATCH  ·  UNRANKED' : 'LOCAL RIDE';
    if (!challenge && !state.cheated && playerName) renameGuest(playerName);
    return;
  }
  if (state.cheated) {
    state.submitted = true;
    state.submitStatus = 'CHEAT USED — SCORE NOT SENT TO GAMESTR';
    setTitleNotice(state.submitStatus);
    return;
  }
  state.submitted = true;
  let identity = state.runIdentity ?? getIdentity();
  const name = playerName ?? identity.name;
  if (identity.mode === 'guest' && playerName) {
    // The first callsign creates a guest profile. Pin the new key only if
    // the selected rider hasn't changed since launch.
    const current = getIdentity();
    if (current.mode === 'guest' && current.pubkey === identity.pubkey) {
      renameGuest(playerName);
      identity = state.runIdentity = getIdentity();
    }
  }
  state.submitStatus = 'CLAIMING ON GAMESTR…';
  const summary = state.summary;
  // Capture this completed run before any asynchronous work or a new run.
  const options = {
    runId: state.runId,
    playerName: name,
    level: race.day ? 1 : stageIndexAt(summary.distanceM) + 1,
    tour: race.day ? 'daily' as const : state.tour,
    startedAt: state.runStartedAt,
    finishedAt: state.runFinishedAt || Date.now(),
    endedBy: state.outcome,
  };
  void (btcFetch ?? Promise.resolve<BtcSnapshot>({}))
    .then(btc => submitScore(summary, {
      ...options, btcBlock: btc.block, btcUsdCents: btc.usdCents,
    }, identity))
    .then(result => {
      if (result && result.status !== 'rejected') void fetchGlobalBoard(5, true, options.tour).catch(() => undefined);
      if (state.runId !== options.runId) return;
      // Each outcome gets its own words: "the service refused", "the service
      // never heard about it" and "published as a different key" are different
      // failures, and blurring them cost days of silent score loss once.
      state.submitStatus = result === null
        ? 'SCORE KEPT LOCAL — NO CLAIM SERVICE'
        : result.status === 'rejected'
          ? `GAMESTR REFUSED THE RUN — ${(result.error ?? 'rejected').toUpperCase()}`
          : result.status === 'published'
            ? `SCORE ON GAMESTR ✓  ${result.ok}/${result.total} relays${state.stoneAge ? ' — BC BOARD' : ''}`
            : 'SCORE ACCEPTED — PUBLISHING SOON';
      setTitleNotice(state.submitStatus);
    })
    .catch((error: unknown) => {
      if (state.runId !== options.runId) return;
      state.submitStatus = identity.mode === 'nostr' && error instanceof ScoreSigningError
        ? error.saved ? 'PERSONAL SCORE KEPT LOCAL — RECONNECT NOSTR' : 'PERSONAL SCORE LOCAL — RETRY COULD NOT BE SAVED'
        : 'SCORE KEPT LOCAL';
      setTitleNotice(state.submitStatus);
    });
}

// Saved public receipts stay with their original account across reloads.
const recoveryPanel = document.createElement('section');
recoveryPanel.id = 'personal-score-recovery';
recoveryPanel.setAttribute('aria-label', 'Saved personal score');
recoveryPanel.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:20;width:min(520px,calc(100vw - 24px));box-sizing:border-box;padding:10px;background:#071423;color:#fff;border:1px solid #9fd0ff;border-radius:8px;font:14px system-ui;text-align:center;';
const recoveryText = document.createElement('p');
recoveryText.style.cssText = 'margin:0 0 8px;';
recoveryText.setAttribute('role', 'status');
const savedRunSelect = document.createElement('select');
savedRunSelect.setAttribute('aria-label', 'Saved personal run');
savedRunSelect.style.cssText = 'min-height:44px;max-width:100%;padding:8px;margin:2px;background:#10273e;color:white;border:1px solid #9fd0ff;font:inherit;';
let selectedSavedRun = '';
savedRunSelect.addEventListener('change', () => { selectedSavedRun = savedRunSelect.value; refreshRecoveryControls(); });
const retryButton = document.createElement('button');
retryButton.textContent = 'RETRY SCORE';
const reconnectButton = document.createElement('button');
const removeButton = document.createElement('button');
removeButton.textContent = 'REMOVE SELECTED RUN';
for (const button of [retryButton, reconnectButton, removeButton]) button.style.cssText = 'min-height:44px;padding:8px 12px;margin:2px;border-radius:5px;background:#10273e;color:white;border:1px solid #9fd0ff;font:inherit;cursor:pointer;';
recoveryPanel.append(recoveryText, savedRunSelect, retryButton, reconnectButton, removeButton);
recoveryPanel.hidden = true;
recoveryPanel.addEventListener('keydown', event => event.stopPropagation());
document.body.append(recoveryPanel);
let recoveryBusy = false;
let recoveryRefreshAt = 0;
let recoveryNotice: { pubkey: string; runId: string; text: string } | null = null;
function refreshRecoveryControls(): void {
  const receipts = pendingPersonalScores();
  if (!receipts.length) { recoveryPanel.hidden = true; return; }
  const identity = getIdentity();
  const ownReceipts = receipts.filter(receipt => identity.mode === 'nostr' && receipt.pubkey === identity.pubkey);
  const own = ownReceipts.find(receipt => receipt.options.runId === selectedSavedRun) ?? ownReceipts[0];
  selectedSavedRun = own?.options.runId ?? '';
  const optionsKey = JSON.stringify(ownReceipts.map(receipt => [receipt.options.runId, receipt.summary.score]));
  if (savedRunSelect.dataset.options !== optionsKey) {
    savedRunSelect.replaceChildren(...ownReceipts.map(receipt => {
      const option = document.createElement('option');
      option.value = receipt.options.runId;
      option.textContent = `${receipt.summary.score.toLocaleString()} points · ${new Date(receipt.options.finishedAt).toLocaleString()}`;
      return option;
    }));
    savedRunSelect.dataset.options = optionsKey;
  }
  savedRunSelect.value = selectedSavedRun;
  savedRunSelect.hidden = ownReceipts.length < 2;
  savedRunSelect.disabled = recoveryBusy;
  recoveryPanel.hidden = receipts.length === 0 || (state.phase !== 'title' && state.phase !== 'gameover') || state.qualifies || !!pit.screen || document.body.classList.contains('donate-open');
  retryButton.hidden = !own;
  const pending = !!own && personalScoreIsPending(own.pubkey, own.options.runId);
  retryButton.disabled = recoveryBusy || pending;
  removeButton.hidden = !own;
  removeButton.disabled = recoveryBusy || pending;
  reconnectButton.disabled = recoveryBusy;
  reconnectButton.textContent = (own ?? receipts[0])?.arcade ? 'RECONNECT IN ARCADE' : 'RECONNECT NOSTR';
  if (!recoveryBusy) recoveryText.textContent = pending
    ? 'PERSONAL SCORE SUBMISSION IN PROGRESS — finish the current approval or wait for its result.'
    : own && recoveryNotice?.pubkey === own.pubkey && recoveryNotice.runId === own.options.runId
    ? recoveryNotice.text
    : own
    ? `PERSONAL SCORE ${own.summary.score.toLocaleString()} WAITING — retry with this account.`
    : 'PERSONAL SCORE WAITING — reconnect its original Nostr account.';
}
retryButton.addEventListener('click', () => {
  if (recoveryBusy) return;
  const identity = getIdentity();
  const receipts = pendingPersonalScores().filter(item => identity.mode === 'nostr' && item.pubkey === identity.pubkey);
  const receipt = receipts.find(item => item.options.runId === selectedSavedRun) ?? receipts[0];
  if (!receipt || personalScoreIsPending(receipt.pubkey, receipt.options.runId)) return;
  recoveryBusy = true;
  refreshRecoveryControls();
  recoveryText.textContent = 'PUBLISHING PERSONAL SCORE…';
  void retryPersonalScore(receipt).then(result => {
    const rejectionNotice = result?.status === 'rejected'
      ? ({ run_conflict: 'This run differs from its first accepted details. Its saved copy is kept; you can remove it if you no longer need it.',
          recovery_event_missing: 'The older server record cannot be retried safely. Its saved copy is kept; you can remove it if you no longer need it.' } as Record<string, string>)[result.error ?? '']
      : undefined;
    recoveryNotice = rejectionNotice
      ? { pubkey: receipt.pubkey, runId: receipt.options.runId, text: rejectionNotice }
      : result?.reason === 'below_best'
      ? { pubkey: receipt.pubkey, runId: receipt.options.runId, text: 'A better run is already accepted. This run cannot replace it. You can remove its saved retry copy.' }
      : null;
    setTitleNotice(result?.status === 'published' ? 'PERSONAL SCORE ON GAMESTR ✓'
      : result?.status === 'rejected' ? `PERSONAL SCORE REFUSED — ${result.error ?? 'REJECTED'}`
      : 'PERSONAL SCORE STILL WAITING');
  }).catch(() => setTitleNotice('PERSONAL SCORE WAITING — RECONNECT THE ORIGINAL ACCOUNT'))
    .finally(() => { recoveryBusy = false; refreshRecoveryControls(); });
});
removeButton.addEventListener('click', () => {
  if (recoveryBusy) return;
  const identity = getIdentity();
  const receipt = pendingPersonalScores().find(item => identity.mode === 'nostr' && item.pubkey === identity.pubkey
    && item.options.runId === selectedSavedRun);
  if (!receipt) return;
  let confirmed = false;
  const removed = discardSavedPersonalScore(receipt, () => confirmed = window.confirm(
    `Remove this saved ${receipt.summary.score.toLocaleString()}-point run?\n\nThis removes its retry copy from this device and cannot be undone. Any published score stays on the leaderboard.`));
  if (removed) recoveryNotice = null;
  else if (confirmed) recoveryNotice = { pubkey: receipt.pubkey, runId: receipt.options.runId,
    text: 'The saved run could not be removed. Its retry copy is still kept on this device.' };
  refreshRecoveryControls();
});
reconnectButton.addEventListener('click', () => {
  if (recoveryBusy) return;
  const identity = getIdentity();
  const receipts = pendingPersonalScores();
  const receipt = receipts.find(item => identity.mode === 'nostr' && item.pubkey === identity.pubkey) ?? receipts[0];
  if (!receipt) return;
  if (receipt.arcade) {
    window.location.assign('https://arcade.600.wtf/game/hang-on-fren');
    return;
  }
  recoveryBusy = true;
  refreshRecoveryControls();
  void connectNostr().finally(() => { recoveryBusy = false; refreshRecoveryControls(); });
});

/** Toggle guest ↔ nostr identity from the title screen (N or tap). The nostr
 *  path opens the signet-login picker (extension / QR / bunker / nsec /
 *  Amber), so it works on phones with no extension. */
function toggleIdentity(): void {
  if (NAPPLET) {
    setTitleNotice('NOSTR SIGN-IN LIVES IN THE WEB VERSION');
    return;
  }
  if (getIdentity().mode === 'guest') {
    setTitleNotice('SIGN IN WITH NOSTR — PICK A METHOD…', 180);
    void connectNostr().then(pk => {
      setTitleNotice(pk ? 'NOSTR CONNECTED — SCORES CLAIM AS YOU' : 'SIGN-IN CANCELLED — STAYING GUEST');
    });
  } else {
    useGuestMode();
    setTitleNotice('GUEST MODE — LOCAL KEY CLAIMS YOUR SCORES');
  }
  playSfx('combo', 0.7, 1.2);
}

/**
 * The ++ cheat: teleport to the next stage boundary (or the finish line on the
 * last leg). The normal checkpoint/finish logic fires off the new distance next
 * frame, so region, music, clock bonus and popups all turn over as usual. No
 * distance points are awarded for the skipped road, and the run is flagged so
 * it stays out of all standings, records and rewards.
 */
function skipLevelCheat(): void {
  if (state.phase !== 'playing' || state.paused) return;
  const target = Math.min((stageIndexAt(score.distance) + 1) * STAGE_M, state.finishDistance);
  const firstUse = !state.cheated;
  state.cheated = true;
  score.distance = target;
  player.z = (target * 100) % track.length;
  // Keep the world's odometer in step: traffic rosters and scenery hitboxes
  // resolve off it, and a lagging odometer would mismatch the drawn region.
  world.odometerM = target;
  // Boundaries we jumped clean over can't spawn their gate arches any more —
  // mark them handled so later gates (and the finish arch) still appear.
  state.lastGateSpawned = Math.max(state.lastGateSpawned, stageIndexAt(target));
  state.lastMilestoneKm = Math.floor(target / 1000);
  playSfx('combo', 0.9, 1.5);
  addPopup(state.popups, 'LEVEL SKIP!', W / 2, H * 0.42, '#ffd76b', 1.4);
  if (firstUse) {
    addPopup(state.popups, 'CHEAT ON — THIS RUN STAYS OFF GAMESTR', W / 2, H * 0.48, '#ff9b9b', 2.2);
  }
}

/** Abandon the run from the pause screen — no score entry, straight home. */
function quitRun(): void {
  state.paused = false;
  state.banner = null;
  state.hitStop = 0;
  state.impactFlash = false;
  state.phase = 'title';
  menuKey = '';
  startMusic(MUSIC_URL); // the title always rides the main theme
  playSfx('milestone', 0.6, 0.8);
}

/**
 * The 42s "treat" slot: usually a rose, but sometimes a Neon-Sentinel-flavoured
 * special. Weighted so roses stay the headline and the rare ones feel rare.
 */
function pickTreatKind(): PickupKind {
  const r = world.rng();
  // The stone age has its own vices: joints headline, timelock crystals and
  // the odd fly agaric / shield fill out the lottery. No cake in 600 billion BC.
  if (getActiveTour() === 'stone') {
    if (r < 0.45) return 'joint';
    if (r < 0.7) return 'crystal';
    if (r < 0.85) return 'shroom';
    return 'shield';
  }
  // The Taj Mahal finale of the world tour is one long rose garden — its treat
  // slot is nearly all roses (with cake keeping the ceremony fed).
  if (roseRichAt(score.distance)) {
    if (r < 0.78) return 'rose';
    if (r < 0.87) return 'cake';
    if (r < 0.95) return 'wholecake';
    return 'fourtwenty';
  }
  if (r < 0.33) return 'rose';
  if (r < 0.46) return 'cake';
  if (r < 0.57) return 'meme';
  if (r < 0.67) return 'shield';
  if (r < 0.75) return 'wholecake';
  if (r < 0.83) return 'ath';
  if (r < 0.90) return 'timelock';
  if (r < 0.96) return 'fiatnam';
  return 'fourtwenty';
}

/** Play a pickup voice one-liner, rate-limited so they never talk over each other. */
function playVoice(kind: PickupKind): void {
  const url = VOICE[kind];
  if (!url || state.voiceCooldown > 0) return;
  playVoiceClip(url, 1);
  state.voiceCooldown = VOICE_COOLDOWN;
}

/** Fire an arcade vocal sting, rate-limited so it stays a treat, not a nag. */
function playSting(url: string, gain = 1): void {
  if (state.stingCooldown > 0) return;
  playVoiceClip(url, gain);
  state.stingCooldown = STING_COOLDOWN;
}

function rewardFlow(amount: number, hold = 1.45): void {
  const tierUp = gainFlow(state.flow, amount, hold);
  state.stageFlowPeak = Math.max(state.stageFlowPeak, state.flow.value);
  if (tierUp) {
    playSfx('combo', 0.8, flowMultiplier(state.flow));
    addPopup(
      state.popups,
      `FREN FLOW — ${flowLabel(state.flow)}  x${flowMultiplier(state.flow).toFixed(2)}`,
      W / 2,
      H * 0.56,
      '#ffd76b',
      1.25,
    );
  }
}

function finishStage(stageIndex: number, rivalGap: number | null): StageResult {
  const existing = state.stageResults[stageIndex];
  if (existing) return existing;
  const result = gradeStage({
    elapsedS: Math.max(0, state.runTime - state.stageStartedAt),
    crashes: Math.max(0, score.crashes - state.stageStartCrashes),
    peakFlow: Math.max(state.stageFlowPeak, state.flow.value),
    rivalGapM: rivalGap,
  });
  if (regionalGoal() && goalMet(stageIndex, legStart, score, result.peakFlow, result.elapsedS)) {
    medals.push(stageIndex);
    if (!garage.medals.has(stageIndex)) playSfx('combo', .8, 1.45);
  }
  legStart = { ...score };
  state.stageResults[stageIndex] = result;
  state.stageStartedAt = state.runTime;
  state.stageStartCrashes = score.crashes;
  state.stageFlowPeak = state.flow.value;
  return result;
}

function settleDuel(): DuelResult | null {
  const result = finishDuel(world, player, track, state.runTime, score.distance);
  if (!result) return null;
  state.rivalResult = result;
  if (result.won) {
    cupWins++;
    rewardFlow(25, 2.4);
    if (result.duel.startM === 0) addStuntBonus(score, RIVAL_WIN_BONUS, flowMultiplier(state.flow));
    playSfx('overtake', 1, 1.3);
    vibrate([30, 35, 70]);
  } else playSfx('nearMiss', 0.8, 0.75);
  return result;
}

/** How long the whole simulation holds still at the moment of a wipeout. The
 *  clock, physics and world all wait, so the freeze costs the rider nothing and
 *  gives nothing back: it is a beat on the screen, not a change to the run. */
const HIT_STOP_S = 0.08;

/** Show a banner; false when a live banner of higher priority already holds the slot. */
function showBanner(kind: keyof typeof BANNER_KINDS, text: string, color: string): boolean {
  const next = makeBanner(kind, text, color);
  state.banner = offerBanner(state.banner, next);
  return state.banner === next;
}

// A wipeout is now purely a momentary spin-out: you lose your momentum and your
// pickup streak, which costs you time on the clock — but it NO LONGER ends the
// run. The clock is the only thing that can finish you (out of time), so runs
// end when the timer expires, never on a tally of crashes.
function startWipeout(reason: 'crash' | 'spin' = 'crash'): void {
  if (state.wipeout > 0) return;
  state.wipeout = 0.0001;
  state.spinTimer = SPIN_TIME;
  state.drafting = 0;
  state.draftCharge = 0;
  state.slingshot = 0;
  // Any slide in progress is FORFEIT. A drift only pays when it is caught, so
  // binning it has to cost you the whole thing — otherwise the cheapest way to
  // farm drift points would be to wind one up and throw it at the scenery.
  forfeitDrift();
  breakFlow(state.flow);
  registerCrash(score);
  playSfx('crash', 1.1);
  playSfx('wipeout', 0.9);
  vibrate([60, 40, 90]);
  // The beat: hold the sim still for a moment, flash once, and say it big.
  state.hitStop = HIT_STOP_S;
  state.impactFlash = true;
  showBanner('wipeout', reason === 'spin' ? 'SPUN IT!' : 'WIPEOUT!', '#ff5d78');
}

/** Throw away the slide in progress — nothing banked, angle wiped. */
function forfeitDrift(): void {
  resetDrift(player);
  resetFlick(flick);
  state.driftArea = 0;
  state.driftHeld = 0;
  state.wasDrifting = false;
}

/** How far the eye is currently trailing the bike, capped so it stays in frame. */
function camLag(): number {
  return clamp(player.x - state.camX, -CAM.maxLag, CAM.maxLag);
}

/**
 * Take a hit — from clipping something, or from spinning a slide you got greedy
 * with. Both resolve identically, including the HODL shield: it absorbs your own
 * mistakes as readily as the road's, which is the only reading of "absorbs one
 * wipeout" that doesn't need a footnote.
 */
function takeHit(reason: 'crash' | 'spin'): void {
  if (!state.shield) {
    startWipeout(reason);
    return;
  }
  // The shield eats it: no spin-out, no streak loss — just a moment of grace to
  // get clear of whatever you clipped.
  state.shield = false;
  state.invuln = Math.max(state.invuln, 1.2);
  state.flash = 0.6;
  forfeitDrift();
  playSfx('milestone', 0.9);
  playSfx('nearMiss', 0.8);
  vibrate([25, 30, 25]);
  addPopup(state.popups, 'SHIELD SAVED YOU!', W / 2, H * 0.5, '#8fd0ff', 1.5);
}

// The chain snapshot fetch kicked off when a run ends — submitRunScore awaits
// it so the claim carries the block/price; the resolved values also land in
// state.btc for the local board save.
let btcFetch: Promise<BtcSnapshot> | null = null;

function snapshotBitcoin(): void {
  state.btc = {};
  const id = state.runId;
  btcFetch = fetchBtcSnapshot()
    .then(snap => {
      if (state.runId === id) state.btc = snap;
      return snap;
    })
    .catch(() => ({}));
}

function endRun(endedBy: 'time' | 'crashes'): void {
  state.banner = null;
  state.hitStop = 0;
  state.impactFlash = false;
  state.endedBy = endedBy;
  state.outcome = 'time';
  startMusic(MUSIC_URL); // back to the main theme for the card + title
  state.runFinishedAt = Date.now();
  snapshotBitcoin();
  settleRace(summarise(score, state.runTime, endedBy));
  state.nameValue = ''; // blank — the rider types their own name
  state.phase = 'gameover';
  // A board run submits on name confirm (so the callsign rides along);
  // anything else publishes straight away under the stored identity.
  if (!state.qualifies && !state.submitted) submitRunScore();
  playSfx('milestone', 0.8);
}

// Reaching the finish line WINS the run: bank a time bonus for every second left
// on the clock, throw confetti and a fanfare, then show a celebratory game-over
// card (OutRun-style goal) before the normal high-score flow.
function winRun(): void {
  state.banner = null;
  state.hitStop = 0;
  state.impactFlash = false;
  state.endedBy = 'time';
  state.outcome = 'finish';
  // The stone tour's goal tableau gets its own "timeline restored!" sting; every
  // other tour's celebration rides the main theme.
  startMusic(state.stoneAge ? STONE_VICTORY_URL : MUSIC_URL);
  finishStage(race.day ? 0 : levelCount() - 1, getRivalGapM(world, score.distance));
  settleDuel();
  snapshotBitcoin();
  state.finishTimeLeft = timer.timeLeft;
  const bonus = Math.ceil(Math.max(0, timer.timeLeft)) * TIME_BONUS_PER_SEC;
  state.finishBonus = bonus;
  score.score += bonus; // flat goal bonus (no streak multiplier)
  state.runFinishedAt = Date.now();
  settleRace(summarise(score, state.runTime, 'finish'));
  state.nameValue = '';
  state.phase = 'victory';
  state.victoryTime = 0;
  state.confettiAccum = 0;
  state.fireworkAccum = 0;
  state.fireworks = [];
  if (!state.qualifies && !state.submitted) submitRunScore();
  playSfx('milestone', 1);
  playSfx('combo', 0.9);
  playSting(STING.checkpoint, 1);
  spawnConfetti(state.stoneAge ? 220 : 90, state.stoneAge);
  spawnFireworkBurst(W * 0.22, H * 0.22);
  spawnFireworkBurst(W * 0.5, H * 0.13);
  spawnFireworkBurst(W * 0.78, H * 0.25);
}

function saveCallsign(name: string): void {
  const summary = state.summary;
  if (!summary || !state.qualifies) return;
  runName = name;
  board = insertScore(board, {
    name, score: summary.score, distanceM: summary.distanceM, roses: summary.roses,
    btcBlock: state.btc.block, btcUsdCents: state.btc.usdCents,
  });
  saveBoard(board, race.day ? 'daily' : state.tour, race.day);
  state.qualifies = false;
  submitRunScore(name);
  if (state.runIdentity) callsign = { ...state.runIdentity, name };
}

function confirmGameOver(): void {
  if (state.phase === 'gameover') saveCallsign(cleanName(state.nameValue || state.runIdentity?.name || 'FREN'));
}

function handleGameOverKey(key: string): void {
  if (!state.qualifies) {
    if (key === 'Enter' || key === ' ' || key.toLowerCase() === 'r') retryRun();
    else if (key === 'Escape') returnToTitle();
    return;
  }
  if (key === 'Enter') confirmGameOver();
  else if (key === 'Backspace') state.nameValue = backspace(state.nameValue);
  else if (key.length === 1) state.nameValue = appendChar(state.nameValue, key);
}

// ---- update ----------------------------------------------------------------

let devPaused = false;

function updatePickups(dt: number): void {
  // Clock-scheduled pickups: a can every 21s, a rose every 42s, a beer every
  // 34s, a fly agaric every 63s, and — the safety net — a definitely-reachable
  // rescue can dropped in your lane when only 2.1s remain, re-armed once you've
  // topped back up. So there is ALWAYS a way out, but you have to grab it:
  // miss the rescue can and you're done.
  // In the stone age the clock economy runs on bitcoin timelock crystals, not
  // petrol — same 21s cadence, different relic.
  const stoneAge = getActiveTour() === 'stone';
  state.canAccum += dt;
  if (state.canAccum >= CAN_INTERVAL) {
    state.canAccum -= CAN_INTERVAL;
    addPickup(world, player, track, stoneAge ? 'crystal' : 'petrol');
  }
  // At the rose-rich Taj Mahal finale the treat clock runs twice as fast, so
  // the promised wall of roses actually materialises on the road.
  const roseEvery = roseRichAt(score.distance) ? ROSE_INTERVAL / 2 : ROSE_INTERVAL;
  state.roseAccum += dt;
  if (state.roseAccum >= roseEvery) {
    state.roseAccum -= roseEvery;
    addPickup(world, player, track, pickTreatKind());
  }
  // No beer in 600 billion BC — its clock slot rolls JOINTS instead (and rolls
  // them faster: every 21s, not 34), so the cavemen are never left waiting on
  // the 42s treat lottery for a smoke.
  const viceEvery = stoneAge ? JOINT_INTERVAL : BEER_INTERVAL;
  state.beerAccum += dt;
  if (state.beerAccum >= viceEvery) {
    state.beerAccum -= viceEvery;
    addPickup(world, player, track, stoneAge ? 'joint' : 'beer');
  }
  state.shroomAccum += dt;
  if (state.shroomAccum >= SHROOM_INTERVAL) {
    state.shroomAccum -= SHROOM_INTERVAL;
    addPickup(world, player, track, 'shroom');
  }
  // The prehistoric tour's own clocks: trails of 600B orange pills to hoover up,
  // and fresh potholes cracking open in the gravel.
  if (stoneAge) {
    state.pillAccum += dt;
    if (state.pillAccum >= PILL_INTERVAL) {
      state.pillAccum -= PILL_INTERVAL;
      addPickupTrail(world, player, track, 'pill', PILL_TRAIL);
    }
    state.holeAccum += dt;
    if (state.holeAccum >= HOLE_INTERVAL) {
      state.holeAccum -= HOLE_INTERVAL;
      addHazard(world, player, track);
    }
    // …and the relic itself, every 42s: grab it for STONE GRIP.
    state.sacredAccum += dt;
    if (state.sacredAccum >= SACRED_INTERVAL) {
      state.sacredAccum -= SACRED_INTERVAL;
      addPickup(world, player, track, 'sacredstone');
    }
  }
  if (timer.timeLeft <= EMERGENCY_AT && state.emergencyArmed) {
    state.emergencyArmed = false;
    // near + in-lane so it's definitely grabbable
    addPickup(world, player, track, stoneAge ? 'crystal' : 'petrol', true);
    addPopup(state.popups, stoneAge ? 'GRAB THE CRYSTAL!' : 'GRAB THE CAN!', W / 2, H * 0.52, '#ffd76b', 1.2);
  } else if (timer.timeLeft > EMERGENCY_AT * 3) {
    state.emergencyArmed = true; // re-arm once comfortably topped up
  }
}

function update(dt: number): void {
  state.time += dt;
  updatePopups(state.popups, dt);
  state.banner = tickBanner(state.banner, dt);
  updateSparks(dt);
  updateFireworks(dt);
  if (devPaused) return; // dev-only: freeze physics so art can be inspected
  if (state.phase !== 'playing') {
    keyboard.clear();
    clearTouchInput();
    updateEngine({ playing: false, speed: 0, throttle: 0 });
    silenceTraffic();
    updateEcho({ amount: 0 });
    updateRumble({ active: false, intensity: 0, speed: 0 });
    updateScreech({ active: false, load: 0, speed: 0 });
    updateTurbo({ active: false, intensity: 0 });
    // Keep the whole finish spectacular alive through the hero shot and the
    // following score card.
    if ((state.phase === 'victory' || state.phase === 'gameover') && state.outcome === 'finish') {
      state.confettiAccum += dt;
      if (state.confettiAccum >= 0.45) {
        state.confettiAccum -= 0.45;
        // The stone age rains bitcoins, and it rains them HARD (600 billion
        // takes a while to fall).
        spawnConfetti(state.stoneAge ? 34 : 16, state.stoneAge);
      }
      state.fireworkAccum += dt;
      if (state.fireworkAccum >= 0.58) {
        state.fireworkAccum -= 0.58;
        spawnFireworkBurst();
      }
    }
    if (state.phase === 'victory') {
      state.victoryTime += dt;
      if (state.victoryTime >= VICTORY_SHOW_TIME) state.phase = 'gameover';
    }
    return;
  }

  // Paused: hold the clock, physics and world exactly where they are; just
  // keep the audio chains silent until Escape (or a tap) resumes.
  if (state.paused) {
    updateEngine({ playing: false, speed: 0, throttle: 0 });
    silenceTraffic();
    updateRumble({ active: false, intensity: 0, speed: 0 });
    updateScreech({ active: false, load: 0, speed: 0 });
    updateTurbo({ active: false, intensity: 0 });
    return;
  }

  // Crash hit-stop: past the pause check, so a pause never spends it and never
  // fires it, and ahead of the clock, so the freeze is exact in both directions.
  if (state.hitStop > 0) {
    state.hitStop = Math.max(0, state.hitStop - dt);
    return;
  }

  state.runTime += dt;
  state.rivalIntro = Math.max(0, state.rivalIntro - dt);
  readInput();

  // Rose nitro and slipstream slingshot both raise top speed (they stack for a
  // rare, glorious double-rush).
  if (state.boost > 0) state.boost = Math.max(0, state.boost - dt);
  if (state.slingshot > 0) state.slingshot = Math.max(0, state.slingshot - dt);
  if (state.slingCooldown > 0) state.slingCooldown -= dt;
  if (state.beerSpeed > 0) state.beerSpeed = Math.max(0, state.beerSpeed - dt);
  if (state.beerWobble > 0) state.beerWobble = Math.max(0, state.beerWobble - dt);
  if (state.shroom > 0) state.shroom = Math.max(0, state.shroom - dt);
  player.maxSpeed = BASE_MAX_SPEED
    * (state.boost > 0 ? BOOST_SPEED_MUL : 1)
    * (state.slingshot > 0 ? SLING_SPEED_MUL : 1)
    * (state.beerSpeed > 0 ? BEER_SPEED_MUL : 1);

  // Watch the steer direction for a flick (hold one way, stab the other, pin it
  // back) and arm the drift entry for this step. Read BEFORE the wipeout override
  // zeroes the input, and suppressed during a spin so a tumble can't trip it.
  const steerDir = driftIntent((input.magnitude ?? 1) * (Number(input.right) - Number(input.left)));
  input.flick = state.wipeout > 0 ? 0 : updateFlick(flick, steerDir, dt);

  if (state.wipeout > 0) {
    // Spin-out: kill throttle, bleed speed, run the tumble animation.
    input.left = input.right = false;
    input.throttle = false;
    input.brake = true;
    state.spinTimer -= dt;
    state.wipeout = clamp(1 - state.spinTimer / SPIN_TIME, 0, 1);
    if (state.spinTimer <= 0) {
      state.wipeout = 0;
      state.invuln = INVULN_TIME;
      // Respawn back on the tarmac so you don't instantly re-hit whatever you
      // wiped out on — the old off-road death-spiral that felt like the controls
      // had broken just before you died.
      player.x = clamp(player.x, -0.85, 0.85);
      player.vx = 0;
    }
  }
  if (state.invuln > 0) state.invuln = Math.max(0, state.invuln - dt);

  // STONE GRIP ticks down; when it fades, the drift's risk clock is honest
  // again — worth a word, since it can fade mid-slide.
  if (state.stoneGrip > 0) {
    state.stoneGrip = Math.max(0, state.stoneGrip - dt);
    if (state.stoneGrip === 0) {
      addPopup(state.popups, 'STONE GRIP FADES', W / 2, H * 0.56, '#c8b48c', 1.2);
      playSfx('tick', 0.5);
    }
  }

  const prevZ = player.z;
  const seg = updatePlayer(player, track, input, dt, state.stoneGrip > 0 ? STONE_GRIP_TUNING : DEFAULT_TUNING);
  const moved = ((player.z - prevZ + track.length) % track.length);
  addDistance(score, moved / 100, speedKph(player));
  if (!challenge && !state.cheated) recorder.sample(state.runTime, score.distance, player.x, player.lean);

  // Wound the slide past full lock: the bike is gone. Same consequence as any
  // other wipeout — and the shield will still save you from your own greed.
  if (player.spinOut) takeHit('spin');

  // --- powerslide: accrue while sideways, pay out only on a clean catch -------
  const speedFrac = player.speed / BASE_MAX_SPEED;
  if (player.drifting) {
    state.driftHeld += dt;
    state.driftArea += player.slip * clamp(speedFrac, 0, 1.3) * dt;
  } else if (state.wasDrifting) {
    const points = addDrift(score, state.driftHeld, state.driftArea, flowMultiplier(state.flow));
    if (points > 0) {
      rewardFlow(FLOW_GAINS.nearMiss);
      playSfx('combo', 1, 1.25);
      playSfx('overtake', 0.6, 1.2);
      vibrate(18);
      const label = state.driftHeld >= 2 ? 'BIG DRIFT' : 'DRIFT';
      addPopup(state.popups, `${label}  +${points.toLocaleString('en-GB')}`, W / 2, H * 0.56, '#8fd0ff', 1.3);
      // A clean drift is the lesson learned: the in-run prompt retires for good.
      if (!state.driftTaught) {
        state.driftTaught = true;
        saveDriftTaught();
      }
    }
    state.driftArea = 0;
    state.driftHeld = 0;
  }
  state.wasDrifting = player.drifting;

  // --- drift lesson: once per run, on the first sustained bend, until a drift lands
  tickBendHold(state.bend, seg.curve, speedFrac, dt);
  if (shouldShowDriftHint({
    taught: state.driftTaught,
    shownThisRun: state.driftHintShown,
    runTime: state.runTime,
    rivalIntro: state.rivalIntro,
    busy: state.popups.length > 0 || !!state.banner || state.wipeout > 0,
    drifting: player.drifting,
    bend: state.bend,
  })) {
    state.driftHintShown = true;
    addPopup(state.popups, driftHintText(isTouch), W / 2, H * 0.5, '#8fd0ff', DRIFT_HINT.ttl);
  }

  // --- camera: yaw into the corner, bank with the bike, trail it laterally ----
  const curveT = clamp(seg.curve / CURVE_REF, -1, 1);
  const camSpeed = clamp(speedFrac, 0, 1);
  const yawTarget = clamp(
    curveT * camSpeed * CAM.yawFromCurve + player.yaw * CAM.yawFromSlip,
    -CAM.maxYaw,
    CAM.maxYaw,
  );
  const rollTarget = clamp(
    player.lean * CAM.rollFromLean + curveT * camSpeed * CAM.rollFromCurve,
    -CAM.maxRoll,
    CAM.maxRoll,
  );
  state.camYaw = approach(state.camYaw, yawTarget, CAM.yawRate, dt);
  state.camRoll = approach(state.camRoll, rollTarget, CAM.rollRate, dt);
  state.camX = approach(state.camX, player.x, CAM.lagRate, dt);

  // --- tyre smoke: off the back in a slide, off both wheels in the dirt -------
  const slideSmoke = player.drifting && player.slip > SMOKE_SLIP
    ? clamp((player.slip - SMOKE_SLIP) / (SMOKE_FULL - SMOKE_SLIP), 0, 1)
    : 0;
  const dirtSmoke = player.offRoad ? clamp((Math.abs(player.x) - 1) / 0.5, 0, 1) * camSpeed : 0;
  const puff = Math.max(slideSmoke, dirtSmoke);
  if (puff > 0.02 && state.wipeout === 0) {
    const rx = riderScreenX(W, state.camYaw, camLag());
    const ry = H * RIDER_SCREEN_FRAC;
    const dir = player.drifting ? player.driftDir : Math.sign(player.x) || 1;
    state.smokeAccum += puff * SMOKE_RATE * dt;
    while (state.smokeAccum >= 1) {
      state.smokeAccum -= 1;
      spawnSmoke(state.smoke, rx, ry, dir, puff, riderSize(W, H), dirtSmoke > slideSmoke);
    }
  } else {
    state.smokeAccum = 0;
  }
  updateSmoke(state.smoke, dt);

  // Reaching the active tour's finish line completes the run — victory flow.
  if (score.distance >= state.finishDistance) {
    winRun();
    return;
  }

  // Turbo (rose boost) NO LONGER makes you a ghost through traffic — that made
  // collisions feel broken. It keeps its speed/time/score reward; you still have
  // to dodge. Only the post-wipeout grace, pickup grace and the fly-agaric trip
  // suppress crashes.
  const shielded = state.invuln > 0 || state.wipeout > 0 || state.shroom > 0;
  const events = updateWorld(world, player, track, dt, shielded);
  for (const ev of events) {
    if (ev.type === 'pickup') {
      // Brief grace so grabbing a pickup near traffic never feels like a crash.
      state.invuln = Math.max(state.invuln, PICKUP_GRACE);
      vibrate(ev.kind === 'petrol' ? 12 : [15, 25, 20]);
      const bx = W / 2 + clamp(ev.offset, -1, 1) * W * 0.13;
      const by = H * 0.72;
      const topUp = DEFAULT_TIMER.roseBonus;
      if (ev.kind !== 'fiatnam') rewardFlow(FLOW_GAINS.pickup);
      const actionMul = flowMultiplier(state.flow);
      switch (ev.kind) {
        case 'rose':
          // Rose = rare NITRO: time + speed boost + big score + voice.
          addRoseTime(timer, DEFAULT_TIMER);
          addRoseTime(timer, DEFAULT_TIMER);
          addRose(score, actionMul);
          state.boost = ROSE_BOOST_TIME;
          playSfx('milestone', 0.9);
          playSfx('overtake', 0.7);
          playVoice('rose');
          spawnRoseBurst(bx, by, 'rose');
          // A banner, smaller than a wipeout's; if a wipeout banner is still up it
          // keeps the slot and TURBO! falls back to an ordinary popup.
          if (!showBanner('turbo', 'TURBO!', '#ff5d78')) addPopup(state.popups, 'TURBO!', bx, by - H * 0.06, '#ff5d78', 1.5);
          break;
        case 'cake':
          addRoseTime(timer, DEFAULT_TIMER);
          addBonus(score, 250, actionMul);
          playSfx('rose', 1, 1.1);
          playVoice('cake');
          spawnRoseBurst(bx, by, 'rose');
          addPopup(state.popups, `CAKE!  +${topUp}s`, bx, by - H * 0.06, '#ffd1e0', 1.2);
          break;
        case 'wholecake':
          addRoseTime(timer, DEFAULT_TIMER);
          addRoseTime(timer, DEFAULT_TIMER);
          addBonus(score, 600, actionMul);
          playSfx('milestone', 0.85);
          playVoice('wholecake');
          spawnRoseBurst(bx, by, 'rose');
          addPopup(state.popups, 'WHOLE CAKE, SIR!', bx, by - H * 0.06, '#ffd1e0', 1.5);
          break;
        case 'meme':
          addBonus(score, 300, actionMul);
          playSfx('overtake', 0.8);
          playVoice('meme');
          spawnRoseBurst(bx, by, 'rose');
          addPopup(state.popups, 'MEME!', bx, by - H * 0.06, '#8fe6c4', 1.2);
          break;
        case 'ath':
          addBonus(score, 1000, actionMul);
          state.flash = 0.7;
          playSfx('milestone', 1);
          playSfx('combo', 0.9);
          playVoice('ath');
          spawnRoseBurst(bx, by, 'rose');
          addPopup(state.popups, 'ALL-TIME HIGH!', W / 2, H * 0.44, '#3fff7a', 1.8);
          break;
        case 'timelock':
          state.timeFrozen = Math.max(state.timeFrozen, 10);
          addBonus(score, 150, actionMul);
          playSfx('milestone', 0.7);
          playVoice('timelock');
          spawnRoseBurst(bx, by, 'petrol');
          addPopup(state.popups, 'TIME LOCK', W / 2, H * 0.5, '#8fd0ff', 1.6);
          break;
        case 'fourtwenty':
          state.timeFrozen = Math.max(state.timeFrozen, 21);
          addBonus(score, 420, actionMul);
          playSfx('milestone', 0.8);
          playVoice('fourtwenty');
          spawnRoseBurst(bx, by, 'rose');
          addPopup(state.popups, '4:20 — CLOCK PAUSED 21s', W / 2, H * 0.5, '#c8ff8f', 1.9);
          break;
        case 'beer':
          // Beer: faster for a bit — but the world goes wobbly for longer.
          addBonus(score, 150, actionMul);
          state.beerSpeed = BEER_SPEED_TIME;
          state.beerWobble = BEER_WOBBLE_TIME;
          playSfx('rose', 1, 0.85);
          playSfx('combo', 0.7, 0.8);
          spawnRoseBurst(bx, by, 'petrol');
          addPopup(state.popups, 'BEER!', bx, by - H * 0.06, '#f5b53c', 1.4);
          addPopup(state.popups, 'FASTER… WOBBLIER', W / 2, H * 0.5, '#ffe9a8', 1.2);
          break;
        case 'shroom':
          // Fly agaric: untouchable for a few seconds — inside a full-on trip.
          addBonus(score, 300, actionMul);
          state.shroom = SHROOM_TIME;
          state.flash = 0.7;
          playSfx('milestone', 0.9);
          playSfx('combo', 0.9, 1.5);
          spawnRoseBurst(bx, by, 'rose');
          addPopup(state.popups, 'FLY AGARIC!', bx, by - H * 0.06, '#e5342e', 1.5);
          addPopup(state.popups, `INVINCIBLE ${SHROOM_TIME}s`, W / 2, H * 0.5, '#8fe6c4', 1.6);
          break;
        case 'shield':
          // HODL shield: hold through the next wipeout unscathed.
          state.shield = true;
          addBonus(score, 300, actionMul);
          playSfx('milestone', 0.8);
          playSfx('combo', 0.9, 1.3);
          spawnRoseBurst(bx, by, 'rose');
          addPopup(state.popups, 'HODL SHIELD!', bx, by - H * 0.06, '#8fd0ff', 1.5);
          break;
        case 'fiatnam':
          breakFlow(state.flow);
          penalise(score, 200);
          timer.timeLeft = Math.max(0, timer.timeLeft - 3);
          playSfx('crash', 0.5);
          playVoice('fiatnam');
          addPopup(state.popups, 'FIAT!  -3s', bx, by - H * 0.06, '#ff7a7a', 1.3);
          break;
        case 'joint':
          // Joint: the clock chills right out, and so does the picture — a
          // mellow haze (the beer wobble path, without the beer speed). The
          // stone age keeps count: the tally rides the popup and the card.
          state.joints += 1;
          state.timeFrozen = Math.max(state.timeFrozen, JOINT_FREEZE);
          state.beerWobble = Math.max(state.beerWobble, JOINT_HAZE_TIME);
          addBonus(score, 420, actionMul);
          playSfx('milestone', 0.8);
          playVoice('joint');
          spawnRoseBurst(bx, by, 'rose');
          addPopup(state.popups, `JOINT x${state.joints} — CLOCK CHILLED ${JOINT_FREEZE}s`, W / 2, H * 0.5, '#8fe6c4', 1.8);
          break;
        case 'pill':
          // One of the 600 billion orange pills. Worth exactly 600. Obviously.
          addBonus(score, PILL_POINTS, actionMul);
          playSfx('rose', 0.9, 1.3 + Math.min(score.roseStreak, 8) * 0.05);
          spawnRoseBurst(bx, by, 'petrol');
          addPopup(state.popups, `+${PILL_POINTS}`, bx, by - H * 0.06, '#ff9d2e', 0.9);
          break;
        case 'sacredstone':
          // The 600.wtf relic. STONE GRIP: the drift's held angle stops
          // creeping toward the spin-out, so a monster corner can be ridden
          // sideways end to end. The tally is the flex; the points are real.
          state.stones += 1;
          state.stoneGrip = STONE_GRIP_TIME;
          addBonus(score, SACRED_POINTS, actionMul);
          playSfx('milestone', 1);
          playSfx('combo', 0.9, 0.8);
          vibrate([20, 30, 20]);
          spawnRoseBurst(bx, by, 'petrol');
          addPopup(state.popups, `SACRED STONE x${state.stones} — STONE GRIP ${STONE_GRIP_TIME}s`, W / 2, H * 0.5, '#e8dcc2', 2);
          addPopup(state.popups, `+${SACRED_POINTS}`, bx, by - H * 0.06, '#ffd76b', 1.1);
          break;
        case 'crystal':
          // Bitcoin timelock crystal — the stone age's petrol can: the same
          // +21s clock top-up, plus a brief timelock while it settles.
          addCanTime(timer, DEFAULT_TIMER);
          addFuel(score, actionMul);
          state.timeFrozen = Math.max(state.timeFrozen, CRYSTAL_FREEZE);
          playSfx('milestone', 0.7);
          playSfx('rose', 1, 1.2);
          spawnRoseBurst(bx, by, 'petrol');
          addPopup(state.popups, `TIMELOCK CRYSTAL  +${DEFAULT_TIMER.canBonus}s`, bx, by - H * 0.06, '#ffb43c', 1.4);
          break;
        case 'petrol':
        default:
          // Petrol can = the everyday clock top-up (+21s — the 21 numerology).
          addCanTime(timer, DEFAULT_TIMER);
          addFuel(score, actionMul);
          playSfx('rose', 1, 1 + Math.min(score.roseStreak, 6) * 0.05);
          if (score.roseStreak > 1) playSfx('combo', 0.8, 1 + score.roseStreak * 0.06);
          spawnRoseBurst(bx, by, 'petrol');
          addPopup(state.popups, `+${DEFAULT_TIMER.canBonus}s`, bx, by - H * 0.06, '#ffd76b', 1.1);
          break;
      }
    } else if (ev.type === 'crash') {
      takeHit('crash');
    } else if (ev.type === 'hole') {
      // A stone wheel in a pothole: same consequence as any crash (and the
      // HODL shield still eats it), with its own callout.
      takeHit('crash');
      addPopup(state.popups, 'POTHOLE!', W / 2, H * 0.44, '#ffb43c', 1.3);
    } else if (ev.type === 'overtake') {
      rewardFlow(FLOW_GAINS.overtake);
      addOvertake(score, flowMultiplier(state.flow));
      playSfx('overtake', 0.8);
      // Hear it go past: Doppler-swept, panned to the side it actually went by.
      playPassBy(ev.side, 0.45 + ev.closing * 1.1);
      // A "wuh!" shout when you're carving through the pack (streak of 2+).
      if (score.overtakes >= 2) playSting(STING.overtake, 0.9);
    } else if (ev.type === 'nearMiss') {
      rewardFlow(FLOW_GAINS.nearMiss);
      const pts = addNearMiss(score, ev.closeness, flowMultiplier(state.flow));
      playSfx('nearMiss', 0.7);
      // Show what the graze PAID — and the closer it was, the longer it hangs.
      addPopup(state.popups, `NEAR MISS  +${pts.toLocaleString('en-GB')}`, W * 0.5, H * 0.62, ev.closeness > 0.66 ? '#ff9d4d' : '#ffd76b', 0.9 + ev.closeness * 0.5);
    } else if (ev.type === 'rivalPass' || ev.type === 'rivalCounter') {
      const opponent = getRival(world)?.rival?.duel.name.toUpperCase() ?? 'FREN';
      const leading = ev.type === 'rivalPass';
      playSfx(leading ? 'overtake' : 'nearMiss', 0.8);
      addPopup(state.popups, leading ? `YOU PASSED ${opponent}!` : `${opponent} TAKES THE LEAD!`,
        W / 2, H * 0.38, leading ? '#8fe6c4' : '#ffb35a', 1.25);
    }
  }
  if (state.voiceCooldown > 0) state.voiceCooldown -= dt;
  if (state.stingCooldown > 0) state.stingCooldown -= dt;

  // Slipstream: tucked in a car's wake at speed, the draft charges; breaking
  // out of the wake with a committed charge fires the SLINGSHOT. Skill move —
  // you must ride right up behind traffic (where a mistake is a crash) to earn
  // the burst that carves past it.
  const draftNow = state.wipeout === 0 && player.speed > player.maxSpeed * 0.6
    ? draftAt(world, player, track)
    : 0;
  if (draftNow > 0 && state.slingCooldown <= 0) {
    const charging = state.draftCharge < SLING_MIN_CHARGE;
    state.draftCharge = clamp(state.draftCharge + dt / DRAFT_CHARGE_TIME, 0, 1);
    if (charging && state.draftCharge >= SLING_MIN_CHARGE) {
      playSfx('combo', .75, 1.45);
      vibrate(14);
    }
  } else {
    if (state.drafting > 0 && state.draftCharge >= SLING_MIN_CHARGE && state.slingCooldown <= 0 && state.wipeout === 0) {
      state.slingshot = SLING_TIME_MAX * state.draftCharge;
      state.slingCooldown = SLING_COOLDOWN;
      rewardFlow(FLOW_GAINS.slingshot);
      addStuntBonus(score, Math.round(200 * state.draftCharge), flowMultiplier(state.flow));
      playSfx('overtake', 1, 1.3);
      playSfx('nearMiss', 0.5, 0.8);
      vibrate(20);
      addPopup(state.popups, 'SLINGSHOT!', W / 2, H * 0.58, '#8fd0ff', 1.2);
      state.draftCharge = 0;
    }
    state.draftCharge = Math.max(0, state.draftCharge - dt / DRAFT_DECAY_TIME);
  }
  state.drafting = draftNow;
  tickFlow(state.flow, dt, draftNow);
  state.stageFlowPeak = Math.max(state.stageFlowPeak, state.flow.value);

  if (!race.day) updatePickups(dt);

  // Clock. Running out ends the run (but the rescue can above makes that a
  // miss-your-chance death, not an unavoidable one). A timelock / 4:20 pickup
  // freezes the countdown for a while instead of ticking.
  if (state.timeFrozen > 0) {
    state.timeFrozen = Math.max(0, state.timeFrozen - dt);
  } else if (tickTimer(timer, dt)) {
    endRun('time');
    return;
  }
  // low-time tick — a nudge to grab the rescue can
  const urg = timerUrgency(timer);
  if (urg > 0 && timer.timeLeft > 0) {
    state.tickAccum += dt;
    if (state.tickAccum >= 0.5) {
      state.tickAccum = 0;
      playSfx('tick', 0.4 + urg * 0.4);
    }
  }

  // Crossing into a new stage tops up the clock and swaps the region and traffic.
  const stageIdx = stageIndexAt(score.distance);
  if (!race.day && stageIdx > state.lastStageIndex) {
    const completedStageIndex = stageIdx - 1;
    const rivalGap = getRivalGapM(world, score.distance);
    const stageResult = finishStage(completedStageIndex, rivalGap);
    state.lastStageIndex = stageIdx;
    const before = timer.timeLeft;
    timer.timeLeft = clamp(before + CHECKPOINT_BONUS, 0, DEFAULT_TIMER.maxTime);
    const gained = Math.round(timer.timeLeft - before);
    const clock = gained ? '  ·  +' + gained + 's' : '  ·  FULL CLOCK';
    const stage = stageAt(score.distance);
    // Regions can carry their own music bed (Old Prague does) — swap on the
    // checkpoint so the tune turns over with the scenery.
    startMusic(stageMusicUrl());
    // Buffer the bed one stage ahead so its checkpoint swap is gap-free too.
    const nextBed = STAGE_MUSIC[getActiveTour()][stageIdx + 1];
    if (nextBed) preloadMusic(nextBed);
    playSfx('milestone', 0.9);
    playSfx('combo', 0.7);
    playSting(STING.checkpoint, 1);
    vibrate([20, 40, 20]);
    const result = settleDuel();
    const next = getRival(world)?.rival?.duel;
    const table = world.rivalResults.length ? `  ·  CUP ${cupWins}–${world.rivalResults.length - cupWins}` : '';
    state.checkpoint = result
      ? `${result.won ? 'BEAT' : 'LOST TO'} ${result.duel.name.toUpperCase()}  ·  ${result.deltaS.toFixed(1)}s${table}`
      : `${stage.index + 1}  /  ${stage.name}`;
    state.checkpointDetail = result && next
      ? `${stage.name}  ·  ${next.name.toUpperCase()}  /  ${next.style.toUpperCase()}${clock}`
      : `RANK ${stageResult.grade}  ·  ${stageResult.elapsedS.toFixed(1)}s${table}${clock}`;
    if (medals.includes(completedStageIndex)) state.checkpoint = '★  ' + state.checkpoint;
    state.rivalIntro = result ? 3.4 : 2.1;
  }

  // Drop the checkpoint gate / finish arch onto the road as each boundary nears,
  // so the rider physically drives through it as the region turns over.
  const nextGate = state.lastGateSpawned + 1;
  if (!race.day && nextGate <= levelCount() - 1) {
    const ahead = nextGate * STAGE_M - score.distance;
    if (ahead > 0 && ahead <= MARKER_LOOKAHEAD_M) {
      addMarker(world, player, track, 'prop-gate', ahead, 'gate');
      state.lastGateSpawned = nextGate;
    }
  }
  if (!state.finishSpawned) {
    const ahead = state.finishDistance - score.distance;
    // A bigger lead than the checkpoint gates: the finish now stands at the end
    // of a straight, so dropping it early lets the rider see the tape coming all
    // the way down the run-in instead of having it appear at the last second.
    if (ahead > 0 && ahead <= FINISH_LOOKAHEAD_M) {
      addMarker(world, player, track, 'prop-finish', ahead, 'finish');
      // The crew cheers from the shoulder just beyond the arch.
      addMarker(world, player, track, finishCastSprite(), ahead + 14, 'finish');
      state.finishSpawned = true;
    }
  }

  // Distance milestones every 1 km.
  const km = Math.floor(score.distance / 1000);
  if (km > state.lastMilestoneKm) {
    state.lastMilestoneKm = km;
    playSfx('milestone', 0.7);
    // Leave the arch unobstructed on the run-in. The odometer keeps counting.
    const gateDistance = Math.min(state.finishDistance, (stageIdx + 1) * STAGE_M) - score.distance;
    if (gateDistance > MARKER_LOOKAHEAD_M) addPopup(state.popups, `${km} KM!`, W / 2, H * 0.4, '#ffd76b', 1.2);
  }

  // Revs are measured against the BASE top speed, never the current one: a turbo
  // RAISES maxSpeed, so normalising against it would make the bike's biggest
  // lunge read as a drop in revs and kick the box down a gear. Against the base
  // ceiling a boost instead pushes past 1.0 and the engine screams into its
  // limiter — which is what a boost should sound like.
  updateEngine({
    playing: true,
    speed: speedFrac,
    throttle: input.throttle ? 1 : 0,
  });

  // The road around you. Cars you are hunting down are audible while you hunt
  // them, panned to the side they are actually on and pitched by how hard you are
  // closing — so the pass-by whoosh is now the END of a sound you have been
  // hearing build, rather than a noise that appears from nowhere as it goes by.
  updateTraffic(audibleTraffic(world, player, track));

  // Under a tunnel or a bridge: the light goes and your own engine comes back at
  // you off the walls. Measured at the BIKE (RIDER_FWD ahead of the eye), not at
  // the camera — the rider is what is under the roof, and the half-second of lag
  // between the two would have the world going dark before the mouth arrives.
  state.enclosure = enclosureAt(track, player.z + RIDER_FWD);
  updateEcho({ amount: state.enclosure });

  // Off-road rumble: the tarmac spans |x| <= 1, so the rumble strip bites right
  // at the painted edge (~0.9) and the roar maxes out once you're properly into
  // the grass. It scales with speed too, so drifting a wheel wide in a fast
  // sweeper growls, and crawling off the edge barely whispers.
  const edge = Math.abs(player.x);
  const rumbleI = clamp((edge - 0.9) / 0.6, 0, 1);
  updateRumble({
    active: rumbleI > 0,
    intensity: rumbleI,
    speed: player.speed / player.maxSpeed,
  });

  // Tyre screech: how hard the bike is loaded up laterally (steering hard or
  // running wide in a bend). |vx| near its cap = a corner being pushed hard; the
  // scrub starts building past ~30% of that, with the audio engine itself
  // gating out slow turns, and never speaks mid-wipeout.
  // A SLIDE, by definition, means the tyres have already let go — so a powerslide
  // always squeals, in proportion to how far out it is hung. Whichever of the two
  // is screaming louder wins.
  const speedPct = player.speed / player.maxSpeed;
  const corner = clamp((Math.abs(player.vx) / DEFAULT_TUNING.maxSteerVel - 0.3) / 0.7, 0, 1);
  const scrub = Math.max(corner, player.slip);
  updateScreech({
    active: state.wipeout === 0 && scrub > 0,
    load: scrub,
    speed: speedPct,
  });

  // One rushing-air chain serves three intensities: the rose turbo roars, a
  // slingshot whooshes, and a held draft whispers as the wake builds.
  updateTurbo({
    active: (state.boost > 0 || state.slingshot > 0 || state.drafting > 0 || state.beerSpeed > 0) && state.wipeout === 0,
    intensity: Math.max(
      state.boost / ROSE_BOOST_TIME,
      state.slingshot > 0 ? 0.7 * (state.slingshot / SLING_TIME_MAX) + 0.2 : 0,
      state.draftCharge * 0.35,
      state.beerSpeed > 0 ? 0.35 : 0,
    ),
  });
}

// ---- render ----------------------------------------------------------------

// ---- frozen screens ---------------------------------------------------------
//
// Paused, victory and game over hold the world still (update() returns before
// any physics, traffic or camera step), yet the whole 3D scene used to repaint
// every frame, and canvas raster is nearly all of a frame's cost. So:
//  - PAUSED paints one finished frame and then draws NOTHING until something
//    that shows on it changes. The canvas keeps its pixels.
//  - VICTORY and GAME OVER paint the scene plus its scrim once into a shared
//    offscreen layer and blit it, drawing only what really moves on top
//    (fireworks, confetti, the finish cast, the pulsing GOAL!, blinking prompts).
// A screen only takes these paths while nothing behind it animates on purpose:
// the beer sway and the fly-agaric melt are deliberate effects, and a paused
// frame with live sparks, popups or a flashing timer still changes, so those
// cases keep the old per-frame repaint. What is frozen is the incidental drift
// of time-driven scenery (clouds, lamp flicker, glitter, the off-road shake).

/** Dev switch (window.__hof.setStaticScreens) to compare the cached screens
 *  against a full repaint in one process. Always on in a production build. */
let staticScreens = true;

/** The finished paused frame on the main canvas, and what it was painted from. */
let pausedPainted = false;
let pausedW = 0;
let pausedH = 0;
let pausedLow = false;
let pausedMuted = false;
let pausedRoll = 0;
let pausedArt = -1;

/** The victory / game-over scene layer, shared by both screens, and its key. */
let frozenLayer: HTMLCanvasElement | null = null;
let frozenW = 0;
let frozenH = 0;
let frozenLow = false;
let frozenPhase = ''; // '' = stale
let frozenWon = false;
let frozenTour = '';
let frozenRoll = 0;
let frozenArt = -1;

/** Forget everything painted for the frozen screens. The canvas can lose its
 *  pixels without the buffer size changing (a purged backing store after the tab
 *  was backgrounded, a context restore) and a resize can re-lay the page out. */
function invalidateFrozen(): void {
  pausedPainted = false;
  frozenPhase = '';
}
window.addEventListener('resize', invalidateFrozen);
window.addEventListener('orientationchange', invalidateFrozen);
window.addEventListener('pageshow', invalidateFrozen);
window.addEventListener('focus', invalidateFrozen);
window.visualViewport?.addEventListener('resize', invalidateFrozen);
document.addEventListener('visibilitychange', invalidateFrozen);
canvas.addEventListener('contextrestored', () => { paintedTitle = ''; invalidateFrozen(); });

/** True when a paused frame would paint exactly the same pixels as the last. */
function pausedFrameSettled(): boolean {
  return state.sparks.length === 0
    && state.popups.length === 0
    && !state.banner
    && !state.impactFlash
    && state.flash <= 0
    && !player.drifting // the drift meter flashes off the wall clock
    && timerUrgency(timer) === 0; // so does the last-seconds clock
}

function render(): void {
  const store = state.store;
  if (!store) return;
  sceneSampled = false;
  if (state.phase !== 'title') paintedTitle = '';

  if (state.phase === 'loading') {
    invalidateFrozen();
    ctx.clearRect(0, 0, W, H);
    renderLoading();
    return;
  }
  if (state.phase === 'title') {
    invalidateFrozen();
    if (showcase) {
      const { track, player, world, time, region, camYaw, camLag, enclosure, tour } = showcase;
      const cave = tour === 'stone';
      renderScene({ ctx, width:W, height:H, track, player, world, store, time, livery:showcase.livery,
        wipeout:0, boost:0, camYaw, camLag, enclosure, cave, heroSet:cave ? 'caveman' : 'hero',
        palette:region.palette, scenery:region.scenery, terrain:region.terrain, timeOfDay:region.timeOfDay });
      drawAttractCaption(ctx, W, H, showcase, padActive ? 'Press a button for menu' :
        isTouch ? 'Tap for menu' : 'Press any key for menu');
    } else renderTitle(store);
    return;
  }

  // Beer wobble / shroom trip ramp in fast and ease out at the tail, so neither
  // effect ever snaps on or off mid-frame.
  // Keep both posts and the finish party in focus. Only ease the camera
  // effects here, leaving the handling, speed bonus and timers unchanged.
  const leg = score.distance % STAGE_M;
  const toGate = Math.min(STAGE_M - leg, state.finishDistance - score.distance);
  const afterGate = score.distance < STAGE_M ? 1 : (leg - 80) / 125;
  const fade = clamp(Math.min(afterGate, (toGate - 112) / 156), 0, 1);
  const effect = fade * fade * (3 - 2 * fade);
  const wobble = effect * clamp(Math.min(state.beerWobble / 1.5, (BEER_WOBBLE_TIME - state.beerWobble) / 0.6), 0, 1);
  const trip = effect * clamp(Math.min(state.shroom / 1.2, (SHROOM_TIME - state.shroom) / 0.4), 0, 1);
  const sceneStill = staticScreens && wobble <= 0 && trip <= 0;
  const celebrating = (state.phase === 'victory' || state.phase === 'gameover') && sceneStill;
  const pausedStill = state.phase === 'playing' && state.paused && sceneStill && pausedFrameSettled();
  if (pausedStill) {
    if (pausedPainted && pausedW === W && pausedH === H && pausedLow === lowDetail && pausedMuted === isMuted() && pausedRoll === state.camRoll && pausedArt === store.revision) return;
  } else {
    pausedPainted = false;
  }

  if (celebrating) blitFrozenScene(store, wobble, trip);
  else {
    frozenPhase = '';
    ctx.clearRect(0, 0, W, H);
    paintScene(store, wobble, trip);
    if (state.phase === 'victory') drawVictoryScrims();
    else if (state.phase === 'gameover') drawGameOverScrim(state.outcome === 'finish');
    sceneSampled = state.phase === 'playing';
  }
  if (state.phase === 'playing') drawSparks(ctx);
  // One pale frame at the moment of impact: a flat low-alpha fill, no gradient.
  if (state.impactFlash) {
    state.impactFlash = false;
    if (state.phase === 'playing') {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.fillRect(0, 0, W, H);
    }
  }

  // The game-over card carries the score/stats itself — drawing the live HUD
  // under it just bled the speed/distance pills through the name-entry keys.
  if (state.phase === 'playing') {
    const hud: HudState = {
      gear: currentGear(),
      drifting: player.drifting,
      driftSlip: player.slip,
      driftPoints: driftPayout(score, state.driftHeld, state.driftArea, flowMultiplier(state.flow)),
      score: score.score,
      hiScore: topScore(board),
      timeLeft: timer.timeLeft,
      urgency: timerUrgency(timer),
      speedKph: speedKph(player),
      distanceM: score.distance,
      roseStreak: score.roseStreak,
      rose: store.get('rose'),
      turbo: state.boost / ROSE_BOOST_TIME,
      gate: state.lastStageIndex > 0 && state.rivalIntro > 0 ? store.get('prop-gate') : null,
      level: stageIndexAt(score.distance) + 1,
      levels: race.day ? 1 : levelCount(),
      goal: regionalGoal(),
      region: race.day ? 'DAILY FREN' : stageAt(score.distance).name,
      shield: state.shield,
      flowValue: state.flow.value,
      flowLabel: flowLabel(state.flow),
      flowMultiplier: flowMultiplier(state.flow),
      rivalGapM: getRivalGapM(world, score.distance),
      rivalName: getRival(world)?.rival?.duel.name,
      rivalFinish: getRival(world)?.rival?.duel.finishM,
      checkpoint: state.checkpoint,
      checkpointDetail: state.checkpointDetail,
      ghostGap: ghostAt(rivalGhost,state.runTime,score.distance)?.distanceM,
      rivalIntro: state.rivalIntro,
      popups: state.popups,
      banner: state.banner,
    };
    drawHud(ctx, W, H, hud, { bottomInset: mobileHudBottomInset(), scale: uiScale(), keepOut: pauseButtonKeepOut() });
  }

  if (state.phase === 'playing' && state.paused) renderPaused();
  if (state.phase === 'victory') renderVictory(store);
  if (state.phase === 'gameover' && state.qualifies) renderGameOver(store);
  // Confetti pops over both celebration layers, never behind their scrims.
  if ((state.phase === 'victory' || state.phase === 'gameover') && state.outcome === 'finish') drawSparks(ctx);
  if (isMuted()) renderMuteBadge();
  if (pausedStill) {
    pausedPainted = true;
    pausedW = W;
    pausedH = H;
    pausedLow = lowDetail;
    pausedMuted = isMuted();
    pausedRoll = state.camRoll;
    pausedArt = store.revision;
  }
}

/** The 3D scene exactly as every phase paints it, into whatever `ctx` is. */
function paintScene(store: SpriteStore, wobble: number, trip: number): void {
  renderScene({ ctx, ghost: ghostAt(rivalGhost,state.runTime,score.distance), livery, width: W, height: H, track, player, world, store, time: state.time, wipeout: state.wipeout, boost: state.boost > 0 ? state.boost / ROSE_BOOST_TIME : 0, sling: state.slingshot > 0 ? state.slingshot / SLING_TIME_MAX : 0, draft: state.draftCharge, wobble, trip, palette: paletteAt(score.distance), scenery: sceneryKitAt(score.distance), terrain: terrainAt(score.distance), timeOfDay: timeOfDayAt(score.distance), camYaw: state.camYaw, camRoll: bankCamera ? state.camRoll : 0, camLag: camLag(), smoke: state.smoke, enclosure: state.enclosure, hideRider: state.outcome === 'finish' && (state.phase === 'victory' || state.phase === 'gameover'), heroSet: getActiveTour() === 'stone' ? 'caveman' : 'hero', cave: getActiveTour() === 'stone', detail: lowDetail ? 'low' : 'full' });
}

/**
 * Victory and game-over backdrop: the frozen scene and that screen's scrim,
 * rendered once into the shared layer and blitted until the buffer, the detail
 * tier, the phase or the outcome changes. Any frame that renders something else
 * (the live run, the title) stales the layer, so a new run always rebuilds it.
 */
function blitFrozenScene(store: SpriteStore, wobble: number, trip: number): void {
  const won = state.outcome === 'finish';
  const tour = getActiveTour();
  if (!frozenLayer || frozenPhase !== state.phase || frozenW !== W || frozenH !== H || frozenLow !== lowDetail || frozenWon !== won || frozenTour !== tour || frozenRoll !== state.camRoll || frozenArt !== store.revision) {
    if (!frozenLayer) frozenLayer = document.createElement('canvas');
    if (frozenLayer.width !== W || frozenLayer.height !== H) {
      frozenLayer.width = W;
      frozenLayer.height = H;
    }
    const real = ctx;
    ctx = frozenLayer.getContext('2d')!;
    try {
      ctx.clearRect(0, 0, W, H);
      paintScene(store, wobble, trip);
      if (state.phase === 'victory') drawVictoryScrims();
      else drawGameOverScrim(won);
    } finally {
      ctx = real;
    }
    frozenPhase = state.phase;
    frozenW = W;
    frozenH = H;
    frozenLow = lowDetail;
    frozenWon = won;
    frozenTour = tour;
    frozenRoll = state.camRoll;
    frozenArt = store.revision;
  }
  // 'copy' replaces what was there, so no separate clear of the main canvas.
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(frozenLayer, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
}

function outlinedText(text: string, x: number, y: number, fill: string, u: number, stroke = 6): void {
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(4,12,18,0.92)';
  ctx.lineWidth = stroke * u;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

// The title art is static. Repaint only when the canvas or its asset changes.
let paintedTitle = '';
function renderTitle(store: SpriteStore): void {
  const key = W + 'x' + H + '/' + store.revision;
  if (paintedTitle === key) return;
  paintedTitle = key;
  const art = store.get('title-art');
  if (art && W < H * 1.1) {
    // The rider sits a third of the way across the landscape painting.
    const dh = Math.max(W * art.h / art.w, H * (H / renderScale < 650 ? .62 : .77));
    const dw = dh * art.w / art.h;
    ctx.fillStyle = '#052138';
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(art.canvas, clamp(W * .64 - dw * .36, W - dw, 0), 0, dw, dh);
    const fade = ctx.createLinearGradient(0, dh * .65, 0, dh);
    fade.addColorStop(0, '#05213800');
    fade.addColorStop(1, '#052138');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, W, dh);
  } else if (art) drawTitleArt(ctx, W, H, art);
  else { ctx.fillStyle = '#0a2a3a'; ctx.fillRect(0,0,W,H); }
}

/** Boot loading bar: everything the game will draw is fetched, decoded and
 *  processed BEHIND this screen, so neither the title nor the run ever fights
 *  the loader for the main thread (mid-game art streaming was a big slice of
 *  the mobile "really slow" reports). Deliberately cheap: flat fill, two texts,
 *  two rects. */
function renderLoading(): void {
  const u = uiScale();
  ctx.fillStyle = '#071019';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.font = `900 ${Math.min(44 * u, W * 0.1)}px 'Trebuchet MS', sans-serif`;
  outlinedText('HANG ON, FREN', W / 2, H * 0.42, '#ffd23f', u, 8);
  const frac = Math.min(1, state.loadDone / Math.max(1, state.loadTotal));
  const bw = Math.min(W * 0.6, 420 * u);
  const bh = 10 * u;
  const bx = (W - bw) / 2;
  const by = H * 0.5;
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(bx, by, bw, bh);
  ctx.fillStyle = '#8fe6c4';
  ctx.fillRect(bx, by, bw * frac, bh);
  ctx.font = `700 ${13 * u}px 'Trebuchet MS', sans-serif`;
  ctx.fillStyle = 'rgba(159,208,255,0.85)';
  ctx.fillText(`LOADING  ${Math.round(frac * 100)}%`, W / 2, by + 34 * u);
}

function renderPaused(): void {
  const u = uiScale();
  ctx.fillStyle = 'rgba(6,19,28,0.66)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.font = `900 ${64 * u}px 'Trebuchet MS', sans-serif`;
  outlinedText('PAUSED', W / 2, H * 0.42, '#ffd76b', u, 8);
  ctx.font = `700 ${22 * u}px 'Trebuchet MS', sans-serif`;
  outlinedText(padActive ? 'START — RESUME' : isTouch ? 'TAP TO RESUME' : 'ESC — RESUME', W / 2, H * 0.52, '#ffffff', u, 5);
  // Q is a keyboard shortcut: a phone has no such key, so don't offer it there.
  if (!isTouch) {
    ctx.font = `600 ${17 * u}px 'Trebuchet MS', sans-serif`;
    outlinedText(padActive ? 'B — QUIT TO TITLE' : 'Q — QUIT TO TITLE', W / 2, H * 0.58, '#bdeddb', u, 4);
  }
}

// The two finish ribbons are ~340 fillRects between them and never change for a
// given buffer, so each is drawn once into a small strip and blitted. The strip
// carries the ribbon's fractional y so its edges antialias as a direct fill would.
const ribbonStrips: { w: number; sq: number; fy: number; cv: HTMLCanvasElement | null }[] = [{ w: 0, sq: 0, fy: 0, cv: null }, { w: 0, sq: 0, fy: 0, cv: null }];
function drawCheckeredRibbon(slot: 0 | 1, y: number, height: number): void {
  const sq = Math.max(10, Math.round(height / 2));
  const yi = Math.floor(y);
  const fy = y - yi;
  const entry = ribbonStrips[slot];
  if (!entry.cv || entry.w !== W || entry.sq !== sq || entry.fy !== fy) {
    if (!entry.cv) entry.cv = document.createElement('canvas');
    entry.cv.width = W;
    entry.cv.height = 2 * sq + 3;
    const c = entry.cv.getContext('2d')!;
    for (let row = 0; row < 2; row += 1) {
      for (let x = 0, col = 0; x < W; x += sq, col += 1) {
        c.fillStyle = (row + col) % 2 ? '#f7f4df' : '#11131a';
        c.fillRect(x, fy + row * sq, sq + 1, sq + 1);
      }
    }
    entry.w = W;
    entry.sq = sq;
    entry.fy = fy;
  }
  ctx.drawImage(entry.cv, 0, yi);
}

/** Which welcome party waits past the tape: the Riviera flag marshals, or the
 *  prehistoric tour's amazon cave women. */
function finishCastSprite(): string {
  return getActiveTour() === 'stone' ? 'finish-line-cavewomen' : 'finish-line-girls';
}

// The golden halo around the finish cast is a canvas shadow — which re-renders
// a Gaussian-blurred copy of the sprite on EVERY draw, and at half a phone
// screen that was most of the goal-screen slideshow. Bake sprite + glow into an
// offscreen once per (sprite, size) and blit it; the bounce only moves the blit.
const glowBakeCache = new Map<string, HTMLCanvasElement>();
function bakedGlow(name: string, art: { canvas: HTMLCanvasElement; w: number; h: number }, dw: number, dh: number, pad: number): HTMLCanvasElement {
  const key = `${name}|${Math.round(dw)}x${Math.round(dh)}`;
  let cv = glowBakeCache.get(key);
  if (!cv) {
    if (glowBakeCache.size > 8) glowBakeCache.clear();
    cv = document.createElement('canvas');
    cv.width = Math.ceil(dw + pad * 2);
    cv.height = Math.ceil(dh + pad * 2);
    const c = cv.getContext('2d')!;
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.shadowColor = 'rgba(255,210,63,0.48)';
    c.shadowBlur = pad / 2;
    c.drawImage(art.canvas, pad, pad, dw, dh);
    glowBakeCache.set(key, cv);
  }
  return cv;
}

function drawFinishCast(store: SpriteStore): void {
  // ONLY the girls stand past the finish line — both tours. The stone age's
  // heroes join the tableau too, but to the LEFT of the women: the log car
  // side-on, caveman and monkey stood beside it, a fat joint each.
  const cast = store.get(finishCastSprite());
  if (!cast) return;
  const u = uiScale();
  const pad = Math.ceil(36 * u); // glow reach: 2× the old 18u shadowBlur
  const portrait = H > W;
  const maxW = W * (portrait ? 0.94 : 0.64);
  const maxH = H * (portrait ? 0.5 : 0.62);
  const scale = Math.min(maxW / cast.w, maxH / cast.h);
  const dw = cast.w * scale;
  const dh = cast.h * scale;
  const bounce = Math.round(Math.abs(Math.sin(state.victoryTime * 5.5)) * 4 * u);
  const dx = Math.round((W - dw) / 2);
  const dy = Math.round(H * 0.98 - dh - bounce);
  ctx.drawImage(bakedGlow(finishCastSprite(), cast, dw, dh, pad), dx - pad, dy - pad);

  if (getActiveTour() === 'stone') {
    const car = store.get('victory-cavemen');
    if (car) {
      // Fill the gap left of the women, shrinking (never past half size) so
      // the heroes lean INTO frame rather than off it — worst on portrait,
      // where the women already span most of the width.
      let carH = dh * 0.66;
      let carW = car.w * (carH / car.h);
      const room = Math.max(dx - 8 * u, W * 0.2);
      if (carW > room) {
        const shrink = Math.max(0.5, room / carW);
        carW *= shrink;
        carH *= shrink;
      }
      const carX = Math.round(Math.max(4, dx - carW * 0.98));
      const carY = Math.round(H * 0.98 - carH);
      ctx.drawImage(bakedGlow('victory-cavemen', car, carW, carH, pad), carX - pad, carY - pad);
    }
  }
}

/** The two darkening scrims behind the goal tableau; baked into the frozen layer. */
function drawVictoryScrims(): void {
  const topShade = ctx.createLinearGradient(0, 0, 0, H * 0.5);
  topShade.addColorStop(0, 'rgba(15,10,30,0.76)');
  topShade.addColorStop(0.72, 'rgba(15,10,30,0.18)');
  topShade.addColorStop(1, 'rgba(15,10,30,0)');
  ctx.fillStyle = topShade;
  ctx.fillRect(0, 0, W, H * 0.55);
  const groundGlow = ctx.createLinearGradient(0, H * 0.62, 0, H);
  groundGlow.addColorStop(0, 'rgba(255,87,51,0)');
  groundGlow.addColorStop(1, 'rgba(255,70,110,0.36)');
  ctx.fillStyle = groundGlow;
  ctx.fillRect(0, H * 0.6, W, H * 0.4);
}

/** The dedicated five-second finish tableau: race scene still visible behind
 *  fireworks, checkered ribbons, the flag marshal cast and the banked bonus. */
function renderVictory(store: SpriteStore): void {
  const u = uiScale();
  // Above the darkening scrims so every burst punches through the bright
  // golden sky, but behind the cast and typography.
  drawFireworks(ctx);

  drawCheckeredRibbon(0, 0, 28 * u);
  drawCheckeredRibbon(1, H - 24 * u, 24 * u);
  drawFinishCast(store);

  ctx.textAlign = 'center';
  const pulse = 1 + Math.sin(state.time * 6) * 0.035;
  ctx.save();
  ctx.translate(W / 2, H * 0.16);
  ctx.scale(pulse, pulse);
  ctx.font = `900 ${Math.min(92 * u, W * 0.16)}px 'Trebuchet MS', sans-serif`;
  outlinedText('GOAL!', 0, 0, '#ffd23f', u, 10);
  ctx.restore();
  ctx.font = `900 ${Math.min(31 * u, W * 0.055)}px 'Trebuchet MS', sans-serif`;
  outlinedText(cupWins >= 3 && !state.cheated && !challenge ? '600 BILLION CHAMPION' : `${race.day ? 'DAILY FREN' : TOUR_TITLES[getActiveTour()]} COMPLETE`, W / 2, H * 0.24, '#ffffff', u, 6);
  ctx.font = `800 ${Math.min(23 * u, W * 0.042)}px 'Trebuchet MS', sans-serif`;
  outlinedText(
    `TIME BONUS  ${Math.ceil(state.finishTimeLeft)}s × ${TIME_BONUS_PER_SEC}  =  +${state.finishBonus.toLocaleString('en-GB')}`,
    W / 2,
    H * 0.305,
    '#8fe6c4',
    u,
    5,
  );
}

function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** A darker scrim for a defeat, a warmer one for the victory card. */
function drawGameOverScrim(won: boolean): void {
  ctx.fillStyle = won ? 'rgba(10,26,20,0.66)' : 'rgba(6,19,28,0.72)';
  ctx.fillRect(0, 0, W, H);
}

// Per-line look of the score card; sizes and positions come from scorecard.ts.
const CARD_STYLE: Record<string, { weight: number; fill: string; outline?: number; blink?: boolean }> = {
  title: { weight: 900, fill: '#ffd76b', outline: 8 },
  titleLost: { weight: 900, fill: '#ff5d78' },
  subtitle: { weight: 800, fill: '#ffd23f', outline: 6 },
  subtitleGoal: { weight: 800, fill: '#8fe6c4', outline: 6 },
  score: { weight: 800, fill: '#ffffff' },
  bonus: { weight: 700, fill: '#ffd76b' },
  stats: { weight: 600, fill: '#8fe6c4' },
  drift: { weight: 700, fill: '#8fd0ff' },
  status: { weight: 700, fill: '#9fd0ff' },
  cont: { weight: 800, fill: '#ffffff', blink: true },
};

/** Fit the whole score card (summary lines, and the callsign keyboard on a new
 *  best) to the screen. Cached: the inputs only change when the run ends. */
let cardMemo: { key: string; card: ReturnType<typeof cardLayout> } | null = null;

/** Canvas px from the bottom edge to the top of the DOM support button, plus a
 *  margin, so the card never prints under it. -1 while it is not laid out. */
function supportButtonReserve(u: number): number {
  const btn = document.getElementById('support-btn');
  if (!btn) return 0;
  const r = btn.getBoundingClientRect();
  if (r.height === 0) return -1;
  const cssH = canvas.getBoundingClientRect().height || 1;
  return (cssH - r.top) * (H / cssH) + Math.max(6 * renderScale, 8 * u);
}
function scoreCard(s: NonNullable<typeof state.summary>, won: boolean, place: number): ReturnType<typeof cardLayout> {
  const lines = summaryLines({
    won,
    placeLabel: place > 0 ? ordinal(place) : '',
    score: s.score,
    bonus: state.finishBonus,
    timeLeftS: Math.ceil(state.finishTimeLeft),
    bonusPerSec: TIME_BONUS_PER_SEC,
    rank: overallGrade(state.stageResults.filter(Boolean)),
    rival: state.rivalResult ? (state.rivalResult.won ? 'WIN' : 'LOSS') : '',
    distanceM: s.distanceM,
    roses: s.roses,
    overtakes: s.overtakes,
    topSpeedKph: s.topSpeedKph,
    stone: state.stoneAge ? { joints: state.joints, stones: state.stones } : null,
    drifts: s.drifts,
    bestDriftS: s.bestDriftS,
    status: state.submitStatus,
    qualifies: state.qualifies,
    touch: isTouch,
  });
  const u = uiScale();
  const key = `${W}|${H}|${u}|${renderScale}|${state.qualifies}|${lines.map(l => l.id + l.text).join('\n')}`;
  if (cardMemo?.key === key) return cardMemo.card;
  // The support button sits under a card that is not asking for a callsign.
  const reserve = state.qualifies ? 0 : supportButtonReserve(u);
  const card = cardLayout({
    W, H, u, pxPerCss: renderScale, bottomInset: isTouch ? 44 * u : 0,
    qualifies: state.qualifies, bottomReserve: Math.max(0, reserve), lines, measure: measureCardText,
  });
  // Not laid out yet (the page has not shown the button): lay out again next frame.
  if (reserve >= 0) cardMemo = { key, card };
  return card;
}

function renderGameOver(_store: SpriteStore): void {
  const s = state.summary;
  if (!s) return;
  const u = uiScale();
  const won = state.outcome === 'finish';
  // A new board placing gets top billing on the card — the callsign prompt below
  // then banks it. rankOf is 0-based; +1 gives the human "Nth best" position.
  const place = state.qualifies ? rankOf(board, s.score) + 1 : 0;
  const card = scoreCard(s, won, place);
  // The scrim is baked into the frozen layer (drawGameOverScrim).
  if (won) drawFireworks(ctx);
  ctx.textAlign = 'center';

  for (const line of card.lines) {
    const style = CARD_STYLE[line.id];
    if (style.blink && Math.floor(state.time * 2) % 2 !== 0) continue;
    ctx.font = `${style.weight} ${line.px}px 'Trebuchet MS', sans-serif`;
    if (style.outline) outlinedText(line.text, W / 2, line.y, style.fill, line.ratio, style.outline);
    else {
      ctx.fillStyle = style.fill;
      ctx.fillText(line.text, W / 2, line.y);
    }
  }

  if (card.entry) drawNameEntry(ctx, W, u, state.nameValue, state.time, card.entry, nameCursor);
}

function renderMuteBadge(): void {
  const u = uiScale();
  ctx.textAlign = 'left';
  ctx.font = `700 ${14 * u}px 'Trebuchet MS', sans-serif`;
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.fillText('🔇 muted (M)', 24 * u, H - mobileHudBottomInset() - 70 * u);
}

// ---- loop ------------------------------------------------------------------

// Fixed-timestep simulation: physics and collision always advance in identical
// quanta regardless of the display (a 30 Hz phone, a 60 Hz laptop, a 144 Hz
// monitor), so the bike handles and crashes IDENTICALLY everywhere — variable
// per-frame dt was a quiet source of device-dependent collision behaviour.
// Sub-step remainders carry over in the accumulator. 1/240 keeps at least
// one sim step landing per frame on every common refresh rate.
const SIM_DT = 1 / 240;
const MAX_FRAME = 0.05; // clamp big pauses (tab switch) rather than fast-forward
let last = performance.now();
let simAccum = 0;

// Keep the menu's already-playing music quiet without touching persisted
// audio settings or creating an AudioContext on a fresh, unattended page.
function fadeTitleMusic(out: boolean): void {
  if (!currentMusicUrl()) return;
  const bus = getMusicDestination() as GainNode;
  const now = bus.context.currentTime;
  bus.gain.cancelScheduledValues(now);
  bus.gain.setTargetAtTime(out ? 0 : getMusicGain(), now, .055);
}

function dismissShowcase(): boolean {
  menuIdle.reset();
  if (!showcase) return false;
  showcase = undefined;
  paintedTitle = '';
  fadeTitleMusic(false);
  return true;
}

function updateShowcase(now: number): void {
  const store = state.store;
  const available = state.phase === 'title' && !document.hidden && !reducedMotion.matches &&
    !pit.screen && (!donateOverlay || donateOverlay.hidden) && recoveryPanel.hidden && !recoveryBusy &&
    !document.activeElement?.matches('button:focus-visible') &&
    state.time >= state.titleNotice.until &&
    !document.getElementById('signet-login-dialog')?.getClientRects().length;
  if (!menuIdle.due(now, available)) {
    if (showcase) dismissShowcase();
  } else if (!showcase && store) {
    showcase = new AttractRide(selectedTour, selectedTour === 'stone' ? stoneTrack : roadTrack, id => store.has(id), garage.colour);
    showcasePaint = 0;
    fadeTitleMusic(true);
  }
}

let padWakeHeld = false;
let wakeKey = '';
function consumeWake(e: Event): void {
  e.preventDefault();
  e.stopImmediatePropagation();
}
window.addEventListener('keydown', e => {
  const key = e.code || e.key;
  if (dismissShowcase() || (e.repeat && key === wakeKey)) {
    wakeKey = key;
    consumeWake(e);
  }
}, true);
window.addEventListener('keyup', e => {
  menuIdle.reset();
  if (wakeKey && (e.code || e.key) === wakeKey) {
    wakeKey = '';
    consumeWake(e);
  }
}, true);

// Swallow the entire wake gesture, including a touch's compatibility mouse
// events. A mouse click may deliver its first pointermove immediately before
// pointerdown, just as the menu buttons are coming back into view.
let wakePointer = false;
let wakeMoveUntil = 0;
window.addEventListener('pointermove', () => {
  if (dismissShowcase()) wakeMoveUntil = performance.now() + 180;
}, true);
window.addEventListener('pointerdown', e => {
  wakePointer = dismissShowcase() || performance.now() < wakeMoveUntil;
  wakeMoveUntil = 0;
  if (wakePointer) consumeWake(e);
}, true);
for (const event of ['touchstart','mousedown','click'] as const) {
  window.addEventListener(event, e => {
    if (dismissShowcase() || (wakePointer && (event !== 'click' || e.detail !== 0))) consumeWake(e);
    if (event === 'click') wakePointer = false;
  }, { capture:true, passive:false });
}
window.addEventListener('wheel', e => {
  if (dismissShowcase()) consumeWake(e);
}, { capture:true, passive:false });
window.addEventListener('focusin', dismissShowcase, true);

const mobileRenderPacer = isTouch ? new MobileRenderPacer() : undefined;
function frame(now: number): void {
  const rawMs = now - last;
  const elapsed = clamp(rawMs / 1000, 0, MAX_FRAME);
  last = now;
  // Never let a transient error kill the loop — if it did, resize() would stop
  // and the canvas would freeze at its old size (black bars on window growth).
  try {
    if (sceneSampled) adaptQuality(rawMs, now);
    pollPad();
    updateShowcase(now);
    simAccum += elapsed;
    while (simAccum >= SIM_DT) {
      simAccum -= SIM_DT;
      if (showcase) showcase.step(SIM_DT);
      else update(SIM_DT);
    }
    syncDomState();
    if (now >= recoveryRefreshAt && (state.phase === 'title' || state.phase === 'gameover')) {
      recoveryRefreshAt = now + 500;
      refreshRecoveryControls();
    } else if (!recoveryPanel.hidden && state.phase !== 'title' && state.phase !== 'gameover') recoveryPanel.hidden = true;
    // A silent cabinet loop needs less battery than a live ride. Keep polling
    // every frame for immediate dismissal even on a high-refresh display.
    if (showcase ? now >= showcasePaint : !mobileRenderPacer || mobileRenderPacer.shouldPaint(now, rawMs)) {
      if (showcase) showcasePaint = now + 1000/30 - .5;
      resize();
      render();
    }
  } catch (err) {
    console.error('frame error:', err);
  }
  requestAnimationFrame(frame);
}

// Dev-only visual harness: lets a headless browser jump the region/biome by
// distance (and speed) so background art can be reviewed without a 60s drive.
if ((import.meta as { env?: { DEV?: boolean } }).env?.DEV) {
  (window as unknown as { __hof: unknown }).__hof = {
    startRun,
    // Drive the real input and simulation at a controlled clock in browser tests.
    step: (ticks = 4) => {
      pollPad();
      for (let i = 0; i < ticks && state.phase === 'playing'; i++) update(SIM_DT);
    },
    get race() { return race; },
    get ghost() { return rivalGhost; },
    setDistance: (m: number) => { score.distance = m; },
    freezeSpeed: (mul: number) => { player.speed = player.maxSpeed * mul; },
    pause: (v: boolean) => { devPaused = v; },
    showTightCorner: () => {
      const target = track.segments.find(seg => seg.scenery.some(item => item.name.startsWith('prop-chevron-')));
      if (!target) return;
      player.z = Math.max(0, target.index - 24) * ROAD.segmentLength;
      player.speed = player.maxSpeed * 0.72;
    },
    /** Park the bike just before the Nth tunnel / overpass, so it can be reviewed. */
    seekOverhead: (kind: 'tunnel' | 'overpass' = 'tunnel', nth = 0, before = 14) => {
      const found = track.overheads.filter(o => o.kind === kind)[nth];
      if (!found) return false;
      player.z = Math.max(0, found.start - before) * ROAD.segmentLength;
      player.x = 0;
      player.vx = 0;
      return true;
    },
    /** Park the bike out wide at the start of a sustained bend, on the racing line. */
    seekBend: (dir: 1 | -1 = 1, minCurve = 6) => {
      const segs = track.segments;
      for (let i = 0; i < segs.length; i += 1) {
        if (segs[i].curve * dir < minCurve) continue;
        if ((segs[i + 60]?.curve ?? 0) * dir < minCurve) continue;
        player.z = i * ROAD.segmentLength;
        player.x = -0.85 * dir;
        player.vx = 0;
        return true;
      }
      return false;
    },
    showVictory: () => {
      if (state.phase !== 'playing') startRun();
      score.distance = state.finishDistance;
      winRun();
    },
    // Nudge the rider off the tarmac so the off-road rumble can be exercised.
    setLateral: (x: number) => { player.x = x; },
    // Slam a stopped car into the rider's path to force a wipeout on demand.
    plantCrashCar: () => {
      const car = world.traffic[0];
      car.z = player.z + RIDER_FWD + ROAD.segmentLength * 2; // just ahead of the drawn bike
      car.offset = player.x;
      car.driftAmp = 0;
      car.speed = 0;
      car.prevFwd = signedForward(car.z, player.z, track.length);
      car.prevLateral = player.x - car.offset;
      player.speed = Math.max(player.speed, player.maxSpeed * 0.6);
      state.invuln = 0;
    },
    state,
    player,
    world,
    // A getter: the binding is swapped per tour (stone rides its own track),
    // and a captured stale reference here would silently inspect the wrong road.
    get track() { return track; },
    get timer() { return timer; },
    get score() { return score; },
    get musicUrl() { return currentMusicUrl(); },
    get renderQuality() { return quality; },
    get bankCamera() { return bankCamera; },
    get lowDetail() { return lowDetail; },
    setLowDetail: (v: boolean) => { lowDetail = v; },
    setStaticScreens: (v: boolean) => { staticScreens = v; },
  };
}

async function boot(): Promise<void> {
  resize();
  // Offline/PWA support in production builds only — the service worker would
  // fight Vite's dev-server module graph. Napplets run in an opaque-origin
  // sandbox with no service workers.
  if (!NAPPLET && 'serviceWorker' in navigator && !(import.meta as { env?: { DEV?: boolean } }).env?.DEV) {
    navigator.serviceWorker.register(assetUrl('sw.js')).catch(() => undefined);
    watchForUpdate();
  }
  if (NAPPLET) preloadMusic(STAGE_MUSIC[selectedTour][0] ?? MUSIC_URL);
  initMusic(MUSIC_URL);
  // Region beds are NOT buffered here — that would pull ~13MB of music the
  // player may never reach onto the initial load. They're warmed just-in-time
  // instead: the run's first + next bed at startRun, the following bed at each
  // checkpoint (see startRun and the stage-change block in frame()).
  // Restore the persisted identity quietly. Boards load on demand.
  void restoreIdentity().catch(() => undefined);
  const store = new SpriteStore();
  brandPetrol(store);
  decorateTrack(roadTrack, buildSignVariants(store), buildBillboardVariants(store));
  decorateTrack(stoneTrack, buildSignVariants(store), buildBillboardVariants(store));
  state.store = store;
  last = performance.now();
  requestAnimationFrame(frame);
  // Hold the loading screen until the art is genuinely in. The old flow showed
  // the title immediately and streamed a hundred sprites underneath it — every
  // trimmed sprite costs a main-thread pixel pass, so phones spent their first
  // half-minute of PLAY fighting the loader. Now the whole store fills behind
  // the bar; the title and the run start with everything decoded and resident.
  const toTitle = (): void => {
    brandPetrol(store);
    buildSponsorStrip(store);
    // Rebuild + rescatter now the real art is in — this is also when the
    // rose-meme billboard first becomes available (its sticker art loads here).
    // Runs even if something (arcade handoff) already left the loading phase.
    decorateTrack(roadTrack, buildSignVariants(store), buildBillboardVariants(store));
    decorateTrack(stoneTrack, buildSignVariants(store), buildBillboardVariants(store));
    // (A bail that fires first and the real finish both land here; the second
    // must not pull the player off a run-start gate that reuses this phase.)
    if (state.phase === 'loading' && !tourGate) state.phase = 'title';
    // Idle prefetch of the selected tour's opening horizons: network and decode
    // only, so the run start usually has nothing left to wait for.
    const prefetch = (): void => { if (state.phase === 'title') void ensureTourArt(store, selectedTour); };
    if ('requestIdleCallback' in window) window.requestIdleCallback(prefetch, { timeout: 2000 });
    else setTimeout(prefetch, 500);
  };
  // Escape hatch for a dead/dripping connection: fallbacks cover every sprite,
  // so after 20s the game opens with whatever has landed (the rest keeps
  // streaming — no worse than the old behaviour).
  const bail = setTimeout(toTitle, 20_000);
  void loadSpritesInto(store, (done, total) => {
    state.loadDone = done;
    state.loadTotal = total;
  }, titleArt())
    .catch(() => undefined)
    .then(() => {
      clearTimeout(bail);
      toTitle();
    });
}

void boot();
