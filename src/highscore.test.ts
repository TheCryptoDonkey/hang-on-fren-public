import { describe, it, expect } from 'vitest';
import { insertScore, qualifies, rankOf, DEFAULT_BOARD, topScore } from './highscore.js';

describe('highscore', () => {
  it('inserts in descending order and trims to five', () => {
    const board = insertScore(DEFAULT_BOARD, { name: 'NEW', score: 9000, distanceM: 1, roses: 1 });
    expect(board.length).toBe(5);
    expect(board[0].score).toBeGreaterThanOrEqual(board[1].score);
    expect(board.some(e => e.name === 'NEW')).toBe(true);
    expect(board.some(e => e.name === 'AMF')).toBe(false); // lowest dropped
  });

  it('qualifies only for scores that beat the last place', () => {
    expect(qualifies(DEFAULT_BOARD, 1600)).toBe(true);
    expect(qualifies(DEFAULT_BOARD, 1400)).toBe(false);
    expect(qualifies([], 1)).toBe(true);
  });

  it('ranks a score 0-based against the board', () => {
    expect(rankOf(DEFAULT_BOARD, 999999)).toBe(0);
    expect(rankOf(DEFAULT_BOARD, 0)).toBe(5);
    expect(topScore(DEFAULT_BOARD)).toBe(12000);
  });
});

it('keeps the legacy board intact and rotates only the current daily board', async () => {
  const { vi } = await import('vitest');
  const { loadBoard, saveBoard } = await import('./highscore.js');
  const map = new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(k:string)=>map.get(k),setItem:(k:string,v:string)=>map.set(k,v)});
  try {
    saveBoard(DEFAULT_BOARD);
    saveBoard([DEFAULT_BOARD[0]],'grand');
    saveBoard([DEFAULT_BOARD[1]],'world');
    saveBoard([DEFAULT_BOARD[2]],'daily','2026-12-11');
    expect(loadBoard('daily','2026-12-12')).toEqual([]);
    expect(loadBoard('daily','2026-12-11')).toEqual([DEFAULT_BOARD[2]]);
    expect(loadBoard('grand')).toEqual([DEFAULT_BOARD[0]]);
    expect(loadBoard('world')).toEqual([DEFAULT_BOARD[1]]);
    expect(loadBoard('stone')).toEqual([]);
    expect(loadBoard('legacy')).toEqual(DEFAULT_BOARD);
  } finally { vi.unstubAllGlobals(); }
});
