// #region Firebase object/array <-> plain array helpers (generic)
// Firebase drops `null` array/holes and turns arrays into objects with string
// keys. These helpers rebuild the sparse values the database echoes back into
// the proper arrays the rest of the game code expects.

// Rebuild a board written with set() back into a proper 2D array.
// boardSize defaults to 15 (Gomoku), Chinese Chess uses 10x9 which requires custom logic.
export function normalizeBoard(firebaseBoard, boardSize = 15, initialBoardFactory = null) {
  if (!firebaseBoard) {
    if (initialBoardFactory) return initialBoardFactory();
    const board = [];
    for (let r = 0; r < boardSize; r++) {
      board.push(new Array(boardSize).fill(null));
    }
    return board;
  }

  const board = [];
  for (let r = 0; r < boardSize; r++) {
    const rowData = firebaseBoard[r] || firebaseBoard[String(r)];
    const row = [];
    if (Array.isArray(rowData)) {
      for (let c = 0; c < boardSize; c++) {
        row.push(rowData[c] ?? null);
      }
    } else if (rowData && typeof rowData === 'object') {
      for (let c = 0; c < boardSize; c++) {
        row.push(rowData[c] ?? rowData[String(c)] ?? null);
      }
    } else {
      row.push(...new Array(boardSize).fill(null));
    }
    board.push(row);
  }
  return board;
}

// Chinese Chess specific: 10x9 board with custom initial board
export function normalizeBoardChineseChess(firebaseBoard, getInitialBoard) {
  const empty = getInitialBoard();
  if (!firebaseBoard) return empty;

  const result = [];
  for (let r = 0; r < 10; r++) {
    const row = [];
    const srcRow = firebaseBoard[r] !== undefined ? firebaseBoard[r] : (firebaseBoard[String(r)] || {});
    for (let c = 0; c < 9; c++) {
      let v = srcRow[c] !== undefined ? srcRow[c] : srcRow[String(c)];
      row.push(v == null ? null : v);
    }
    result.push(row);
  }
  return result;
}

// Rebuild an ordered array of snapshots (each with a normalized board).
// boardSize defaults to 15 (Gomoku), Chinese Chess uses custom logic.
export function normalizeHistory(firebaseHistory, boardSize = 15, normalizeBoardFn = normalizeBoard) {
  if (!firebaseHistory) return [];
  const list = [];
  if (!Array.isArray(firebaseHistory) && typeof firebaseHistory === 'object') {
    Object.keys(firebaseHistory)
      .map(k => ({ k, idx: Number(k) }))
      .filter(e => !Number.isNaN(e.idx))
      .sort((a, b) => a.idx - b.idx)
      .forEach(e => list.push(firebaseHistory[e.k]));
  } else if (Array.isArray(firebaseHistory)) {
    firebaseHistory.forEach(v => { if (v) list.push(v); });
  }
  return list
    .filter(s => s && s.board)
    .map(s => ({
      board: normalizeBoardFn(s.board),
      turn: s.turn,
      lastMove: s.lastMove || null,
      moveCount: s.moveCount || 0
    }));
}

// Rebuild the notation list into an ordered array of strings.
export function normalizeMoves(firebaseMoves) {
  if (!firebaseMoves) return [];
  if (Array.isArray(firebaseMoves)) return firebaseMoves.filter(v => typeof v === 'string');
  if (typeof firebaseMoves === 'object') {
    return Object.keys(firebaseMoves)
      .map(k => ({ k, idx: Number(k) }))
      .filter(e => !Number.isNaN(e.idx))
      .sort((a, b) => a.idx - b.idx)
      .map(e => firebaseMoves[e.k])
      .filter(v => typeof v === 'string');
  }
  return [];
}

// Rebuild a card array from a Firebase sparse object.
// Firebase converts arrays to objects with string keys; this restores them
// to proper arrays so card objects keep their structure.
// CODE GUARD: do not omit — Dou Dizhu online state restoration depends on
// hands/bottomCards being real arrays of card objects (ISSUES.md: Firebase
// Normalizers Dou Dizhu card arrays bug).
export function normalizeCardArray(firebaseArray) {
  if (!firebaseArray) return [];
  if (Array.isArray(firebaseArray)) return firebaseArray.filter(Boolean);
  if (typeof firebaseArray === 'object') {
    return Object.keys(firebaseArray)
      .map(k => ({ k, idx: Number(k) }))
      .filter(e => !Number.isNaN(e.idx))
      .sort((a, b) => a.idx - b.idx)
      .map(e => firebaseArray[e.k]).filter(Boolean);
  }
  return [];
}

// Normalize Dou Dizhu-specific card arrays: hands (array of hands) and
// bottomCards (single card array). Returns a new state object with normalized
// card arrays so card objects keep their structure after a Firebase round-trip.
export function normalizeDouDizhuState(state) {
  if (!state) return state;
  const result = { ...state };
  if (state.hands) {
    // RTDB omits empty hands. A missing seat must never shift another player's cards.
    result.hands = [0, 1, 2].map(seat => normalizeCardArray(state.hands[seat]));
  }
  if (state.bottomCards) {
    result.bottomCards = normalizeCardArray(state.bottomCards);
  }
  return result;
}
// #endregion
