// The public frame does not allow <audio>. Feed verified AAC bytes into
// the same Web Audio bus as the web edition, including ducking and mute.
import { getMusicDestination, getMusicGain } from '../audio.js';
import { loadAssetBytes, openingFor } from './asset-url.js';

const compressed = new Map<string, ArrayBuffer>();
const pending = new Set<string>();
let downloading = '';
let transfer: AbortController | undefined;
let decoding = false;
let theme = '';
let selected = '';
let live: { url: string; node: AudioBufferSourceNode; started: number; opening: boolean } | undefined;

// Decode only the selected track. A whole tour of decoded stereo would
// take hundreds of MB. Keep the last loop running until the swap is ready.
async function switchTrack(): Promise<void> {
  if (decoding || !selected) return;
  const url = selected;
  const bytes = compressed.get(url);
  if (live?.url === url && (!live.opening || !bytes)) return;
  const opening = bytes ? undefined : openingFor(url);
  if (!bytes && !opening) return;
  decoding = true;
  try {
    const dest = getMusicDestination() as GainNode;
    const ctx = dest.context;
    // decodeAudioData takes ownership of its input.
    const buffer = await ctx.decodeAudioData(bytes ? bytes.slice(0) : await opening!.arrayBuffer());
    if (selected !== url || (opening && compressed.has(url))) return;
    const next = ctx.createBufferSource();
    next.buffer = buffer;
    next.loop = true;
    next.connect(dest);
    if (dest.gain.value < .01) dest.gain.value = getMusicGain();
    // The opening is a packet-for-packet cut from the full track. Hand off
    // on the same sample clock, even after the short loop has repeated.
    const now = ctx.currentTime;
    const offset = live?.url === url && live.opening
      ? (now - live.started) % live.node.buffer!.duration : 0;
    next.start(now, offset);
    live?.node.stop(now);
    live?.node.disconnect();
    live = { url, node: next, started: now, opening: !!opening };
  } catch (error) {
    console.warn('[napplet] music decode unavailable:', error);
  } finally {
    decoding = false;
    if (selected !== url || (opening && compressed.has(url))) void switchTrack();
  }
}

// The shell times out simultaneous multi-MB transfers. Queue the tour's
// compressed tracks and prioritise the track selected by the player.
async function download(): Promise<void> {
  if (downloading) return;
  try {
    while (pending.size) {
      const url = pending.has(selected) ? selected : pending.values().next().value!;
      pending.delete(url);
      downloading = url;
      for (let attempt = 0; attempt < 3; attempt++) {
        const request = new AbortController();
        transfer = request;
        const timeout = setTimeout(() => request.abort(), 26_000);
        try {
          const bytes = await loadAssetBytes(url, request.signal, attempt === 1);
          compressed.set(url, bytes);
          if (url === selected) void switchTrack();
          break;
        } catch (error) {
          if (url !== selected) break; // a later selection can try again
          const code = (error as { code?: string })?.code;
          if (code === 'blocked-by-policy' || code === 'quota-exceeded' || code === 'too-large') break;
          if (attempt === 2) console.warn('[napplet] music unavailable:', error);
        } finally {
          clearTimeout(timeout);
          transfer = undefined;
        }
      }
    }
  } finally {
    downloading = '';
  }
}

export function initMusic(url: string): void {
  theme = url;
  preloadMusic(url);
}

export function preloadMusic(url: string): void {
  if (!url || downloading === url || compressed.has(url)) return;
  pending.add(url);
  void download();
}

export function startMusic(url = theme): void {
  if (!url) return;
  selected = url;
  void switchTrack();
  if (!compressed.has(url)) {
    if (downloading !== url) transfer?.abort();
    preloadMusic(url);
  }
}

export function currentMusicUrl(): string | null {
  return selected || null;
}
