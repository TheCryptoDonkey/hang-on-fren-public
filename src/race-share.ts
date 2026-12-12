// Called only from explicit share buttons. Use the already-loaded title art,
// never a screenshot of the live game, its menus, a callsign or a sign-in.
import { challengeUrl, riderName, type Ghost, type Race } from './competition.js';
import { MODES } from './difficulty.js';
import type { Identity } from './nostr.js';
import type { RunSummary } from './scoring.js';
import { TOUR_TITLES } from './stages.js';

function cancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export async function shareChallenge(ghost: Ghost, identity: Identity): Promise<string> {
  let url: string;
  try { url = challengeUrl(ghost, identity); }
  catch { return 'Challenge unavailable here'; }
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Race a Fren', text: 'Can you beat my ghost in Hang On, Fren?', url });
      return 'Challenge shared';
    } catch (error) {
      if (cancelled(error)) return 'Share cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'Challenge link copied';
  } catch {
    // Some embedded games cannot use the clipboard even on a secure origin.
    try {
      if (window.prompt('Copy your Race a Fren link', url) !== null) return 'Challenge link ready';
    } catch { /* no dialogs in this host */ }
    return 'Link sharing unavailable here';
  }
}

const INK = '#071523';
const WHITE = '#fff9ed';
const GOLD = '#ffd34e';
const MINT = '#88f4cf';

export function drawRaceCard(race: Race, summary: RunSummary, rival: string, identity: Identity, art?: HTMLCanvasElement): HTMLCanvasElement {
  const card = document.createElement('canvas');
  card.width = 1200;
  card.height = 800;
  const ctx = card.getContext('2d')!;
  const { width: w, height: h } = card;

  function text(value: string, x: number, baseline: number, size: number, colour: string, width: number, italic = false) {
    ctx.font = (italic ? 'italic ' : '') + "900 " + size + "px 'Trebuchet MS', 'Segoe UI', sans-serif";
    ctx.fillStyle = colour;
    ctx.fillText(value, x, baseline, width);
  }
  function stripe(x: number, width: number, colour: string) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + width, 0);
    ctx.lineTo(x + width - 172, h);
    ctx.lineTo(x - 172, h);
    ctx.closePath();
    ctx.fillStyle = colour;
    ctx.fill();
  }
  function stat(label: string, value: string, x: number, baseline: number) {
    text(label, x, baseline, 20, MINT, 230);
    text(value, x, baseline + 52, 43, WHITE, 232);
  }

  // The original key art puts the rider on the left third. In an offline
  // start without art, draw a sunset and a road in the same available space.
  if (art?.width && art.height) ctx.drawImage(art, 0, 0, w, h);
  else {
    const sky = ctx.createLinearGradient(0, 0, 0, 520);
    sky.addColorStop(0, '#105584');
    sky.addColorStop(0.6, '#ed7181');
    sky.addColorStop(1, '#ffb369');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.arc(325, 430, 156, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#125075';
    ctx.fillRect(0, 462, w, h - 462);
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.moveTo(313, 462);
    ctx.lineTo(338, 462);
    ctx.lineTo(760, h);
    ctx.lineTo(-100, h);
    ctx.fill();
    ctx.strokeStyle = WHITE;
    ctx.lineWidth = 8;
    ctx.setLineDash([45, 44]);
    ctx.beginPath();
    ctx.moveTo(325, 495);
    ctx.lineTo(325, h);
    ctx.stroke();
  }
  const scrim = ctx.createLinearGradient(0, 0, 0, h);
  scrim.addColorStop(0, 'rgba(3,18,34,.92)');
  scrim.addColorStop(0.3, 'rgba(3,18,34,0)');
  scrim.addColorStop(0.7, 'rgba(3,18,34,0)');
  scrim.addColorStop(1, 'rgba(3,18,34,.96)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, w, h);
  stripe(751, 700, INK);
  stripe(737, 14, GOLD);
  stripe(718, 8, MINT);
  text('HANG ON, FREN', 42, 98, 72, GOLD, 613, true);
  const context = race.day ? 'DAILY FREN  /  ' + race.day + ' UTC' : TOUR_TITLES[race.tour];
  text(context, 46, 150, 28, WHITE, 598);
  const outcome = summary.endedBy === 'finish' ? 'FINISHED' : summary.endedBy === 'crashes' ? 'WIPED OUT' : 'TIME UP';
  text(MODES[race.mode].label + '  /  ' + outcome, 46, 747, 34, WHITE, 467, true);

  text('600 000 000 000   /   600.WTF', 46, 784, 20, MINT, 456);
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = i % 2 ? GOLD : INK;
    ctx.fillRect(1008 + (i % 9) * 16, 48 + Math.floor(i / 9) * 16, 16, 16);
  }
  text('RIDER', 780, 76, 22, MINT, 180);
  text(riderName(identity.name), 775, 139, 52, WHITE, 375);
  text('SCORE', 752, 229, 22, MINT, 230);
  text(summary.score.toLocaleString('en-GB'), 719, 342, 118, GOLD, 427, true);
  ctx.fillStyle = '#285067';
  ctx.fillRect(712, 388, 440, 2);
  stat('TOP SPEED', summary.topSpeedKph + ' km/h', 700, 449);
  stat('BEST DRIFT', summary.bestDriftS.toFixed(1) + ' s', 947, 449);
  stat('DISTANCE', (summary.distanceM / 1000).toFixed(2) + ' km', 672, 577);
  const minutes = Math.floor(summary.durationS / 60);
  const seconds = String(summary.durationS % 60).padStart(2, '0');
  stat('RIDE TIME', minutes + ':' + seconds, 947, 577);
  ctx.fillStyle = '#285067';
  ctx.fillRect(650, 671, 502, 2);
  text(rival.trim() || 'SOLO RIDE', 635, 747, 38, GOLD, 514, true);
  return card;
}

export async function shareRaceCard(race: Race, summary: RunSummary, rival: string, identity: Identity, art?: HTMLCanvasElement): Promise<string> {
  try {
    const card = drawRaceCard(race, summary, rival, identity, art);
    const blob = await new Promise<Blob | null>(resolve => card.toBlob(resolve, 'image/png'));
    if (!blob) return 'Could not make race card';
    const name = 'hang-on-fren-' + (race.day ?? race.tour) + '.png';
    if (navigator.share && navigator.canShare && typeof File !== 'undefined') {
      try {
        const files = [new File([blob], name, { type: 'image/png' })];
        if (navigator.canShare({ files })) {
          await navigator.share({ files, title: 'Hang On, Fren' });
          return 'Race card shared';
        }
      } catch (error) {
        if (cancelled(error)) return 'Share cancelled';
      }
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    try { link.click(); }
    finally { setTimeout(() => URL.revokeObjectURL(link.href), 30_000); }
    return 'Race card download requested';
  } catch { return 'Race card unavailable here'; }
}
