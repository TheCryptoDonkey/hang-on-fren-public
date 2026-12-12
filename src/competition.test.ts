import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bestGhost, bestMetrics, challengeUrl, consumeChallenge, dailyRace, ghostAt, GhostRecorder,
  saveResult, weeklyStandings, type Race,
} from './competition.js';
import { createScore, summarise } from './scoring.js';
import type { Identity } from './nostr.js';

const source = new URL('https://example.test/arcade/hof/?controller=secret#gamestr-auth=private');
const rider: Identity = { mode: 'nostr', name: 'Zoë', pubkey: 'a'.repeat(64) };
const route: Race = { tour: 'grand', mode: 1, seed: 294 };
const now = Date.parse('2026-12-31T23:59:59.999Z');
const store = new Map<string, string>();
const replaceState = vi.fn();

function ride(race = route, score = 8700, time = 42.125) {
  const recorder = new GhostRecorder();
  for (let step = 1; step <= time * 240; step++) {
    const t = step / 240;
    recorder.sample(t, 80 * t, t / time, -t / time);
  }
  const summary = summarise({ ...createScore(), distance: time * 80, score, topSpeed: 254, bestDriftS: 1.4 }, time, 'time');
  const ghost = recorder.finish(race, summary)!;
  return { race, summary, ghost };
}
function readLink(link: string) {
  vi.stubGlobal('location', new URL(link));
  return consumeChallenge();
}

beforeEach(() => {
  store.clear();
  replaceState.mockClear();
  vi.stubGlobal('history', { replaceState, state: { marker: 1 } });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('local competition', () => {
  it('uses the UTC start day, a fixed Classic sprint and the same seed across time zones', () => {
    const today = dailyRace(now);
    expect(today).toMatchObject({ day: '2026-12-31', mode: 1, tour: 'grand' });
    expect(dailyRace(Date.parse('2027-01-01T05:29:59.999+05:30'))).toEqual(today);
    expect(dailyRace(now + 1).day).toBe('2027-01-01');
    expect(dailyRace(now + 1).seed).not.toBe(today.seed);
  });

  it('keeps one high per UTC date, Monday to Sunday, and reuses seven slots', () => {
    const day = 86_400_000;
    for (let i = -10; i <= 3; i++) {
      const race = dailyRace(now + i * day);
      const { summary, ghost } = ride(race, 5000 + i);
      expect(saveResult(race, summary, ghost)).toBe(true);
      expect(saveResult(race, { ...summary, score: 12 }, null)).toBe(false);
    }
    expect(store.size).toBe(7);
    const week = weeklyStandings(now + 3 * day);
    expect(week[0].day).toBe('2026-12-28');
    expect(week[6].day).toBe('2027-01-03');
    expect(week.map(e => e.score)).toEqual([4997, 4998, 4999, 5000, 5001, 5002, 5003]);
    expect(weeklyStandings(now + 4 * day).every(e => e.score === null)).toBe(true);
    expect(saveResult(dailyRace(now - 7 * day), ride().summary, null)).toBe(false);
    expect(bestGhost(dailyRace(now))?.score).toBe(5000);
    expect(bestGhost(route)).toBeNull();
  });

  it('keeps the top-scoring recording while updating independent bests and separating modes and tours', () => {
    const { summary, ghost } = ride();
    expect(saveResult(route, summary, ghost)).toBe(true);
    const other = ride({ ...route, seed: 488 }, 4300, 48);
    expect(saveResult(other.race, { ...other.summary, bestDriftS: 2.5, topSpeedKph: 260 }, other.ghost)).toBe(false);
    expect(bestMetrics(route)).toEqual({ score: 8700, topSpeedKph: 260, bestDriftS: 2.5, distanceM: 3840 });
    const loaded = bestGhost(other.race)!;
    expect(loaded.race).toEqual(route);
    expect(loaded.distanceM).toBe(3370);
    expect(loaded.durationS).toBe(42.125);
    expect(ghostAt(loaded, 13.1, 1000)?.distanceM).toBeCloseTo(48);
    expect(ghostAt(loaded, 42.125, 3370)?.x).toBeCloseTo(1, 1);
    expect(ghostAt(loaded, 42.125, 3370)?.lean).toBe(-1);
    expect(ghostAt(loaded, 42.13, 0)).toBeUndefined();
    expect(ghostAt(null, 0, 0)).toBeUndefined();
    expect(bestGhost({ ...route, mode: 0 })).toBeNull();
    expect(bestMetrics({ ...route, tour: 'world' })).toBeNull();
  });

  it('ignores corrupt or oversized saves and keeps playing on denied storage', () => {
    const race: Race = { ...route, tour: 'stone', mode: 2 };
    const { summary, ghost } = ride(race);
    saveResult(race, summary, ghost);
    const [key] = store.keys();
    const data = JSON.parse(store.get(key)!);
    store.set(key, JSON.stringify({ ...data, frames: 'AwW9' }));
    expect(bestGhost(race)).toBeNull();
    expect(bestMetrics(race)?.score).toBe(summary.score);
    for (const bad of ['{', JSON.stringify({ ...data, score: -1 }), 'A'.repeat(76_000)]) {
      store.set(key, bad);
      expect(bestMetrics(race)).toBeNull();
    }
    vi.stubGlobal('localStorage', undefined);
    expect(saveResult(race, summary, ghost)).toBe(true);
    expect(bestGhost(race)?.score).toBe(summary.score);
  });
});

describe('Race a Fren links', () => {
  it('keeps the arcade handoff intact, exports only public attribution and cannot save or reshare a received ghost', () => {
    const { ghost, summary } = ride();
    const link = challengeUrl(ghost, { ...rider, name: 'Zoë\u202e\n' }, source);
    expect(link.startsWith('https://example.test/arcade/hof/#fren=')).toBe(true);
    expect(link).not.toContain('controller');
    expect(link).not.toContain('gamestr-auth');
    const incoming = readLink(link + '&gamestr-auth=%2Fab%3D&other=ok')!;
    expect(replaceState).toHaveBeenCalledWith({ marker: 1 }, '', '/arcade/hof/#gamestr-auth=%2Fab%3D&other=ok');
    expect(incoming).toMatchObject({ race: route, score: 8700, pubkey: rider.pubkey, name: 'Zoë', unverified: true });
    expect(saveResult(route, summary, incoming)).toBe(false);
    expect(() => challengeUrl(incoming, rider, source)).toThrow();
    expect(store.size).toBe(0);
    const guest = readLink(challengeUrl(ghost, { ...rider, mode: 'guest', name: '' }, source))!;
    expect(guest.name).toBe('FREN');
    expect(guest.pubkey).toBeUndefined();
    expect(readLink(source.href)).toBeNull();
  });

  it('rejects altered day, mode, seed, measurements, identity, duplicate and truncated data', () => {
    const today = dailyRace(now);
    const { ghost } = ride(today);
    const link = challengeUrl(ghost, rider, source);
    expect(readLink(link)?.race).toEqual(today);
    const [header, data] = new URL(link).hash.slice(6).split('.');
    const original = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    const base = source.origin + '/#fren=';
    for (const [index, value] of [[0, 2], [1, 'world'], [2, 2], [3, 100], [4, '2026-02-31'],
      [5, -1], [6, 5400], [7, '1'], [8, 'abc\u202edef'], [9, 'invalid']] as const) {
      const changed = [...original];
      changed[index] = value;
      const token = Buffer.from(JSON.stringify(changed)).toString('base64url') + '.' + data;
      expect(readLink(base + token)).toBeNull();
    }
    for (const bad of [link.slice(0, -4), link + '&fren=duplicate', base + 'x'.repeat(1950), base + 'abc.', base + header + '.AAAA']) {
      expect(readLink(bad)).toBeNull();
    }
    expect(store.size).toBe(0);
  });

  it('fits a 42 km recording in a share link while preserving bends, speed and the finish', () => {
    const recorder = new GhostRecorder();
    const distance = (t: number) => 70 * t + 47 * Math.sin(Math.PI * t / 10) + 13 * Math.sin(Math.PI * t / 5);
    const x = (t: number) => 0.72 * Math.sin(Math.PI * t / 6);
    const lean = (t: number) => 0.96 * Math.sin(Math.PI * t / 4);
    for (let step = 1; step <= 600 * 240; step++) {
      const t = step / 240;
      recorder.sample(t, distance(t), x(t), lean(t));
    }
    const summary = summarise({ ...createScore(), score: 135_700, distance: 42_000 }, 600, 'finish');
    const ghost = recorder.finish(route, summary)!;
    const link = challengeUrl(ghost, rider, source);
    expect(link.length).toBeLessThan(2000);
    const received = readLink(link)!;
    expect(received.score).toBe(135_700);
    let maxGap = 0;
    let maxLateral = 0;
    for (let i = 0; i <= 6000; i++) {
      const t = i / 10;
      const frame = ghostAt(received, t, distance(t))!;
      maxGap = Math.max(maxGap, Math.abs(frame.distanceM));
      maxLateral = Math.max(maxLateral, Math.abs(frame.x - x(t)));
    }
    expect(maxGap).toBeLessThan(4);
    expect(maxLateral).toBeLessThan(0.3);
    expect(ghostAt(received, 600, 42_000)?.distanceM).toBe(0);
    expect(received.frames.length).toBeLessThan(ghost.frames.length);
  });
});
