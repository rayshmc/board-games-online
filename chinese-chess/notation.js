// #region CELL 1: 中式記譜法 (Traditional Chinese chess notation)
// Converts a move (board + from/to) into standard Chinese chess notation, e.g.
//   炮二平五, 馬8進7, 車一進三, 前馬退三.
//
// Board coordinates: row 0..9 (row 0 = Black's home rank), col 0..8
// (col 0 = the left edge as displayed with Black on top).
//   - Red files are numbered 一..九 from Red's right to left  => file = 9 - col
//   - Black files are numbered 1..9 from Black's right to left => file = col + 1
// Movement words are from the mover's own perspective (進 = forward).

const RED_DIGITS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const BLACK_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

// Piece display characters (match the board renderer).
const NAMES = {
  r_k: '帥', r_a: '仕', r_b: '相', r_n: '傌', r_r: '俥', r_c: '砲', r_p: '兵',
  b_k: '將', b_a: '士', b_b: '象', b_n: '馬', b_r: '車', b_c: '炮', b_p: '卒'
};

function digit(side, n) {
  const arr = side === 'r' ? RED_DIGITS : BLACK_DIGITS;
  return arr[n - 1] || String(n);
}

// File number (1..9) of a column, from the perspective of `side`.
function fileNum(col, side) {
  return side === 'r' ? (9 - col) : (col + 1);
}

// Build the disambiguation prefix (前 / 後 / 中) when two or more pieces of the
// SAME type and side share the same file. Returns '' when no prefix is needed
// (in which case the caller includes the starting file number in the name).
function disambiguation(board, piece, fromRow, fromCol, side) {
  // Find all same-type pieces of this side on the same column.
  const rowsSameFile = [];
  for (let r = 0; r < 10; r++) {
    if (board[r][fromCol] === piece) rowsSameFile.push(r);
  }
  if (rowsSameFile.length < 2) return '';

  rowsSameFile.sort((a, b) => a - b);
  // "Front" is the piece nearest the opponent: smallest row for Red, largest
  // row for Black.
  if (side === 'r') {
    const frontRow = rowsSameFile[0];
    const backRow = rowsSameFile[rowsSameFile.length - 1];
    if (fromRow === frontRow) return '前';
    if (fromRow === backRow) return '後';
    return '中';
  } else {
    const frontRow = rowsSameFile[rowsSameFile.length - 1];
    const backRow = rowsSameFile[0];
    if (fromRow === frontRow) return '前';
    if (fromRow === backRow) return '後';
    return '中';
  }
}

export function moveToNotation(board, from, to) {
  const piece = board[from.row][from.col];
  if (!piece) return '';
  const side = piece[0];       // 'r' or 'b'
  const name = NAMES[piece] || '';

  const dr = to.row - from.row;
  const dc = to.col - from.col;

  // Direction word.
  let dirWord;
  if (dr === 0) {
    dirWord = '平';
  } else {
    const forward = side === 'r' ? (dr < 0) : (dr > 0);
    dirWord = forward ? '進' : '退';
  }

  // Trailing number: standard Xiangqi (WXF) notation rules:
  // - Pure horizontal moves (dr === 0): start file + 平 + destination file
  // - Straight-line vertical movers (車/炮/兵/卒/帥/將): start file + 進/退 + steps
  // - Diagonal movers (馬/相·象/仕·士): start file + 進/退 + DESTINATION FILE
  //   (step count would be ambiguous — a horse's row delta is always 2, so
  //   two different destination files would render identically, e.g. both
  //   (0,7)->(2,6) and (0,7)->(2,8) as "馬8進2").
  const type = piece[2];
  const isDiagonalMover = type === 'n' || type === 'b' || type === 'a';
  const toFile = fileNum(to.col, side);
  const tail = (dr === 0 || isDiagonalMover)
    ? digit(side, toFile)
    : digit(side, Math.abs(dr));

  // Leading part: either "前馬" style (ambiguous file) or "炮二" style.
  const prefix = disambiguation(board, piece, from.row, from.col, side);
  const head = prefix
    ? (prefix + name)
    : (name + digit(side, fileNum(from.col, side)));

  return head + dirWord + tail;
}

// CODE GUARD: Verify notation rules are correct.
// - Horizontal moves use destination file as tail
// - Vertical/straight moves use step count as tail
// See ISSUES.md: "Chinese Chess Notation: moveToNotation doesn't handle all
// piece movement types".
// Guard board: Red rook at [0][0] (file 9 for Red), Black rook at [9][0] (file 1 for Black)
const _notationGuardBoard = [
  ['r_r', null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null, null],
  ['b_r', null, null, null, null, null, null, null, null]
];
// Red rook horizontal: file 9 → file 6, tail = destination file 6
const _hNotation = moveToNotation(_notationGuardBoard, { row: 0, col: 0 }, { row: 0, col: 3 });
if (_hNotation !== '俥九平六') {
  throw new Error(`Notation CODE GUARD failed: horizontal move = "${_hNotation}", expected "俥九平六"`);
}
// Black rook vertical: row 9 → row 7, tail = steps = 2, retreats (toward row 0)
const _vNotation = moveToNotation(_notationGuardBoard, { row: 9, col: 0 }, { row: 7, col: 0 });
if (_vNotation !== '車1退2') {
  throw new Error(`Notation CODE GUARD failed: vertical move = "${_vNotation}", expected "車1退2"`);
}
// Diagonal movers (馬/相/仕) use the DESTINATION FILE as the tail — step
// count is ambiguous (a horse's row delta is always 2). Two distinct horse
// moves from the same square must never render identically.
const _horseBoard = Array.from({ length: 10 }, () => new Array(9).fill(null));
_horseBoard[9][1] = 'r_n';
const _horseTo7 = moveToNotation(_horseBoard, { row: 9, col: 1 }, { row: 7, col: 2 });
const _horseTo9 = moveToNotation(_horseBoard, { row: 9, col: 1 }, { row: 7, col: 0 });
if (_horseTo7 !== '傌八進七') {
  throw new Error(`Notation CODE GUARD failed: horse move = "${_horseTo7}", expected "傌八進七" (destination file)`);
}
if (_horseTo7 === _horseTo9) {
  throw new Error(`Notation CODE GUARD failed: ambiguous horse notation "${_horseTo7}"`);
}
const _elephantBoard = Array.from({ length: 10 }, () => new Array(9).fill(null));
_elephantBoard[9][2] = 'r_b';
if (moveToNotation(_elephantBoard, { row: 9, col: 2 }, { row: 7, col: 4 }) !== '相七進五') {
  throw new Error('Notation CODE GUARD failed: elephant move must use destination file (相七進五)');
}
const _advisorBoard = Array.from({ length: 10 }, () => new Array(9).fill(null));
_advisorBoard[9][3] = 'r_a';
if (moveToNotation(_advisorBoard, { row: 9, col: 3 }, { row: 8, col: 4 }) !== '仕六進五') {
  throw new Error('Notation CODE GUARD failed: advisor move must use destination file (仕六進五)');
}
// #endregion
