// Race records belong to this installation. A shared replay is unverified
// drawing data, never a local PB, signed identity, claim or board entry.
import type { Identity } from './nostr.js';
import type { RunSummary } from './scoring.js';
import { MODES } from './difficulty.js';
import { FINISH_M, STAGE_M, STONE_LEVELS, WORLD_LEVELS, type TourId } from './stages.js';
import { mondayUtc } from './standings.js';
import { kv } from './kv.js';
import { packFrames, unpackFrames, type Ghost } from './ghost.js';
export { GhostRecorder, ghostAt, type Ghost } from './ghost.js';

export interface Race {
  tour: TourId;
  mode: number;
  seed: number;
  day?: string;
}
export interface Challenge extends Ghost {
  name: string;
  pubkey?: string;
  unverified: true;
}

const DAY_MS = 86_400_000;
export function dailyRace(nowMs = Date.now()): Race & { day: string } {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const seed = Math.imul(Math.floor(nowMs / DAY_MS), 0x9e3779b1) >>> 0;
  return { tour: 'grand', mode: 1, seed, day };
}

function uint(n: number, max: number): boolean {
  return Number.isInteger(n) && n >= 0 && n <= max;
}
function validRace(race: Race): boolean {
  if (!race || !['grand', 'world', 'stone'].includes(race.tour)
    || !uint(race.mode, MODES.length - 1) || !uint(race.seed, 0xffffffff)) return false;
  if (race.day === undefined) return true;
  if (typeof race.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(race.day)) return false;
  const ms = Date.parse(race.day);
  if (!Number.isFinite(ms)) return false;
  const daily = dailyRace(ms);
  return daily.day === race.day && daily.seed === race.seed && daily.mode === race.mode && daily.tour === race.tour;
}

type Metrics = Pick<RunSummary, 'score' | 'distanceM' | 'topSpeedKph' | 'bestDriftS'>;
interface RecordEntry extends Metrics {
  race: Race;
  replayDistanceM: number;
  durationS: number;
  frames: string;
}

// Ordinary finish tapes can move to the nearest straight. The daily line
// is fixed, with only the last simulation step beyond the tape allowed.
const LIMIT_M: Record<TourId, number> = {
  grand: FINISH_M + 1000,
  world: WORLD_LEVELS * STAGE_M + 1000,
  stone: STONE_LEVELS * STAGE_M + 2601,
};
function validResult(race: Race, score: number, distanceM: number): boolean {
  return validRace(race) && uint(score, 20_000_000)
    && uint(distanceM, race.day ? STAGE_M + 1 : LIMIT_M[race.tour]);
}

// Nine tour/difficulty slots, and a ring of seven UTC weekdays. A stored date
// must match before it can count for the current week. Keep a session fallback
// for denied or full storage without duplicating working shell/localStorage.
const memory = new Map<string, string>();
function key(race: Race): string {
  const slot = race.day ? 'daily-' + new Date(race.day).getUTCDay() : race.tour + '-' + race.mode;
  return 'hangonfren:best:v1:' + slot;
}

function readSlot(race: Race): RecordEntry | null {
  try {
    const id = key(race);
    const raw = memory.get(id) ?? kv.getItem(id);
    if (!raw || raw.length > 75_000) return null;
    const entry: RecordEntry = JSON.parse(raw);
    if (!entry || !validResult(entry.race, entry.score, entry.distanceM)
      || key(entry.race) !== id || !uint(entry.topSpeedKph, 400)
      || !Number.isFinite(entry.bestDriftS) || entry.bestDriftS < 0 || entry.bestDriftS > 3600) return null;
    return entry;
  } catch { return null; }
}

export function bestMetrics(race: Race): Metrics | null {
  const best = readSlot(race);
  if (!best || best.race.day !== race.day) return null;
  const { score, distanceM, topSpeedKph, bestDriftS } = best;
  return { score, distanceM, topSpeedKph, bestDriftS };
}

export function bestGhost(race: Race): Ghost | null {
  const best = readSlot(race);
  if (!best || best.race.day !== race.day || !best.frames) return null;
  const { score, replayDistanceM: distanceM, durationS } = best;
  if (!uint(distanceM, best.distanceM)) return null;
  const frames = unpackFrames(best.frames, durationS, distanceM);
  return frames ? { score, distanceM, durationS, race: best.race, frames } : null;
}

/** Returns true on a score PB. Maxima for distance, speed and landed drift
 *  are independent. A slower ride can still set a new drift record. */
export function saveResult(race: Race, summary: RunSummary, ghost: Ghost | null): boolean {
  if (!validResult(race, summary.score, summary.distanceM) || (ghost && 'unverified' in ghost)) return false;
  const slot = readSlot(race);
  if (slot?.race.day && race.day && slot.race.day > race.day) return false;
  const best = slot?.race.day === race.day ? slot : null;
  const improved = !best || summary.score > best.score;
  if (!improved && summary.distanceM <= best.distanceM && summary.topSpeedKph <= best.topSpeedKph
    && summary.bestDriftS <= best.bestDriftS) return false;
  let frames = '';
  if (!improved) frames = best.frames;
  else if (ghost && ghost.score === summary.score && ghost.distanceM === summary.distanceM
    && key(ghost.race) === key(race) && ghost.race.seed === race.seed) {
    try { frames = packFrames(ghost); } catch { /* the stats still count */ }
  }
  const result: RecordEntry = {
    race: improved ? race : best.race,
    score: improved ? summary.score : best.score,
    replayDistanceM: improved ? summary.distanceM : best.replayDistanceM,
    distanceM: Math.max(best?.distanceM ?? 0, summary.distanceM),
    topSpeedKph: Math.max(best?.topSpeedKph ?? 0, summary.topSpeedKph),
    bestDriftS: Math.max(best?.bestDriftS ?? 0, summary.bestDriftS),
    durationS: improved ? ghost?.durationS ?? 0 : best.durationS,
    frames,
  };
  const id = key(race);
  const value = JSON.stringify(result);
  try {
    kv.setItem(id, value);
    memory.delete(id);
  } catch { memory.set(id, value); }
  return improved;
}

export function weeklyStandings(nowMs = Date.now()): { day: string; score: number | null }[] {
  const today = dailyRace(nowMs).day;
  const mondayMs = Date.parse(mondayUtc(today));
  return Array.from({ length: 7 }, (_, i) => {
    const race = dailyRace(mondayMs + i * DAY_MS);
    return { day: race.day, score: race.day > today ? null : bestMetrics(race)?.score ?? null };
  });
}

const MAX_TOKEN = 1900;
const PUBLIC_KEY = /^[0-9a-f]{64}$/;
export function riderName(name: string): string {
  const clean = name.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '').replace(/\s+/g, ' ').trim();
  return Array.from(clean).slice(0, 16).join('').trimEnd() || 'FREN';
}

/** Whitelist the public fields, never serialise the identity or the URL.
 *  Exclude guest keys, arcade handoffs, controller pairing and query data. */
export function challengeUrl(ghost: Ghost, identity: Identity, source: Pick<Location, 'protocol' | 'origin' | 'pathname'> = location): string {
  if (!/^https?:$/.test(source.protocol) || 'unverified' in ghost) throw new Error('Cannot share replay');
  const { tour, mode, seed, day } = ghost.race;
  const publicKey = identity.mode === 'nostr' && identity.pubkey && PUBLIC_KEY.test(identity.pubkey)
    ? identity.pubkey : null;
  const header = [1, tour, mode, seed, day ?? null, ghost.score, ghost.distanceM,
    ghost.durationS, riderName(identity.name), publicKey];
  const bytes = new TextEncoder().encode(JSON.stringify(header));
  const encoded = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const frames = packFrames(ghost, Math.floor((MAX_TOKEN - encoded.length - 1) / 4));
  return source.origin + source.pathname + '#fren=' + encoded + '.' + frames;
}

function decodeChallenge(token: string): Challenge | null {
  if (token.length > MAX_TOKEN || !/^[\w-]{1,320}\.[\w-]+$/.test(token)) return null;
  const [head, data] = token.split('.');
  const bytes = Uint8Array.from(atob(head.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  const header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!Array.isArray(header) || header.length !== 10) return null;
  const [version, tour, mode, seed, day, score, distanceM, durationS, name, pubkey] = header;
  const race = day === null ? { tour, mode, seed } : { tour, mode, seed, day };
  if (version !== 1 || !validResult(race, score, distanceM) || !distanceM || !Number.isFinite(durationS)
    || typeof name !== 'string' || name !== riderName(name)
    || (pubkey !== null && (typeof pubkey !== 'string' || !PUBLIC_KEY.test(pubkey)))) return null;
  const frames = unpackFrames(data, durationS, distanceM);
  if (!frames) return null;
  return { race, score, distanceM, durationS, frames, name, ...(pubkey ? { pubkey } : {}), unverified: true };
}

/** Consume only our own parameter. Leave independent arcade handoff bytes
 *  intact. Returning a challenge never starts a run or persists the link. */
export function consumeChallenge(): Challenge | null {
  try {
    if (!location.hash.includes('fren=') || location.hash.length > 64_000) return null;
    const params = location.hash.slice(1).split('&');
    const ours = params.filter(p => p.startsWith('fren='));
    if (!ours.length) return null;
    const rest = params.filter(p => !p.startsWith('fren=')).join('&');
    const path = location.pathname + location.search + (rest ? '#' + rest : '');
    try { history.replaceState(history.state, '', path); } catch { /* sandboxed frame */ }
    return ours.length === 1 ? decodeChallenge(ours[0].slice(5)) : null;
  } catch { return null; }
}
