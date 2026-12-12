// Accessible menu controls sit above the artwork. The road never triggers
// layout changes here. The title and finish screens refresh on state changes.
import { MODES } from './difficulty.js';
import { REGIONAL_GOALS } from './regional-goals.js';
import type { DuelResult } from './rival.js';
import { Garage, PAINTS } from './garage.js';
import { drawRider } from './rider.js';
import type { SpriteStore } from './sprites.js';
import { fetchGlobalBoard, type Identity } from './nostr.js';
import { loadBoard } from './highscore.js';
import { TOUR_TITLES } from './stages.js';
import { bestMetrics, dailyRace, weeklyStandings, type Challenge, type Race } from './competition.js';
import { PAD } from './gamepad.js';
import type { RunSummary } from './scoring.js';

export const TOURS = ['grand','world','stone','daily'] as const;
export type Selection = typeof TOURS[number];
const LABELS = {...TOUR_TITLES, daily: 'Daily Fren'};
const LENGTHS = { grand:'42 km  ·  10 regions', world:'16.8 km  ·  4 cities', stone:'21 km  ·  5 eras', daily:'4.2 km  ·  Classic' };
const DETAILS = {
  grand: 'Race five rivals from Amalfi to the Golden Coast',
  world: 'Manchester • Prague • Mallorca • Taj Mahal',
  stone: 'Drift past mammoths and outrun the eruption',
  daily: 'One course for everyone. New every midnight UTC.',
};
const number = (n: number) => n.toLocaleString('en-GB');
export const el = (id: string) => document.getElementById(id)!;
const btn = (id: string) => el(id) as HTMLButtonElement;
export function label(id: string, text: string): void {
  const element = el(id);
  if (element.textContent !== text) element.textContent = text;
}
function pressed(button: HTMLElement, active: boolean): void {
  button.setAttribute('aria-pressed', String(active));
}

interface Menu {
  tour: Selection;
  mode: number;
  identity: Identity;
  pad: boolean;
  challenge: Challenge | null;
  napplet: boolean;
  touch: boolean;
}

export function showMenu({tour, mode, identity, pad, challenge, napplet, touch}: Menu): void {
  const daily = tour === 'daily';
  const current = challenge?.race.mode ?? (daily ? 1 : mode);
  const metrics = bestMetrics(daily ? dailyRace() : {tour, mode:current, seed:0});
  label('race-index', challenge ? 'CHALLENGE' : '0' + (TOURS.indexOf(tour) + 1) + ' / 04');
  label('race-name', LABELS[tour]);
  label('race-length', LENGTHS[tour] + (daily ? '  ·  ' + (challenge?.race.day ?? dailyRace().day) : ''));
  const friend = challenge?.pubkey ? ' · ' + challenge.pubkey.slice(0, 8) + '…' : '';
  label('race-desc', challenge ? challenge.name + friend + ' · ' + number(challenge.score) + ' · Unverified ghost' : DETAILS[tour]);
  document.querySelectorAll<HTMLElement>('[data-race]').forEach(b => pressed(b, b.dataset.race === tour));
  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(b => {
    pressed(b, Number(b.dataset.mode) === current);
    b.disabled = daily || !!challenge;
  });
  label('mode-detail', challenge ? 'Choose another tour to leave the challenge'
    : (metrics ? 'Personal best  ' + number(metrics.score) + '  •  ' : '') +
      (daily ? 'Same traffic and pickups for all riders' : MODES[current].tagline));
  label('ride', (challenge ? 'Race ghost' : 'Ride now') + (touch ? '' : pad ? '   ·   A' : '   ·   Enter'));
  label('identity', (identity.mode === 'guest' ? 'Guest' : 'Nostr') + '  /  ' + identity.name +
    (napplet ? '' : identity.mode === 'guest' ? '   ·   Sign in' : '   ·   Sign out'));
  btn('identity').disabled = napplet;
  label('menu-tip', pad ? '↑ ↓ Tour   ·   ← → Difficulty   ·   X Garage   ·   Y Standings' :
    touch ? 'Petrol adds time   ·   Roses give turbo' : '↑ ↓ Tour   ·   ← → Difficulty   ·   G Garage   ·   L Standings');
}

export type PitScreen = 'garage' | 'boards' | 'guide' | 'medals';
type Page = 'local' | 'online' | 'week' | 'weekly' | 'legacy';
export class Paddock {
  screen: PitScreen | null = null;
  private page: Page = 'local';
  private paint = 0;
  private request = 0;
  private tour: Selection = 'grand';
  constructor(private garage: Garage, private sprites: () => SpriteStore | null, private napplet: boolean,
    private controls: () => 'pad' | 'touch' | 'keys') {
    el('medals').onclick = () => this.open('medals',this.tour);
    el('close-pit').onclick = () => this.close();
    el('paddock').onclick = e => { if (e.target === el('paddock')) this.close(); };
    PAINTS.forEach((paint,i) => {
      const b = document.createElement('button');
      b.setAttribute('aria-label',paint.name);
      b.style.setProperty('--paint',paint.colour);
      b.onclick = () => this.preview(i);
      el('paints').append(b);
    });
    btn('equip').onclick = () => {
      if (this.garage.equip(this.paint)) this.preview(this.paint);
    };
    btn('ghost-toggle').onclick = () => { this.garage.toggleGhost(); this.preview(this.paint); };
    for (const page of this.pages) {
      const b = btn(page + '-board');
      b.hidden = false;
      b.onclick = () => this.boards(page);
    }
  }

  private get pages(): Page[] {
    return this.napplet ? ['local','week','legacy'] : ['local','online','week','weekly','legacy'];
  }
  open(screen: PitScreen, tour: Selection): void {
    this.screen = screen;
    this.tour = tour;
    el('lobby').inert = true;
    el('paddock').hidden = false;
    el('pit-garage').hidden = screen !== 'garage';
    el('pit-medals').hidden = screen !== 'medals';
    el('pit-boards').hidden = screen !== 'boards';
    el('pit-guide').hidden = screen !== 'guide';
    label('pit-heading', {garage:'600 BILLION GARAGE', guide:'RIDING SCHOOL', boards:'STANDINGS', medals:'REGIONAL MEDALS'}[screen]);
    const input = this.controls();
    el('pit-hint').hidden = input === 'touch';
    label('pit-hint', screen === 'garage' ? input === 'pad'
      ? '← → Paint  ·  A Equip  ·  X Medals  ·  Y Ghost  ·  B Back'
      : '← → Paint  ·  Enter Equip  ·  M Medals  ·  Y Ghost  ·  Esc Back'
      : input === 'pad' ? 'B to return' : 'Esc to return');
    if (screen === 'medals') {
      el('medal-list').replaceChildren(...REGIONAL_GOALS.map(({region,goal}, i) => {
        const row = document.createElement('div');
        const earned = this.garage.medals.has(i);
        const name = document.createElement('strong');
        name.textContent = (earned ? '★  ' : '☆  ') + region;
        row.append(name, goal);
        row.classList.toggle('earned', earned);
        return row;
      }));
    }
    label('medals', 'Medals  ·  ' + this.garage.medals.size + ' / ' + REGIONAL_GOALS.length);
    if (screen === 'garage') this.preview(this.garage.selected);
    if (screen === 'boards') this.boards('local');
    btn('close-pit').focus({preventScroll:true});
  }
  close(): void {
    if (this.screen === 'medals') return this.open('garage',this.tour);
    (document.activeElement as HTMLElement | null)?.blur();
    this.screen = null;
    el('lobby').inert = false;
    el('paddock').hidden = true;
    this.request++;
  }

  navigate(edge: number): void {
    const step = edge & (PAD.left | PAD.up | PAD.prev) ? -1 : edge & (PAD.right | PAD.down | PAD.next) ? 1 : 0;
    if (edge & (PAD.back | PAD.start)) return this.close();
    if (this.screen === 'garage') {
      if (edge & PAD.garage) return this.open('medals',this.tour);
      if (edge & PAD.select) btn('change-rider').click();
      if (step) this.preview((this.paint + PAINTS.length + step) % PAINTS.length);
      if (edge & PAD.accept) btn('equip').click();
      if (edge & PAD.boards) btn('ghost-toggle').click();
    } else if (this.screen === 'boards' && step) {
      const pages = this.pages;
      this.boards(pages[(pages.indexOf(this.page) + pages.length + step) % pages.length]);
    } else if (edge & PAD.accept) this.close();
  }

  private preview(i: number): void {
    this.paint = i;
    const paint = PAINTS[i];
    label('paint-name', paint.name);
    label('paint-goal', paint.goal);
    const owned = this.garage.has(i);
    const equipped = owned && this.garage.selected === i;
    label('equip', !owned ? 'Locked' : equipped ? 'Equipped' : 'Equip paint');
    btn('equip').disabled = !owned || equipped;
    label('ghost-toggle', 'Personal ghost  ·  ' + (this.garage.ghost ? 'ON' : 'OFF'));
    pressed(btn('ghost-toggle'),this.garage.ghost);
    Array.from(el('paints').children).forEach((b, n) => {
      pressed(b as HTMLElement, n === i);
      b.classList.toggle('locked', !this.garage.has(n));
    });
    const store = this.sprites();
    if (!store) return;
    const ctx = (el('paint-preview') as HTMLCanvasElement).getContext('2d')!;
    ctx.clearRect(0,0,300,310);
    drawRider(ctx,store,{x:150,y:288,size:270,lean:.15,yaw:0,bob:0,wipeout:0,spin:0,speed:0,time:0,
      livery: i ? paint.colour : undefined });
  }
  private boards(page: Page): void {
    const request = ++this.request;
    this.page = page;
    this.pages.forEach(p => pressed(btn(p + '-board'), page === p));
    const list = el('board-list');
    list.replaceChildren();
    const add = (name: string, score: string) => {
      const row = document.createElement('div');
      const pts = document.createElement('strong');
      pts.textContent = score;
      row.append(name,pts);
      list.append(row);
    };
    const show = (entries:{name:string;score:number}[]) => {
      if (!entries.length) list.textContent = 'No scores yet';
      entries.forEach((r,i) => add((i+1) + '.  ' + r.name, number(r.score)));
    };
    const week = page === 'week' || page === 'weekly';
    label('board-title', week ? 'Weekly cup' : page === 'legacy' ? 'Classic archive' : LABELS[this.tour]);
    label('board-caption', '');
    if (page === 'week') {
      let total = 0;
      weeklyStandings().forEach(r => {
        total += r.score ?? 0;
        add(new Date(r.day).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}),
          r.score === null ? '—' : number(r.score));
      });
      label('board-caption','Your daily bests   •   ' + number(total) + ' points');
    } else if (page === 'local' || page === 'legacy') {
      show(loadBoard(page === 'legacy' ? 'legacy' : this.tour, dailyRace().day));
      label('board-caption',page === 'legacy' ? 'Original mixed board on this device' : 'Top five rides on this device');
    } else {
      list.textContent = 'Checking Gamestr…';
      label('board-caption',week ? 'Sum of daily bests since Monday UTC' : 'Best score per rider  ·  Gamestr');
      void fetchGlobalBoard(5,false,week ? 'weekly' : this.tour)
        .then(rows => { if (this.request === request) { list.replaceChildren(); show(rows); } })
        .catch(() => { if (this.request === request) list.textContent = 'Gamestr unavailable'; });
    }
  }
}

export interface Result {
  summary: RunSummary;
  race: Race;
  grade: string;
  wins: number;
  duels: DuelResult[];
  medals: number;
  finalLeg: boolean;
  bonus: number;
  best: number;
  target: number;
  paint: string[];
  friend: Challenge | null;
  cheated: boolean;
  share: boolean;
  ghost: boolean;
  personal: boolean;
}

export function showResult(r: Result): void {
  const s = r.summary;
  const won = s.endedBy === 'finish';
  const champion = won && !r.cheated && !r.friend && r.wins >= 3;
  label('result-tour',(r.race.day ? 'DAILY FREN' : TOUR_TITLES[r.race.tour]) + '  /  ' + MODES[r.race.mode].label);
  label('result-rank', r.cheated ? 'PRACTICE' : 'RANK ' + r.grade);
  label('result-title',champion ? 'Champion!' : won ? 'Finish!' : s.endedBy === 'crashes' ? 'Wiped out' : 'Out of time');
  label('result-score',number(s.score));
  label('result-best',r.friend && !r.cheated ? 'vs ' + r.friend.name + '  ·  ' + (s.score === r.friend.score ? 'Draw'
    : (s.score > r.friend.score ? 'Won by ' : 'Lost by ') + number(Math.abs(s.score-r.friend.score)))
    : r.cheated ? 'Level skip used  ·  Unranked'
    : !r.best ? 'First personal best'
    : s.score > r.best ? 'New personal best   +' + number(s.score-r.best)
    : s.score === r.best ? 'Personal best matched!'
    : 'Personal best   ' + number(r.best) + '   ·   ' + number(r.best-s.score) + ' behind');
  const count = (n:number, word:string, plural = word + 's') => n + ' ' + (n === 1 ? word : plural);
  label('result-stats',[(s.distanceM/1000).toFixed(2) + ' km', s.topSpeedKph + ' km/h', count(s.overtakes,'pass','passes'),
    count(s.roses,'rose')].join('  ·  ') + '\n' + [count(s.drifts,'drift'), s.bestDriftS ? s.bestDriftS.toFixed(1) + 's best' : '',
      count(s.crashes,'wipeout')].filter(Boolean).join('  ·  '));
  const table = el('duels');
  table.hidden = !r.duels.length;
  table.replaceChildren(...r.duels.map(({duel,won,deltaS}) => {
    const row = document.createElement('div');
    row.style.borderColor = duel.colour;
    const gap = document.createElement('strong');
    gap.textContent = (won ? 'W ~' : 'L ') + deltaS.toFixed(1) + 's';
    gap.style.color = won ? '#85fada' : '#ff9999';
    row.append(duel.name, gap);
    return row;
  }));
  const goal = won ? '+' + number(r.bonus) + ' time bonus' :
    number(Math.max(1, Math.round(r.target - s.distanceM))) + ' m to ' + (r.finalLeg ? 'finish' : 'next gate');
  label('result-goal',[r.duels.length ? r.wins + '/' + r.duels.length + ' won' : '',
    r.medals ? count(r.medals,'medal') : '',goal].filter(Boolean).join('  ·  '));
  el('result-reward').hidden = !r.paint.length;
  label('result-reward','Paint unlocked   ·   ' + r.paint.join('  /  '));
  btn('share').hidden = !r.share;
  btn('challenge').hidden = !r.share || !r.ghost;
  label('share-disclosure', !r.share ? '' : r.personal && r.ghost ?
    'Challenge links include your Nostr name and public key.' : '');
}
