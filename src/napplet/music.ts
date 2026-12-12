// The public frame does not allow <audio>. Feed verified AAC bytes into
// the same Web Audio bus as the web edition, including ducking and mute.
import { getMusicDestination, getMusicGain } from '../audio.js';
import { loadAssetBytes } from './asset-url.js';

const compressed = new Map<string, ArrayBuffer>();
const pending = new Set<string>();
let downloading = '';
let decoding = false;
let theme = '';
let selected = '';
let playing = '';
let live: AudioBufferSourceNode | undefined;

// Decode only the selected track. A whole tour of decoded stereo would
// take hundreds of MB. Keep the last loop running until the swap is ready.
async function switchTrack(): Promise<void> {
  if (decoding || !selected || selected === playing) return;
  const url = selected;
  const bytes = compressed.get(url);
  if (!bytes) return;
  decoding = true;
  try {
    const dest = getMusicDestination() as GainNode;
    const ctx = dest.context;
    // decodeAudioData takes ownership of its input.
    const buffer = await ctx.decodeAudioData(bytes.slice(0));
    if (selected !== url) return;
    const next = ctx.createBufferSource();
    next.buffer = buffer;
    next.loop = true;
    next.connect(dest);
    if (dest.gain.value < .01) dest.gain.value = getMusicGain();
    next.start();
    live?.stop();
    live?.disconnect();
    live = next;
    playing = url;
  } catch (error) {
    console.warn('[napplet] music decode unavailable:', error);
  } finally {
    decoding = false;
    if (selected !== url) void switchTrack();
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
        try {
          compressed.set(url, await loadAssetBytes(url));
          if (url === selected) void switchTrack();
          break;
        } catch (error) {
          if (url !== selected) break; // a later selection can try again
          if (attempt === 2) console.warn('[napplet] music unavailable:', error);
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
  if (compressed.has(url)) void switchTrack();
  else preloadMusic(url);
}

export function currentMusicUrl(): string | null {
  return selected || null;
}
