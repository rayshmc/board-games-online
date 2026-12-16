// #region CELL 1: 常數、棋子價值與難度設定
// Local "human vs AI" opponent for Chinese Chess (象棋).
//
// The search is deliberately self-contained: it has its own move generator and
// king-safety test so it can work with an in-place make/unmake loop instead of
// cloning the board for every candidate move. That is what keeps a 3-4 ply
// search cheap enough to run on the UI thread (the caller still defers it with
// setTimeout so the "AI 思考中…" status can paint first).

export const RED = 'r';
export const BLACK = 'b';

// Centipawn-ish material values. The king is only here for completeness: an
// actual capture cannot happen (illegal moves are filtered out).
const PIECE_VALUE = {
  k: 10000,
  r: 900,
  c: 450,
  n: 400,
  a: 200,
  b: 200,
  p: 100
};

// A score larger than any positional+material total, used for forced mates.
const MATE_SCORE = 900000;

// Difficulty presets.
//   maxDepth      – plies searched (iterative deepening starts at 1)
//   timeMs        – wall-clock budget; if exceeded the previous depth's move is used
//   useQuiescence – whether to run capture-only quiescence search (prevents horizon effect)
//   useTT         – whether to use transposition table (caches positions for speed)
//   moveOrdering  – 'none' | 'captures' | 'full' — how to sort moves for alpha-beta
const DIFFICULTY = {
  // Easy: plays legal moves, avoids immediate blunders, but no deep tactics
  easy:   { maxDepth: 3, timeMs: 300,  useQuiescence: true,  useTT: true,  moveOrdering: 'captures' },
  // Medium: competent club-level play, sees 2-3 move tactics
  medium: { maxDepth: 4, timeMs: 800,  useQuiescence: true,  useTT: true,  moveOrdering: 'full' },
  // Hard: strong tactical play, deeper search with full pruning
  hard:   { maxDepth: 5, timeMs: 1500, useQuiescence: true,  useTT: true,  moveOrdering: 'full' }
};

const PALACE_ROWS = { r: [7, 9], b: [0, 2] };
const KNIGHT_STEPS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const ELEPHANT_STEPS = [[-2, -2], [-2, 2], [2, -2], [2, 2]];
const ORTHO_STEPS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const DIAG_STEPS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

const opposite = (color) => (color === RED ? BLACK : RED);
const inside = (row, col) => row >= 0 && row < 10 && col >= 0 && col < 9;

function isInPalace(row, col, color) {
  if (col < 3 || col > 5) return false;
  const [r0, r1] = PALACE_ROWS[color];
  return row >= r0 && row <= r1;
}

// Generate a simple hash for the board position (for repetition detection)
// Uses a simplified Zobrist-like hashing
export function hashBoard(board, color) {
  let hash = 0;
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const piece = board[r][c];
      if (piece) {
        // Simple hash combining piece type, color, and position
        const pieceHash = piece.charCodeAt(0) * 100 + piece.charCodeAt(2) * 10 + r * 9 + c;
        hash = ((hash << 5) - hash) + pieceHash; // hash * 31 + pieceHash
        hash |= 0; // Convert to 32-bit integer
      }
    }
  }
  // Include side to move in hash
  hash = ((hash << 5) - hash) + (color === RED ? 1 : 2);
  return hash;
}

// Check if the current position has occurred 3 times (threefold repetition)
// history is an array of hashes from previous positions (INCLUDING the current position)
function isThreefoldRepetition(board, color, history) {
  const currentHash = hashBoard(board, color);
  let count = 0;
  for (const h of history) {
    if (h === currentHash) count++;
    if (count >= 3) return true; // 3 total occurrences = threefold repetition
  }
  return false;
}
// #endregion

// #region CELL 2: 盤面評估 (子力 + 位置)
// Positional bonus for one piece, from that piece's own point of view.
// Rows/cols are mirrored for black so both sides are scored identically.
function squareBonus(type, color, row, col) {
  const r = color === RED ? row : 9 - row;
  const c = color === RED ? col : 8 - col;
  const centerDist = Math.abs(c - 4); // 0 = middle file

  switch (type) {
    case 'p': {
      // Soldiers are worth more the further they have advanced, and get an
      // extra jump once they have crossed the river (r <= 4 for red).
      let bonus = (6 - r) * 10 + (4 - centerDist) * 4;
      if (r <= 4) bonus += 25;
      return bonus;
    }
    case 'n':
      return (4 - centerDist) * 6 + Math.max(0, 7 - r) * 4;
    case 'c':
      return (4 - centerDist) * 5 + Math.max(0, 8 - r) * 3;
    case 'r':
      return (4 - centerDist) * 4 + Math.max(0, 8 - r) * 3;
    default:
      // Advisors / elephants / king: no positional term (they belong at home).
      return 0;
  }
}

// Board score from `color`'s point of view (positive = good for `color`).
export function evaluateBoard(board, color) {
  let redScore = 0;

  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const piece = board[r][c];
      if (!piece) continue;

      const pieceColor = piece[0];
      const type = piece[2];
      const score = (PIECE_VALUE[type] || 0) + squareBonus(type, pieceColor, r, c);

      redScore += pieceColor === RED ? score : -score;
    }
  }

  return color === RED ? redScore : -redScore;
}
// #endregion

// #region CELL 3: 快速走法產生與將軍偵測
function makeMove(board, m) {
  m.captured = board[m.tr][m.tc] || null;
  board[m.tr][m.tc] = board[m.fr][m.fc];
  board[m.fr][m.fc] = null;
}

function unmakeMove(board, m) {
  board[m.fr][m.fc] = board[m.tr][m.tc];
  board[m.tr][m.tc] = m.captured || null;
}

function addMove(board, moves, fr, fc, tr, tc, color) {
  if (!inside(tr, tc)) return;
  const target = board[tr][tc];
  if (target && target[0] === color) return;
  moves.push({
    fr,
    fc,
    tr,
    tc,
    captured: target || null,
    attacker: board[fr][fc]
  });
}

function addKing(board, r, c, color, moves) {
  for (const [dr, dc] of ORTHO_STEPS) {
    if (isInPalace(r + dr, c + dc, color)) addMove(board, moves, r, c, r + dr, c + dc, color);
  }
}

function addAdvisor(board, r, c, color, moves) {
  for (const [dr, dc] of DIAG_STEPS) {
    if (isInPalace(r + dr, c + dc, color)) addMove(board, moves, r, c, r + dr, c + dc, color);
  }
}

function addElephant(board, r, c, color, moves) {
  for (const [dr, dc] of ELEPHANT_STEPS) {
    const tr = r + dr;
    const tc = c + dc;
    if (!inside(tr, tc)) continue;
    // Elephants may never cross the river.
    if (color === RED ? tr < 5 : tr > 4) continue;
    // Blocked "eye": the square between must be empty.
    if (board[r + dr / 2][c + dc / 2]) continue;
    addMove(board, moves, r, c, tr, tc, color);
  }
}

function addHorse(board, r, c, color, moves) {
  for (const [dr, dc] of KNIGHT_STEPS) {
    const tr = r + dr;
    const tc = c + dc;
    if (!inside(tr, tc)) continue;
    // "Hobbling leg": the orthogonal square the horse jumps over must be empty.
    const legR = r + (Math.abs(dr) === 2 ? Math.sign(dr) : 0);
    const legC = c + (Math.abs(dc) === 2 ? Math.sign(dc) : 0);
    if (board[legR][legC]) continue;
    addMove(board, moves, r, c, tr, tc, color);
  }
}

function addRook(board, r, c, color, moves) {
  for (const [dr, dc] of ORTHO_STEPS) {
    let tr = r + dr;
    let tc = c + dc;
    while (inside(tr, tc)) {
      const target = board[tr][tc];
      if (target) {
        if (target[0] !== color) addMove(board, moves, r, c, tr, tc, color);
        break;
      }
      addMove(board, moves, r, c, tr, tc, color);
      tr += dr;
      tc += dc;
    }
  }
}

function addCannon(board, r, c, color, moves) {
  for (const [dr, dc] of ORTHO_STEPS) {
    let tr = r + dr;
    let tc = c + dc;
    let hasScreen = false;

    while (inside(tr, tc)) {
      const target = board[tr][tc];
      if (!hasScreen) {
        // Cannon moves like a rook while it has not found a screen piece.
        if (target) {
          hasScreen = true;
        } else {
          addMove(board, moves, r, c, tr, tc, color);
        }
      } else if (target) {
        // After exactly one screen piece, the next piece can be captured.
        if (target[0] !== color) addMove(board, moves, r, c, tr, tc, color);
        break;
      }
      tr += dr;
      tc += dc;
    }
  }
}

function addPawn(board, r, c, color, moves) {
  const forward = color === RED ? -1 : 1;
  addMove(board, moves, r, c, r + forward, c, color);
  // Sideways steps only once the soldier has crossed the river.
  const crossed = color === RED ? r <= 4 : r >= 5;
  if (crossed) {
    addMove(board, moves, r, c, r, c - 1, color);
    addMove(board, moves, r, c, r, c + 1, color);
  }
}

function findKing(board, color) {
  const target = `${color}_k`;
  const [r0, r1] = PALACE_ROWS[color];
  for (let r = r0; r <= r1; r++) {
    for (let c = 3; c <= 5; c++) {
      if (board[r][c] === target) return { r, c };
    }
  }
  // Fallback (should never be needed): scan the whole board.
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      if (board[r][c] === target) return { r, c };
    }
  }
  return null;
}

// Is `color`'s king attacked right now? Also covers 白臉將 / flying general
// (two kings facing each other on an open file).
function isKingAttacked(board, color) {
  const king = findKing(board, color);
  if (!king) return true; // king already gone
  const enemy = opposite(color);
  const kr = king.r;
  const kc = king.c;

  // Rook, cannon and flying-general rays.
  for (const [dr, dc] of ORTHO_STEPS) {
    let r = kr + dr;
    let c = kc + dc;
    let blockers = 0;

    while (inside(r, c)) {
      const piece = board[r][c];
      if (piece) {
        if (blockers === 0) {
          blockers = 1;
          if (piece[0] === enemy) {
            const type = piece[2];
            if (type === 'r') return true;
            if (type === 'k' && dc === 0) return true; // flying general
          }
        } else {
          // Second piece on the ray: only a cannon can jump to attack.
          if (piece[0] === enemy && piece[2] === 'c') return true;
          break;
        }
      }
      r += dr;
      c += dc;
    }
  }

  // Horse attacks (respecting the hobbling leg).
  for (const [dr, dc] of KNIGHT_STEPS) {
    const nr = kr + dr;
    const nc = kc + dc;
    if (!inside(nr, nc)) continue;
    const piece = board[nr][nc];
    if (!piece || piece[0] !== enemy || piece[2] !== 'n') continue;
    const legR = nr - (Math.abs(dr) === 2 ? Math.sign(dr) : 0);
    const legC = nc - (Math.abs(dc) === 2 ? Math.sign(dc) : 0);
    if (!board[legR][legC]) return true;
  }

  // Pawn attacks: an enemy soldier one step in front of the king, or beside it
  // (kings live behind the river, so a soldier standing next to one has
  // necessarily crossed and may step sideways).
  const frontRow = kr + (color === RED ? -1 : 1);
  if (inside(frontRow, kc)) {
    const p = board[frontRow][kc];
    if (p && p[0] === enemy && p[2] === 'p') return true;
  }
  for (const dc of [-1, 1]) {
    if (!inside(kr, kc + dc)) continue;
    const p = board[kr][kc + dc];
    if (p && p[0] === enemy && p[2] === 'p') return true;
  }

  return false;
}

// Generate moves for `color`. With legalOnly=true every move is verified not to
// leave (or put) our own king in check.
function generateMoves(board, color, legalOnly = true) {
  const moves = [];

  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const piece = board[r][c];
      if (!piece || piece[0] !== color) continue;

      switch (piece[2]) {
        case 'k': addKing(board, r, c, color, moves); break;
        case 'a': addAdvisor(board, r, c, color, moves); break;
        case 'b': addElephant(board, r, c, color, moves); break;
        case 'n': addHorse(board, r, c, color, moves); break;
        case 'r': addRook(board, r, c, color, moves); break;
        case 'c': addCannon(board, r, c, color, moves); break;
        case 'p': addPawn(board, r, c, color, moves); break;
        default: break;
      }
    }
  }

  if (!legalOnly) return moves;

  const legal = [];
  for (const m of moves) {
    makeMove(board, m);
    if (!isKingAttacked(board, color)) legal.push(m);
    unmakeMove(board, m);
  }
  return legal;
}

// Public helper kept for parity with the rest of the app
// ({ from: {row,col}, to: {row,col} } objects, never touches the input board).
export function generateLegalMoves(board, color) {
  const work = board.map((row) => row.slice());
  return generateMoves(work, color, true).map(toPublicMove);
}
// #endregion

// #region CELL 4: Alpha-Beta 搜尋 with Transposition Table (negamax + quiescence)
function toPublicMove(m) {
  return {
    from: { row: m.fr, col: m.fc },
    to: { row: m.tr, col: m.tc }
  };
}

// MVV-LVA style ordering: capturing a big piece with a small one first, which
// makes alpha-beta cut off far earlier.
function orderMoves(moves) {
  moves.sort((a, b) => moveOrderScore(b) - moveOrderScore(a));
}

function moveOrderScore(m) {
  if (!m.captured) return 0;
  const victim = PIECE_VALUE[m.captured[2]] || 0;
  const attacker = PIECE_VALUE[m.attacker[2]] || 0;
  return victim * 10 - attacker;
}

function outOfTime(ctx) {
  if (ctx.aborted) return true;
  // Checking the clock on every node is slow; sample it.
  if ((ctx.nodes++ & 255) === 0 && Date.now() > ctx.deadline) {
    ctx.aborted = true;
  }
  return ctx.aborted;
}

// Transposition table entry
const TT_FLAG_EXACT = 0;
const TT_FLAG_ALPHA = 1;
const TT_FLAG_BETA = 2;

class TranspositionTable {
  constructor(maxSize = 50000) {
    this.table = new Map();
    this.maxSize = maxSize;
  }
  
  get(key) {
    return this.table.get(key);
  }
  
  set(key, depth, score, flag, bestMove) {
    // Simple size management - clear if too large
    if (this.table.size >= this.maxSize) {
      // Remove oldest entries (first 10%)
      const keysToDelete = Array.from(this.table.keys()).slice(0, this.maxSize * 0.1);
      for (const k of keysToDelete) this.table.delete(k);
    }
    this.table.set(key, { depth, score, flag, bestMove });
  }
  
  clear() {
    this.table.clear();
  }
}

// Captures-only extension: avoids stopping the search right after a piece was
// won or lost (classic horizon effect).
function quiesce(board, color, alpha, beta, ctx, qDepth, tt, history) {
  if (outOfTime(ctx)) return 0;

  const standPat = evaluateBoard(board, color);
  if (qDepth >= 4) return standPat;
  if (standPat >= beta) return standPat;
  if (standPat > alpha) alpha = standPat;

  const captures = generateMoves(board, color, true).filter((m) => m.captured);
  orderMoves(captures);

  for (const m of captures) {
    makeMove(board, m);
    
    // Check for repetition after making the move
    const newHistory = [...history, hashBoard(board, opposite(color))];
    if (isThreefoldRepetition(board, opposite(color), newHistory)) {
      unmakeMove(board, m);
      return 0; // Draw score for repetition
    }
    
    const score = -quiesce(board, opposite(color), -beta, -alpha, ctx, qDepth + 1, tt, newHistory);
    unmakeMove(board, m);
    if (ctx.aborted) return 0;
    if (score >= beta) return score;
    if (score > alpha) alpha = score;
  }

  return alpha;
}

function negamax(board, color, depth, alpha, beta, ply, ctx, tt, history, cfg) {
  if (outOfTime(ctx)) return 0;
  
  // Transposition table lookup (only if enabled)
  if (tt) {
    const boardHash = hashBoard(board, color);
    const ttEntry = tt.get(boardHash);
    if (ttEntry && ttEntry.depth >= depth) {
      if (ttEntry.flag === TT_FLAG_EXACT) return ttEntry.score;
      if (ttEntry.flag === TT_FLAG_ALPHA && ttEntry.score <= alpha) return ttEntry.score;
      if (ttEntry.flag === TT_FLAG_BETA && ttEntry.score >= beta) return ttEntry.score;
    }
  }
  
  if (depth <= 0) {
    if (cfg.useQuiescence) {
      return quiesce(board, color, alpha, beta, ctx, 0, tt, history);
    } else {
      // Easy mode: static evaluation only (no quiescence = horizon effect)
      return evaluateBoard(board, color);
    }
  }

  const moves = generateMoves(board, color, true);
  if (moves.length === 0) {
    // In xiangqi a side with no legal move loses, whether it is checkmate (絕殺)
    // or stalemate (困斃). Prefer faster mates.
    return -MATE_SCORE + ply;
  }
  // Always order moves for alpha-beta efficiency
  orderMoves(moves);

  let best = -Infinity;
  let bestMove = null;
  let originalAlpha = alpha;

  for (const m of moves) {
    makeMove(board, m);
    
    // Check for repetition
    const newHistory = [...history, hashBoard(board, opposite(color))];
    if (isThreefoldRepetition(board, opposite(color), newHistory)) {
      unmakeMove(board, m);
      // Repetition is a draw - score of 0
      if (0 > best) {
        best = 0;
        bestMove = m;
      }
      if (0 > alpha) alpha = 0;
      if (alpha >= beta) break;
      continue;
    }
    
    const score = -negamax(board, opposite(color), depth - 1, -beta, -alpha, ply + 1, ctx, tt, newHistory, cfg);
    unmakeMove(board, m);
    if (ctx.aborted) return 0;

    if (score > best) {
      best = score;
      bestMove = m;
    }
    if (best > alpha) alpha = best;
    if (alpha >= beta) break; // beta cutoff
  }
  
  // Store in transposition table (only if enabled)
  if (tt) {
    let flag = TT_FLAG_EXACT;
    if (best <= originalAlpha) flag = TT_FLAG_ALPHA;
    else if (best >= beta) flag = TT_FLAG_BETA;
    const boardHash = hashBoard(board, color);
    tt.set(boardHash, depth, best, flag, bestMove);
  }
  
  return best;
}

// Exported entry point used by the game controller.
//   getAIMove(board, color, difficulty) -> { from, to } | null
export function getAIMove(board, color, difficulty = 'medium') {
  return findBestMove(board, color, difficulty);
}

export function findBestMove(board, color, difficulty = 'medium', history = []) {
  const cfg = DIFFICULTY[difficulty] || DIFFICULTY.medium;

  // Search on a private copy so a bug can never corrupt the live board.
  const work = board.map((row) => row.slice());
  const rootMoves = generateMoves(work, color, true);
  if (rootMoves.length === 0) return null;
  if (rootMoves.length === 1) return toPublicMove(rootMoves[0]);

  // Apply move ordering based on difficulty
  if (cfg.moveOrdering === 'captures') {
    // Only sort captures first (faster, less effective pruning)
    rootMoves.sort((a, b) => (b.captured ? 1 : 0) - (a.captured ? 1 : 0));
  } else if (cfg.moveOrdering === 'full') {
    // Full MVV-LVA ordering (best pruning)
    orderMoves(rootMoves);
  }
  // 'none' = no ordering (easy mode)

  const ctx = { deadline: Date.now() + cfg.timeMs, nodes: 0, aborted: false };
  const tt = cfg.useTT ? new TranspositionTable() : null;

  // Build initial history with current position
  const initialHistory = [...history, hashBoard(board, color)];

  let bestMove = rootMoves[0];
  let bestMoveScore = -Infinity;

  for (let depth = 1; depth <= cfg.maxDepth; depth++) {
    const moves = rootMoves.slice();
    // Search last iteration's best move first: much better pruning.
    const idx = moves.indexOf(bestMove);
    if (idx > 0) {
      moves.splice(idx, 1);
      moves.unshift(bestMove);
    }

    let alpha = -Infinity;
    let bestScore = -Infinity;
    let bestThisDepth = null;

    for (const m of moves) {
      makeMove(work, m);
      
      // Check for immediate repetition
      const newHistory = [...initialHistory, hashBoard(work, opposite(color))];
      let repetitionPenalty = 0;
      if (isThreefoldRepetition(work, opposite(color), newHistory)) {
        repetitionPenalty = -500; // Penalize repetition heavily
      }
      
      // Pass config to negamax for conditional features
      let score = -negamax(work, opposite(color), depth - 1, -Infinity, -alpha, 1, ctx, tt, newHistory, cfg);
      unmakeMove(work, m);
      if (ctx.aborted) break;

      score += repetitionPenalty;

      // Deterministic tie-breaking: prefer first move on equal scores
      // (no random noise — variety comes from different search depths)
      if (score > bestScore) {
        bestScore = score;
        bestThisDepth = m;
      }
      if (score > alpha) alpha = score;
    }

    // Discard a partial iteration (its scores are unreliable).
    if (ctx.aborted) break;
    if (bestThisDepth) {
      bestMove = bestThisDepth;
      bestMoveScore = bestScore;
    }
    // A forced win was found; deeper search cannot improve on it.
    if (bestScore >= MATE_SCORE - 1000) break;
  }

  return toPublicMove(bestMove);
}
// #endregion
