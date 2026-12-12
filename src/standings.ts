import type { TourId } from './stages.js';

export type BoardId = TourId | 'daily' | 'weekly';
export interface BoardEntry {
  pubkey: string;
  name: string;
  score: number;
  distanceM: number;
  at: number;
  tour: Exclude<BoardId, 'weekly'>;
  day?: string;
}

export function mondayUtc(day: string): string {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

// A relay may send several revisions of the same player's daily result, and
// several relays usually send the same event. Only one best per day counts.
export function standings(entries: BoardEntry[], board: BoardId, today: string, limit = 5): BoardEntry[] {
  const monday = mondayUtc(today);
  const best = new Map<string, BoardEntry>();
  for (const entry of entries) {
    if (board === 'weekly') {
      if (entry.tour !== 'daily' || !entry.day || entry.day < monday || entry.day > today) continue;
    } else if (entry.tour !== board || (entry.tour === 'daily' && entry.day !== today)) continue;
    const key = board === 'weekly' ? entry.pubkey + entry.day : entry.pubkey;
    if (entry.score > (best.get(key)?.score ?? 0)) best.set(key, entry);
  }
  const totals = new Map<string, BoardEntry>();
  for (const row of best.values()) {
    const prior = totals.get(row.pubkey);
    if (!prior) totals.set(row.pubkey, { ...row });
    else {
      prior.score += row.score;
      prior.distanceM += row.distanceM;
      if (row.at > prior.at) { prior.at = row.at; prior.name = row.name; }
    }
  }
  return [...totals.values()].sort((a,b) => b.score - a.score || a.at - b.at || a.pubkey.localeCompare(b.pubkey)).slice(0, limit);
}
