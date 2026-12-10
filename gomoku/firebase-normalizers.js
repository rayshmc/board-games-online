// #region Firebase object/array <-> plain array helpers (Gomoku)
// Mirrors chinese-chess/firebase-normalizers.js; Gomoku boards are 2D arrays
// (row-major) with null for empty cells. Firebase drops nulls and turns
// arrays into string-keyed objects. These helpers rebuild proper arrays.

// Firebase Realtime Database cannot store `null`. When a sparse array like
// [null, 'b', null] is written, it becomes {"1": "b"}. On read we must
// reconstruct the full dense array with nulls in the correct indices.
export function normalizeBoard(firebaseBoard, size = 15) {
  // If no board data, return a fresh empty board instead of null
  if (!firebaseBoard) {
    const board = [];
    for (let r = 0; r < size; r++) {
      board.push(new Array(size).fill(null));
    }
    return board;
  }
  // firebaseBoard may already be a dense array (if written by us with nulls
  // replaced by a placeholder), or a sparse object like {"0": {"1": "b"}}.
  const board = [];
  for (let r = 0; r < size; r++) {
    const rowData = firebaseBoard[r] || firebaseBoard[String(r)];
    const row = [];
    if (Array.isArray(rowData)) {
      for (let c = 0; c < size; c++) {
        row.push(rowData[c] ?? null);
      }
    } else if (rowData && typeof rowData === 'object') {
      for (let c = 0; c < size; c++) {
        row.push(rowData[c] ?? rowData[String(c)] ?? null);
      }
    } else {
      // No data for this row — all empty.
      row.push(...new Array(size).fill(null));
    }
    board.push(row);
  }
  return board;
}

// History is an array of snapshots, each with { board, turn, lastMove, moveCount }.
// The board inside each snapshot also needs normalization.
export function normalizeHistory(firebaseHistory, size = 15) {
  if (!firebaseHistory) return [];
  if (!Array.isArray(firebaseHistory)) {
    // Firebase may return an object with numeric keys.
    const arr = [];
    for (const key of Object.keys(firebaseHistory).sort((a, b) => Number(a) - Number(b))) {
      arr.push(firebaseHistory[key]);
    }
    // A snapshot's board can be missing entirely when every cell was null:
    // Firebase drops null values (so an empty board round-trips as absent).
    // normalizeBoard() turns that back into a full empty board instead of
    // leaving `board` as undefined, which set() would reject.
    return arr.map(s => s ? { ...s, board: normalizeBoard(s.board, size) } : s);
  }
  return firebaseHistory.map(s => s ? { ...s, board: normalizeBoard(s.board, size) } : s);
}

// Move record (notation strings) — Firebase may return an object.
export function normalizeMoves(firebaseMoves) {
  if (!firebaseMoves) return [];
  if (Array.isArray(firebaseMoves)) return firebaseMoves;
  return Object.keys(firebaseMoves).sort((a, b) => Number(a) - Number(b)).map(k => firebaseMoves[k]);
}
// #endregion