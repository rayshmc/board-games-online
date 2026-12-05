// #region Firebase <-> plain-array normalizers
// Firebase drops `null` array/holes and turns arrays into objects with string
// keys. These helpers rebuild the sparse values the database echoes back into
// the proper arrays the rest of the game code expects.
import { getInitialBoard } from './rules.js';

// Rebuild a 10x9 board written with set() back into a proper 2D array.
export function normalizeBoard(rawBoard) {
  const empty = getInitialBoard();
  if (!rawBoard) return empty;

  const result = [];
  for (let r = 0; r < 10; r++) {
    const row = [];
    const srcRow = rawBoard[r] !== undefined ? rawBoard[r] : (rawBoard[String(r)] || {});
    for (let c = 0; c < 9; c++) {
      let v = srcRow[c] !== undefined ? srcRow[c] : srcRow[String(c)];
      row.push(v == null ? null : v);
    }
    result.push(row);
  }
  return result;
}

// Rebuild an ordered array of snapshots (each with a normalized board).
export function normalizeHistory(rawHistory) {
  if (!rawHistory) return [];
  const list = [];
  // Object-with-numeric-keys form.
  if (!Array.isArray(rawHistory) && typeof rawHistory === 'object') {
    Object.keys(rawHistory)
      .map(k => ({ k, idx: Number(k) }))
      .filter(e => !Number.isNaN(e.idx))
      .sort((a, b) => a.idx - b.idx)
      .forEach(e => list.push(rawHistory[e.k]));
  } else if (Array.isArray(rawHistory)) {
    rawHistory.forEach(v => { if (v) list.push(v); });
  }
  return list
    .filter(s => s && s.board)
    .map(s => ({
      board: normalizeBoard(s.board),
      turn: s.turn,
      lastMove: s.lastMove || null,
      moveCount: s.moveCount || 0
    }));
}

// Rebuild the notation list into an ordered array of strings.
export function normalizeMoves(rawMoves) {
  if (!rawMoves) return [];
  if (Array.isArray(rawMoves)) return rawMoves.filter(v => typeof v === 'string');
  if (typeof rawMoves === 'object') {
    return Object.keys(rawMoves)
      .map(k => ({ k, idx: Number(k) }))
      .filter(e => !Number.isNaN(e.idx))
      .sort((a, b) => a.idx - b.idx)
      .map(e => rawMoves[e.k])
      .filter(v => typeof v === 'string');
  }
  return [];
}
// #endregion
