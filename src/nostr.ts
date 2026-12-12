// The gamestr layer: player identity (guest keypair or NIP-07 extension),
// score claiming and the global leaderboard fetch. Mirrors neon-sentinel's
// GAME-SIGNED model: the finished run is POSTed to /api/claim with NIP-98 auth
// (signed by the PLAYER's key); the claim service (server/index.ts) checks the
// run is plausible, signs the kind-30762 with the GAME key and publishes it.
// The leaderboard therefore only trusts events authored by GAME_PUBKEY — a
// self-signed client event can never appear on it.
//
// Guest mode: a locally-generated Nostr keypair persisted in localStorage, so
// scores are attributable and the player can later "become" that identity.
// Nostr mode: signet-login (the same SDK as pallasite) — its picker offers a
// NIP-07 extension, cross-device QR, bunker URI, nsec and Amber, so nostr
// sign-in works on phones where no extension exists.

import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { bytesToHex, hexToBytes } from 'nostr-tools/utils';
import { GAME_ID, GAME_PUBKEY, GAME_TITLE, SCORE_KIND, type RunSummary } from './scoring.js';
import { assetUrl } from './asset-url.js';
import { DEFAULT_READ_RELAYS, DEFAULT_WRITE_RELAYS } from './relays.js';
import { consumeArcadeHandoff } from './arcade-handoff.js';
import { observeLoginQr } from './login-qr.js';
import { retainPersonalScore, discardPersonalScore, clearPublishedPersonalScore, pendingPersonalScores, type PendingPersonalScore } from './score-recovery.js';
import { standings, type BoardId, type BoardEntry } from './standings.js';
import { kv } from './kv.js';

const GUEST_KEY = 'hangonfren:guest:v1';
const MODE_KEY = 'hangonfren:identity-mode:v1';
const BOARD_CACHE_KEY = 'hangonfren:gamestr-board:v3'; // Per-tour results and daily scores
const BOARD_CACHE_TTL_MS = 4 * 60 * 1000;
const PUBLISH_TIMEOUT_MS = 4200;
const FETCH_TIMEOUT_MS = 4200;
const MAX_NAME_LEN = 12;
const CLAIM_API = '/api/claim';
const NIP98_KIND = 27235;
const SIGN_TIMEOUT_MS = 30_000;

export const WRITE_RELAYS = DEFAULT_WRITE_RELAYS;

const READ_RELAYS = DEFAULT_READ_RELAYS;

export type IdentityMode = 'guest' | 'nostr';

export interface Identity {
  mode: IdentityMode;
  /** Hex pubkey; null until the guest key is first created / extension connects. */
  pubkey: string | null;
  name: string;
}

interface StoredGuest {
  nsecHex: string;
  name: string;
  createdAt: number;
  v: 1;
}

export interface SignedEvent {
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
  id: string;
  pubkey: string;
  sig: string;
}

// ---- signet-login SDK (vendored IIFE bundles in public/) --------------------
// signet-verify assigns window.Signet; signet-login merges into it — loading
// in the reverse order drops login methods (see pallasite's auth.ts).

interface SignetSigner {
  capabilities?: { canSignEvents?: boolean };
  signEvent(event: Record<string, unknown>): Promise<unknown>;
  close?(): Promise<void>;
}

interface SignetSession {
  pubkey: string;
  method: string;
  displayName?: string;
  signer: SignetSigner;
}

declare global {
  interface Window {
    Signet?: {
      login(opts: { appName: string; theme?: 'light' | 'dark' | 'auto'; relayUrl?: string }): Promise<SignetSession | null>;
      restoreSession(): Promise<SignetSession | null>;
      logout(session?: SignetSession): Promise<void>;
      handleRedirectCallback?(options?: { waitForBunker?: boolean }): Promise<{ kind: string; session?: SignetSession }>;
    };
  }
}

const SIGNET_AUTH_RELAY = 'wss://relay.trotters.cc';
let signetLoadPromise: Promise<boolean> | null = null;
let signetSession: SignetSession | null = null;
let arcadeSession: SignetSession | null = null;
let identityEpoch = 0;
let currentMode: IdentityMode | null = null;

function loadScript(src: string, id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.getElementById(id) as HTMLScriptElement | null;
    if (existing?.dataset.loaded === '1') {
      resolve();
      return;
    }
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(`failed to load ${src}`)), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.id = id;
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve();
    };
    script.onerror = () => reject(new Error(`failed to load ${src}`));
    document.head.appendChild(script);
  });
}

async function ensureSignetLoaded(): Promise<boolean> {
  if (typeof window.Signet?.login === 'function') return true;
  if (!signetLoadPromise) {
    signetLoadPromise = (async () => {
      await loadScript(assetUrl('signet-verify.iife.js'), 'hof-signet-verify-sdk');
      await loadScript(assetUrl('signet-login.iife.js'), 'hof-signet-login-sdk');
      return typeof window.Signet?.login === 'function';
    })().catch(err => {
      console.warn('[gamestr] failed to load Signet SDK:', err);
      signetLoadPromise = null;
      return false;
    });
  }
  return signetLoadPromise;
}

/** True when the nostr session's signer can actually sign (an auth-only QR
 *  identity proof cannot — claims are then skipped, scores stay local). */
function sessionCanSign(session: SignetSession | null): boolean {
  return session?.signer?.capabilities?.canSignEvents === true;
}

// ---- identity ---------------------------------------------------------------

export function loadIdentityMode(): IdentityMode {
  if (currentMode !== null) return currentMode;
  try {
    return kv.getItem(MODE_KEY) === 'nostr' ? 'nostr' : 'guest';
  } catch {
    return 'guest';
  }
}

export function saveIdentityMode(mode: IdentityMode): void {
  currentMode = mode;
  try { kv.setItem(MODE_KEY, mode); } catch { /* private mode */ }
}

export function cleanGuestName(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LEN);
  return clean || 'FREN';
}

function readGuest(): StoredGuest | null {
  try {
    const raw = kv.getItem(GUEST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredGuest>;
    if (typeof parsed.nsecHex !== 'string' || !/^[0-9a-f]{64}$/i.test(parsed.nsecHex)) return null;
    if (typeof parsed.name !== 'string') return null;
    return {
      nsecHex: parsed.nsecHex.toLowerCase(),
      name: cleanGuestName(parsed.name),
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      v: 1,
    };
  } catch {
    return null;
  }
}

function writeGuest(record: StoredGuest): void {
  try { kv.setItem(GUEST_KEY, JSON.stringify(record)); } catch { /* ignore */ }
}

/** Create (or restore) the guest keypair. Freshly-created guests publish a
 *  kind-0 profile so leaderboards can show their name. */
function loadOrCreateGuest(name: string): StoredGuest {
  const existing = readGuest();
  if (existing) return existing;
  const stored: StoredGuest = {
    nsecHex: bytesToHex(generateSecretKey()),
    name: cleanGuestName(name),
    createdAt: Date.now(),
    v: 1,
  };
  writeGuest(stored);
  void publishGuestProfile(stored).catch(() => undefined);
  return stored;
}

/** Rename the stored guest (no-op without a change) and republish the profile. */
export function renameGuest(name: string): void {
  const clean = cleanGuestName(name);
  const stored = readGuest();
  if (!stored) {
    loadOrCreateGuest(clean);
    return;
  }
  if (stored.name === clean) return;
  const next = { ...stored, name: clean };
  writeGuest(next);
  void publishGuestProfile(next).catch(() => undefined);
}

export function getIdentity(): Identity {
  if (loadIdentityMode() === 'nostr' && signetSession) {
    const name = signetSession.displayName?.trim() || `${signetSession.pubkey.slice(0, 8)}…`;
    return { mode: 'nostr', pubkey: signetSession.pubkey, name: name.slice(0, 16) };
  }
  const guest = readGuest();
  return {
    mode: 'guest',
    pubkey: guest ? safePubkey(guest.nsecHex) : null,
    name: guest?.name ?? 'FREN',
  };
}

function safePubkey(nsecHex: string): string | null {
  try {
    return getPublicKey(hexToBytes(nsecHex));
  } catch {
    return null;
  }
}

/** Interactive nostr sign-in via the signet-login picker (extension / QR /
 *  bunker / nsec / Amber — works on phones). Resolves the pubkey, or null if
 *  the SDK failed to load or the player dismissed the dialog. */
export async function connectNostr(): Promise<string | null> {
  const epoch = ++identityEpoch;
  if (!(await ensureSignetLoaded()) || !window.Signet || epoch !== identityEpoch) return null;
  let stopQr: (() => void) | undefined;
  try {
    // Keep the SDK's link and other login methods available if the optional
    // QR drawing module cannot load.
    stopQr = await observeLoginQr().catch(err => {
      console.warn('[gamestr] QR rendering enhancement unavailable:', err);
      return undefined;
    });
    if (epoch !== identityEpoch) return null;
    const session = await window.Signet.login({
      appName: GAME_TITLE,
      theme: 'dark',
      relayUrl: SIGNET_AUTH_RELAY,
    });
    if (!session) return null;
    if (epoch !== identityEpoch) { void session.signer.close?.().catch(() => undefined); return null; }
    const previous = signetSession;
    signetSession = session;
    if (previous && previous !== session) void previous.signer.close?.().catch(() => undefined);
    saveIdentityMode('nostr');
    return session.pubkey;
  } catch (err) {
    console.warn('[gamestr] nostr sign-in failed:', err);
    return null;
  } finally {
    stopQr?.();
  }
}

/** Restore the persisted identity mode on boot (quietly resumes the Signet
 *  session, and consumes a redirect-mode callback if one is in the URL). */
export async function restoreIdentity(): Promise<Identity> {
  const epoch = ++identityEpoch;
  const handoff = await consumeArcadeHandoff(GAME_ID);
  if (epoch !== identityEpoch) {
    if (handoff) void handoff.signer.close?.().catch(() => undefined);
    return getIdentity();
  }
  if (handoff) {
    signetSession = handoff;
    rememberArcadeSession(handoff);
    saveIdentityMode('nostr');
    return getIdentity();
  }
  if (loadIdentityMode() === 'nostr') {
    let restored: SignetSession | null = null;
    if (await ensureSignetLoaded() && window.Signet && epoch === identityEpoch) {
      try {
        const callback = await window.Signet.handleRedirectCallback?.({ waitForBunker: true });
        restored = (callback?.kind === 'session' && callback.session)
          ? callback.session : await window.Signet.restoreSession();
      } catch { restored = null; }
    }
    if (epoch !== identityEpoch) {
      if (restored) void restored.signer.close?.().catch(() => undefined);
      return getIdentity();
    }
    signetSession = restored;
    if (!signetSession) saveIdentityMode('guest');
  }
  return getIdentity();
}

export function useGuestMode(): void {
  identityEpoch++;
  saveIdentityMode('guest');
  const session = signetSession;
  signetSession = null;
  if (session && window.Signet) void window.Signet.logout(session).catch(() => session.signer.close?.());
  else if (session) void session.signer.close?.().catch(() => undefined);
}

// ---- signing + publishing ----------------------------------------------------

async function publishGuestProfile(stored: StoredGuest): Promise<void> {
  const secret = hexToBytes(stored.nsecHex);
  const event = finalizeEvent({
    kind: 0,
    created_at: Math.floor(Date.now() / 1000),
    content: JSON.stringify({
      name: stored.name,
      display_name: stored.name,
      about: 'Hang On, Fren guest rider. Grab the roses, mind the corners.',
      client: `${GAME_ID}-guest`,
    }),
    tags: [],
  }, secret) as SignedEvent;
  await publishToRelays(event);
}

/** The selected identity that authenticated a claim. */
export type SignedAs = 'nostr' | 'guest';

export class ScoreSigningError extends Error {
  constructor(readonly saved = true) {
    super(saved ? 'Personal score not sent: reconnect the original Nostr account and retry.'
      : 'Personal score not sent: this browser could not save a retry receipt.');
    this.name = 'ScoreSigningError';
  }
}

function rememberArcadeSession(session: SignetSession): void { arcadeSession = session; }

function selectedSessionIsCurrent(identity: Identity, session: SignetSession | null, epoch: number): boolean {
  return epoch === identityEpoch && identity.mode === 'nostr' && session !== null && signetSession === session
    && loadIdentityMode() === 'nostr' && session.pubkey === identity.pubkey;
}

/** Personal claims never fall back to another identity. Pin the selected
 * session across asynchronous signing and verify its canonical response. */
async function signWithIdentity(template: {
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
}, identity: Identity, session: SignetSession | null, epoch: number, guestNameHint?: string): Promise<{ event: SignedEvent; signedAs: SignedAs }> {
  if (identity.mode === 'nostr') {
    if (!selectedSessionIsCurrent(identity, session, epoch) || !sessionCanSign(session)) throw new ScoreSigningError();
    const requested = JSON.parse(JSON.stringify(template)) as typeof template;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        session!.signer.signEvent(JSON.parse(JSON.stringify(requested))),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new ScoreSigningError()), SIGN_TIMEOUT_MS);
        }),
      ]);
      if (!selectedSessionIsCurrent(identity, session, epoch) || typeof response !== 'object' || response === null) throw new ScoreSigningError();
      // Copy only event fields; never trust provider caches or mutable objects.
      const returned = response as SignedEvent;
      const event = { kind: returned.kind, created_at: returned.created_at,
        tags: returned.tags, content: returned.content, pubkey: returned.pubkey,
        id: returned.id, sig: returned.sig };
      if (event.pubkey !== identity.pubkey || event.kind !== requested.kind
        || event.created_at !== requested.created_at || event.content !== requested.content
        || JSON.stringify(event.tags) !== JSON.stringify(requested.tags) || !verifyEvent(event)) throw new ScoreSigningError();
      return { event, signedAs: 'nostr' };
    } catch {
      throw new ScoreSigningError();
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  if (getIdentity().mode !== 'guest' || getIdentity().pubkey !== identity.pubkey) throw new ScoreSigningError();
  const guest = loadOrCreateGuest(guestNameHint ?? 'FREN');
  return { event: finalizeEvent(template, hexToBytes(guest.nsecHex)) as SignedEvent, signedAs: 'guest' };
}

export interface SubmitScoreOptions {
  runId: string;
  playerName?: string;
  level: number;
  /** Which tour the run rode — the prehistoric stone tour publishes tagged and
   *  namespaced so it never mixes with the road boards. */
  tour?: 'grand' | 'world' | 'stone' | 'daily';
  /** Wall-clock ms bounds of the run — the claim service sanity-checks them. */
  startedAt: number;
  finishedAt: number;
  endedBy: 'time' | 'finish';
  /** Bitcoin chain tip when the run ended — flavour stamped onto the event. */
  btcBlock?: number;
  /** BTC price in US cents when the run ended. */
  btcUsdCents?: number;
}

export interface PublishOutcome {
  ok: number;
  total: number;
  /** 'published' = live on relays; 'accepted' = signed but not on relays (all
   *  publishes failed, or the run didn't beat the player's best at that level —
   *  score events are per-level addressable, so only improvements go out);
   *  'rejected' = the claim service refused the run (error says why). */
  status: 'published' | 'accepted' | 'rejected';
  /** Service refusal reason, only on 'rejected' (e.g. 'implausible_score'). */
  error?: string;
  /** An accepted run may be superseded by a better run. */
  reason?: string;
  /** Which selected identity authenticated the claim. */
  signedAs: SignedAs;
}

/** Pure: clock offset (server − local) in ms from an HTTP Date header, 0 when
 *  the header is missing or unparseable. */
export function clockOffsetMs(dateHeader: string | null, localNowMs: number): number {
  if (!dateHeader) return 0;
  const serverMs = Date.parse(dateHeader);
  return Number.isFinite(serverMs) ? serverMs - localNowMs : 0;
}

/** Measure how far this device's clock is from the claim service's. Phone
 *  clocks are routinely minutes adrift, and the service enforces NIP-98
 *  freshness (±60 s) and run staleness against ITS clock — so claims are
 *  submitted in server time. Best-effort: 0 when the service is unreachable
 *  (the claim POST would fail anyway). */
async function fetchClaimHealth(checkBoards: boolean): Promise<{offset: number; supported: boolean}> {
  try {
    return await withClaimDeadline(FETCH_TIMEOUT_MS, async signal => {
      const res = await fetch(`${CLAIM_API}/health`, { cache: 'no-store', signal });
      const offset = clockOffsetMs(res.headers.get('date'), Date.now());
      const supported = !checkBoards || (res.ok && (await res.json()).board_version >= 2);
      return {offset, supported};
    });
  } catch {
    return {offset: 0, supported: !checkBoards};
  }
}

const CLAIM_TIMEOUT_MS = 15_000;
const personalClaims = new Map<string, Promise<PublishOutcome | null>>();

function personalClaimKey(pubkey: string, runId: string): string {
  return `${pubkey}:${runId}`;
}

export function personalScoreIsPending(pubkey: string, runId: string): boolean {
  return personalClaims.has(personalClaimKey(pubkey, runId));
}

async function withClaimDeadline<T>(milliseconds: number, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error('claim-timeout')); }, milliseconds);
  });
  try { return await Promise.race([operation(controller.signal), timeout]); }
  finally { clearTimeout(timer); }
}

/**
 * Claim the finished run: NIP-98-sign the payload with the PLAYER's key and
 * POST it to the claim service, which validates, signs the score event with
 * the GAME key and publishes it. Null = score stays local (no service
 * reachable or no key could sign the auth). A refused claim comes back as
 * status 'rejected' with the service's reason — it is NOT null, because "the
 * server said no" and "the server never heard about it" must never wear the
 * same message again (that disguise hid a three-day outage in July 2026).
 */
export function submitScore(summary: RunSummary, opts: SubmitScoreOptions, identity = getIdentity()): Promise<PublishOutcome | null> {
  const key = identity.mode === 'nostr' && identity.pubkey
    ? personalClaimKey(identity.pubkey, opts.runId) : null;
  const pending = key ? personalClaims.get(key) : undefined;
  if (pending) return pending;
  const claim = submitScoreAttempt(structuredClone(summary), structuredClone(opts), { ...identity });
  if (!key) return claim;
  const tracked = claim.finally(() => {
    if (personalClaims.get(key) === tracked) personalClaims.delete(key);
  });
  personalClaims.set(key, tracked);
  return tracked;
}

async function submitScoreAttempt(summary: RunSummary, opts: SubmitScoreOptions, identity: Identity): Promise<PublishOutcome | null> {
  if (summary.score <= 0) return null; // boards ignore zero scores
  const session = signetSession;
  const epoch = identityEpoch;
  const retained = identity.mode !== 'nostr' || !identity.pubkey
    || retainPersonalScore({ pubkey: identity.pubkey, summary, options: opts, arcade: session === arcadeSession });
  // Shift the run's wall-clock bounds and the auth timestamp into server time;
  // both bounds move together, so the duration/wall-clock relation the service
  // checks is preserved.
  // Older servers merge World Tour into Grand. Never post to that namespace.
  const {offset: clockOffset, supported} = await fetchClaimHealth(opts.tour === 'world' || opts.tour === 'daily');
  if (!supported) return null;
  // Keep a daily on the UTC course that the player actually rode, even when
  // a delayed retry or clock correction would move it across midnight.
  const runOffset = opts.tour === 'daily' ? 0 : clockOffset;

  // Pin identity before awaiting either the clock or the signer. A personal
  // claim that cannot sign stays local and asks for the original account.
  const mode = identity.mode;
  const attempt = async (): Promise<{ bodyJson: string; auth: SignedEvent; signedAs: SignedAs }> => {
    const claim = {
      game: GAME_ID,
      score: summary.score,
      distance_m: summary.distanceM,
      duration_s: summary.durationS,
      started_at: opts.startedAt + runOffset,
      finished_at: opts.finishedAt + runOffset,
      run_id: opts.runId,
      roses: summary.roses,
      overtakes: summary.overtakes,
      crashes: summary.crashes,
      top_speed_kph: summary.topSpeedKph,
      drifts: summary.drifts,
      level: opts.level,
      ended_by: opts.endedBy,
      ...(opts.tour ? { tour: opts.tour } : {}),
      ...(opts.playerName ? { player_name: opts.playerName } : {}),
      ...(opts.btcBlock ? { btc_block: opts.btcBlock } : {}),
      ...(opts.btcUsdCents ? { btc_usd_cents: opts.btcUsdCents } : {}),
      player_mode: mode,
    };
    const bodyJson = JSON.stringify(claim);
    const url = `${location.origin}${CLAIM_API}`;
    const signed = await signWithIdentity({
      kind: NIP98_KIND,
      created_at: Math.floor((Date.now() + clockOffset) / 1000),
      content: '',
      tags: [
        ['u', url],
        ['method', 'POST'],
        ['payload', await sha256Hex(bodyJson)],
      ],
    }, identity, session, epoch, opts.playerName);
    return { bodyJson, auth: signed.event, signedAs: signed.signedAs };
  };
  const prepared = await attempt().catch(error => {
    if (error instanceof ScoreSigningError && !retained) throw new ScoreSigningError(false);
    throw error;
  });
  if (identity.mode === 'nostr' && !selectedSessionIsCurrent(identity, session, epoch)) throw new ScoreSigningError();
  const signedAs = prepared.signedAs;

  let response: { res: Response; data: unknown };
  try {
    response = await withClaimDeadline(CLAIM_TIMEOUT_MS, async signal => {
      const res = await fetch(CLAIM_API, {
        method: 'POST',
        headers: {
          authorization: `Nostr ${utf8Base64(JSON.stringify(prepared.auth))}`,
          'content-type': 'application/json',
        },
        body: prepared.bodyJson,
        signal,
      });
      return { res, data: await res.json() as unknown };
    });
  } catch {
    return null; // no claim service reachable — score stays local
  }
  const { res, data } = response;
  if (typeof data !== 'object' || data === null) return null;
  const result = data as { ok?: unknown; error?: unknown; published?: { ok?: unknown; total?: unknown }; status?: unknown; reason?: unknown };
  if (result.ok !== true) {
    console.warn('[gamestr] claim rejected:', data);
    return {
      ok: 0,
      total: 0,
      status: 'rejected',
      error: typeof result.error === 'string' ? result.error : `http_${res.status}`,
      signedAs,
    };
  }
  const ok = typeof result.published?.ok === 'number' ? result.published.ok : 0;
  const total = typeof result.published?.total === 'number' ? result.published.total : 0;
  if (ok > 0 && identity.mode === 'nostr' && identity.pubkey) clearPublishedPersonalScore(identity.pubkey, opts.runId, { summary, options: opts });
  return { ok, total, status: ok > 0 ? 'published' : 'accepted', signedAs,
    ...(typeof result.reason === 'string' ? { reason: result.reason } : {}) };
}

/** Confirmation must still belong to the same selected account and session. */
export function discardSavedPersonalScore(receipt: PendingPersonalScore, confirmRemoval: () => boolean): boolean {
  const identity = getIdentity();
  const epoch = identityEpoch;
  if (identity.mode !== 'nostr' || identity.pubkey !== receipt.pubkey ||
      personalScoreIsPending(receipt.pubkey, receipt.options.runId)) return false;
  if (!confirmRemoval()) return false;
  const current = getIdentity();
  if (identityEpoch !== epoch || current.mode !== 'nostr' || current.pubkey !== receipt.pubkey ||
      personalScoreIsPending(receipt.pubkey, receipt.options.runId)) return false;
  return discardPersonalScore(receipt);
}

export async function retryPersonalScore(receipt: PendingPersonalScore): Promise<PublishOutcome | null> {
  const identity = getIdentity();
  const saved = pendingPersonalScores().find(item => item.pubkey === receipt.pubkey && item.options.runId === receipt.options.runId);
  if (!saved || identity.mode !== 'nostr' || identity.pubkey !== saved.pubkey) throw new ScoreSigningError();
  return submitScore(saved.summary, saved.options);
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

function utf8Base64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function publishToRelays(event: SignedEvent): Promise<boolean[]> {
  return Promise.all(WRITE_RELAYS.map(relay => publishToRelay(relay, event)));
}

function publishToRelay(relay: string, event: SignedEvent): Promise<boolean> {
  return new Promise(resolve => {
    if (typeof WebSocket === 'undefined') {
      resolve(false);
      return;
    }
    let ws: WebSocket;
    let settled = false;
    const settle = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* ignore */ }
      resolve(ok);
    };
    const timer = setTimeout(() => settle(false), PUBLISH_TIMEOUT_MS);
    try {
      ws = new WebSocket(relay);
    } catch {
      clearTimeout(timer);
      resolve(false);
      return;
    }
    ws.onopen = () => {
      try { ws.send(JSON.stringify(['EVENT', event])); } catch { settle(false); }
    };
    ws.onmessage = ev => {
      let msg: unknown;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ''); } catch { return; }
      if (!Array.isArray(msg) || msg[0] !== 'OK' || msg[1] !== event.id) return;
      settle(msg[2] === true);
    };
    ws.onerror = () => settle(false);
    ws.onclose = () => settle(false);
  });
}

// ---- global leaderboard --------------------------------------------------------

export interface GlobalScore {
  pubkey: string;
  name: string;
  score: number;
  distanceM: number;
  at: number;
}

interface BoardCache {
  entries: BoardEntry[];
  fetchedAt: number;
}

function readBoardCache(): BoardCache | null {
  try {
    const raw = kv.getItem(BOARD_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BoardCache>;
    if (!Array.isArray(parsed.entries) || typeof parsed.fetchedAt !== 'number') return null;
    return { entries: parsed.entries as BoardEntry[], fetchedAt: parsed.fetchedAt };
  } catch {
    return null;
  }
}

/**
 * Fetch the global hangonfren board: kind-30762 events AUTHORED BY THE GAME
 * KEY (self-signed player events never qualify — same trust model as
 * neon-sentinel/pallasite), signature-verified, best-per-player (the `p` tag),
 * top `limit` by score. Serves a short localStorage cache first so the title
 * screen isn't waiting on sockets.
 */
let pendingBoard: Promise<BoardEntry[]> | undefined;
export async function fetchGlobalBoard(limit = 5, force = false, board: BoardId = 'grand'): Promise<GlobalScore[]> {
  const rows = await (pendingBoard ??= fetchEntries(force).finally(() => { pendingBoard = undefined; }));
  return standings(rows, board, new Date().toISOString().slice(0,10), limit);
}

async function fetchEntries(force: boolean): Promise<BoardEntry[]> {
  const cached = readBoardCache();
  if (!force && cached && Date.now() - cached.fetchedAt < BOARD_CACHE_TTL_MS) {
    return cached.entries;
  }
  const events = await Promise.all(READ_RELAYS.map(relay => fetchScoresFromRelay(relay)));
  const unique = new Set<string>();
  const entries: BoardEntry[] = [];
  const flat = events.flat();
  for (let i = 0; i < flat.length; i += 1) {
    const event = flat[i];
    if (unique.has(event.id)) continue;
    // Schnorr verification is 1-3ms of field maths per event, and a relay dump
    // can be dozens of events — verified in a tight loop that lands mid-run,
    // it's a dropped-frames hitch. Yield to the frame between events so the
    // cost smears invisibly across time instead.
    if (i > 0) await new Promise(resolve => setTimeout(resolve, 0));
    if (!isValidScoreEvent(event)) continue;
    unique.add(event.id);
    const tag = (name: string): string | undefined => event.tags.find(t => t[0] === name)?.[1];
    const score = Number(tag('score'));
    if (!Number.isFinite(score) || score <= 0) continue;
    if (tag('cheated') === 'true') continue;
    const tour = tag('tour') ?? 'grand';
    if (tour !== 'grand' && tour !== 'world' && tour !== 'stone' && tour !== 'daily') continue;
    const day = tag('day');
    if (tour === 'daily' && !/^\d{4}-\d{2}-\d{2}$/.test(day ?? '')) continue;
    // Game-signed events attribute the player via the `p` tag; without one
    // there is nobody to credit, so the event is skipped.
    const player = tag('p');
    if (!player || !/^[0-9a-f]{64}$/i.test(player)) continue;
    const entry: BoardEntry = {
      tour, day,
      pubkey: player.toLowerCase(),
      name: (tag('playerName') ?? tag('player') ?? `${player.slice(0, 8)}…`).slice(0, MAX_NAME_LEN),
      score: Math.floor(score),
      distanceM: Number(tag('distance')) || 0,
      at: event.created_at,
    };
    entries.push(entry);
  }
  if (entries.length || !cached) {
    try { kv.setItem(BOARD_CACHE_KEY, JSON.stringify({ entries, fetchedAt: Date.now() })); } catch { /* ignore */ }
  }
  const out = entries.length ? entries : cached?.entries ?? [];
  return out;
}

function isValidScoreEvent(event: SignedEvent): boolean {
  if (event.kind !== SCORE_KIND) return false;
  if (event.pubkey !== GAME_PUBKEY) return false; // game-signed only
  if (!event.tags.some(t => t[0] === 'game' && t[1] === GAME_ID)) return false;
  try {
    return verifyEvent(event);
  } catch {
    return false;
  }
}

function fetchScoresFromRelay(relay: string): Promise<SignedEvent[]> {
  return new Promise(resolve => {
    if (typeof WebSocket === 'undefined') {
      resolve([]);
      return;
    }
    const events: SignedEvent[] = [];
    let ws: WebSocket;
    let settled = false;
    const settle = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* ignore */ }
      resolve(events);
    };
    const timer = setTimeout(settle, FETCH_TIMEOUT_MS);
    try {
      ws = new WebSocket(relay);
    } catch {
      clearTimeout(timer);
      resolve([]);
      return;
    }
    const subId = `hof-${Math.random().toString(36).slice(2, 10)}`;
    ws.onopen = () => {
      try {
        // No '#game' tag filter: relays only index single-letter tags (NIP-01),
        // so filtering on the multi-letter `game` tag returns nothing on most
        // of them. Kind + author narrows it enough; isValidScoreEvent checks
        // the game tag client-side.
        ws.send(JSON.stringify(['REQ', subId, { kinds: [SCORE_KIND], authors: [GAME_PUBKEY], limit: 200 }]));
      } catch {
        settle();
      }
    };
    ws.onmessage = ev => {
      let msg: unknown;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ''); } catch { return; }
      if (!Array.isArray(msg)) return;
      if (msg[0] === 'EVENT' && msg[1] === subId && typeof msg[2] === 'object' && msg[2] !== null) {
        events.push(msg[2] as SignedEvent);
      } else if (msg[0] === 'EOSE' && msg[1] === subId) {
        settle();
      }
    };
    ws.onerror = () => settle();
    ws.onclose = () => settle();
  });
}
