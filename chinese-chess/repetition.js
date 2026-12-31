// #region Xiangqi position hashing & threefold repetition
// Official Xiangqi position identity (WXF): same pieces of the same colour on
// the same squares, and the same side to move. Xiangqi has no castling or
// en passant, so piece placement + side to move already determines every
// legal move and whether the side to move is in check; checking status is
// therefore implied by the hash rather than a separate component.

export const RED = 'r';
export const BLACK = 'b';

const PIECE_TYPES = ['k', 'r', 'c', 'n', 'a', 'b', 'p'];
const COLORS = [RED, BLACK];
const ROWS = 10;
const COLS = 9;

let ZOBRIST_TABLE = null;
let ZOBRIST_SIDE_TO_MOVE = null;

// CODE GUARD (ISSUES.md: Chinese Chess repetition Zobrist table):
// crypto.getRandomValues() makes every session's Zobrist table different,
// breaking cross-session threefold-repetition detection and the AI
// transposition table. Use a FIXED-SEED splitmix64 PRNG so hashes are
// identical across page loads. Do NOT revert to crypto.getRandomValues.
// The assertZobristDeterministic() guard below throws if the live table
// ever diverges from the seed-driven reference (i.e. if someone reverts
// to non-deterministic generation).
const ZOBRIST_SEED = 0x9E3779B97F4A7C15n;
let _zSeed = ZOBRIST_SEED;
function _zNext() {
  // splitmix64 — deterministic 64-bit PRNG from a fixed seed
  _zSeed = (_zSeed + 0x9E3779B97F4A7C15n) & 0xFFFFFFFFFFFFFFFn;
  let z = _zSeed;
  z = (z ^ (z >> 30n)) & 0xFFFFFFFFFFFFFFFn;
  z = (z * 0xBF58476D1CE4E5B9n) & 0xFFFFFFFFFFFFFFFn;
  z = (z ^ (z >> 27n)) & 0xFFFFFFFFFFFFFFFn;
  z = (z * 0x94D049BB133111EBn) & 0xFFFFFFFFFFFFFFFn;
  z = (z ^ (z >> 31n)) & 0xFFFFFFFFFFFFFFFn;
  return z;
}

function initZobristTable() {
  if (ZOBRIST_TABLE !== null) return;
  _zSeed = ZOBRIST_SEED; // reset so the table is reproducible across sessions

  ZOBRIST_TABLE = {};
  for (const color of COLORS) {
    ZOBRIST_TABLE[color] = {};
    for (const piece of PIECE_TYPES) {
      ZOBRIST_TABLE[color][piece] = [];
      for (let r = 0; r < ROWS; r++) {
        ZOBRIST_TABLE[color][piece][r] = [];
        for (let c = 0; c < COLS; c++) {
          ZOBRIST_TABLE[color][piece][r][c] = _zNext();
        }
      }
    }
  }

  _zSeed = ZOBRIST_SEED;
  ZOBRIST_SIDE_TO_MOVE = _zNext();
}

// Prove Zobrist hashes are deterministic across sessions: regenerate the
// table from the fixed seed and assert it matches the live table. If a
// future edit reverts to crypto.getRandomValues, the live table diverges
// from the seed-driven reference and this throws.
export function assertZobristDeterministic() {
  const saved = _zSeed;
  _zSeed = ZOBRIST_SEED;
  let ok = true;
  for (const color of COLORS) {
    for (const piece of PIECE_TYPES) {
      for (let r = 0; r < ROWS && ok; r++) {
        for (let c = 0; c < COLS && ok; c++) {
          if (ZOBRIST_TABLE[color][piece][r][c] !== _zNext()) ok = false;
        }
      }
    }
  }
  if (ok) {
    _zSeed = ZOBRIST_SEED; // side-to-move was generated from a fresh seed in init
    if (ZOBRIST_SIDE_TO_MOVE !== _zNext()) ok = false;
  }
  _zSeed = saved;
  if (!ok) {
    throw new Error(
      'Zobrist table is not deterministic from the fixed seed — do not use crypto.getRandomValues for Zobrist hashes'
    );
  }
}

// Build the table eagerly from the fixed seed, then verify determinism.
initZobristTable();
assertZobristDeterministic();

export function hashBoard(board, color) {
  if (ZOBRIST_TABLE === null) {
    initZobristTable();
  }

  let hash = 0n;

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const piece = board[r][c];
      if (piece) {
        const pieceColor = piece[0];
        const pieceType = piece[2];

        if (ZOBRIST_TABLE[pieceColor] && ZOBRIST_TABLE[pieceColor][pieceType]) {
          hash ^= ZOBRIST_TABLE[pieceColor][pieceType][r][c];
        }
      }
    }
  }

  if (color === RED) {
    hash ^= ZOBRIST_SIDE_TO_MOVE;
  }

  return hash;
}

export function countPositionOccurrences(history, positionHash) {
  if (!Array.isArray(history)) return 0;
  let count = 0;
  for (const h of history) {
    if (h === positionHash) count++;
  }
  return count;
}

export function isThreefoldRepetitionHistory(history, positionHash) {
  return countPositionOccurrences(history, positionHash) >= 3;
}

export function isThreefoldRepetition(board, turn, history) {
  return isThreefoldRepetitionHistory(history, hashBoard(board, turn));
}

// Return a copy of `history` whose last entry is the current position. This
// avoids double-counting the root position when a caller already records the
// current position in its history (as GameController does).
export function ensureCurrentPosition(history, board, turn) {
  const list = Array.isArray(history) ? history.slice() : [];
  const currentHash = hashBoard(board, turn);
  if (list.length === 0 || list[list.length - 1] !== currentHash) {
    list.push(currentHash);
  }
  return list;
}
// #endregion
