// Gomoku Game Controller
import { BoardRenderer } from './board.js';
import { 
  getInitialBoard, 
  makeMove, 
  undoMove,
  isForbiddenMove,
  moveToNotation, 
  BLACK, 
  WHITE, 
  BOARD_SIZE, 
  isBoardFull, 
  checkWin,
} from './configurable-rules.js';
import { sounds } from './audio.js';
import { STRINGS, formatGomokuString } from './strings.js';
import { GameBase } from '../shared/game-base.js';
import { getRuleFlag } from '../shared/rule-flags.js';


// ============================================================
// ZOBRIST HASHING for Gomoku (15x15 board, Black/White stones)
// ============================================================

const GO_ZOBRIST_ROWS = 15;
const GO_ZOBRIST_COLS = 15;
const GO_PIECE_TYPES = ['black', 'white']; // Only two piece types in Gomoku

let GO_ZOBRIST_TABLE = null;
let GO_ZOBRIST_SIDE_TO_MOVE = null;

function initGoZobristTable() {
  if (GO_ZOBRIST_TABLE !== null) return;
  
  GO_ZOBRIST_TABLE = { black: [], white: [] };
  for (const color of GO_PIECE_TYPES) {
    GO_ZOBRIST_TABLE[color] = [];
    for (let r = 0; r < GO_ZOBRIST_ROWS; r++) {
      GO_ZOBRIST_TABLE[color][r] = [];
      for (let c = 0; c < GO_ZOBRIST_COLS; c++) {
        const array = new BigUint64Array(1);
        crypto.getRandomValues(array);
        GO_ZOBRIST_TABLE[color][r][c] = array[0];
      }
    }
  }
  
  const array = new BigUint64Array(1);
  crypto.getRandomValues(array);
  GO_ZOBRIST_SIDE_TO_MOVE = array[0];
}

function hashGomokuPosition(board, turn) {
  if (GO_ZOBRIST_TABLE === null) {
    initGoZobristTable();
  }
  
  let hash = 0n;
  
  for (let r = 0; r < GO_ZOBRIST_ROWS; r++) {
    for (let c = 0; c < GO_ZOBRIST_COLS; c++) {
      const piece = board[r][c];
      if (piece) {
        // piece is 'b' or 'w'
        const color = piece === 'b' ? 'black' : 'white';
        hash ^= GO_ZOBRIST_TABLE[color][r][c];
      }
    }
  }
  
  // Include side to move
  if (turn === 'w') { // WHITE = 'w'
    hash ^= GO_ZOBRIST_SIDE_TO_MOVE;
  }
  
  return hash;
}


/** @type {ReturnType<typeof setTimeout> | null} */
let toastTimer = null;

// Friendly toast notification (also available as fallback for base class)
export function showToast(message, durationMs = 2600) {
  let host = document.getElementById('game-toast');
  if (!host) {
    host = document.createElement('div');
    host.id = 'game-toast';
    host.className = 'game-toast';
    document.body.appendChild(host);
  }
  host.textContent = message;
  host.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => host.classList.remove('show'), durationMs);
}

class GomokuGame extends GameBase {
  // swap2 accepted for the planned Swap2 opening feature; currently stashed
  // only (initGomokuGame(swap2) already forwards it).
  constructor(swap2 = false) {
    super();

    this.swap2 = swap2;
    /** @type {string | null} */
    this.roomId = null;

    this.canvas = document.getElementById(this.getCanvasId());
    this.renderer = this.createRenderer(this.canvas);
    this.turnIndicator = document.getElementById(this.getTurnIndicatorId());

    this.board = getInitialBoard();
    this.turn = BLACK;
    this.selected = null;
    this.lastMove = null;
    this.winCells = null;
    this.history = [];
    this.moves = [];
    this.isGameOver = false;
    this.previewMove = null;

    // CODE GUARD (Feedback: Gomoku 50-move rule): Gomoku has NO captures -- pieces are
    // never removed once placed -- so there is no "progress" to reset on and no
    // chess-style 50-move rule applies. Declaring a draw after 100 half-moves wrongly
    // ends long games. The only Gomoku draws are board-full (checked in makeMove) and
    // threefold repetition (positionHistory below). Do NOT re-add moveCount /
    // drawMoveLimit or a 50-move draw check here.
    // Threefold repetition detection
    this.positionHistory = [];

    this.init();
  }

  // ============================================================
  // ABSTRACT METHOD IMPLEMENTATIONS
  // ============================================================

  getCanvasId() { return 'gomoku-board'; }
  getTurnIndicatorId() { return 'gomoku-turn-indicator'; }
  getMoveRecordListId() { return 'gomoku-move-record-list'; }
  getCopyMovesButtonId() { return 'btn-copy-gomoku-moves'; }
  getRestartButtonId() { return 'btn-gomoku-restart'; }
  getUndoButtonId() { return 'btn-gomoku-undo'; }
  getFlipToggleButtonId() { return null; } // Gomoku doesn't flip

  createRenderer(canvas) { return new BoardRenderer(canvas); }
  getInitialBoard() { return getInitialBoard(); }
  getStartingTurn() { return BLACK; }

  formatMove(move, index) { return move; }

  getMoveRecordRowHTML(moveNum, blackMv, whiteMv) {
    return `<div class="mv-row"><span class="mv-no">${moveNum}.</span>`
      + `<span class="mv-black">${blackMv}</span>`
      + `<span class="mv-white">${whiteMv}</span></div>`;
  }

  updateTurnDisplay() {
    this.updateStatus();
  }

  // ============================================================
  // GAME LOGIC
  // ============================================================

  handleClick(e) {
    if (this.isGameOver) return;

    this.renderer.resize();

    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const cell = this.renderer.getCellFromPoint(x, y);
    if (!cell) {
      // Click outside the board (board edge): resize() cleared the canvas
      // bitmap, so re-render to repaint the board and avoid a blank screen.
      // CODE GUARD: this.render() MUST NOT be removed — without it, clicking
      // outside the board leaves a blank/black canvas (Feedback #2: Gomoku
      // black screen when edge is clicked or six-in-a-row is rejected).
      this.render();
      return;
    }

    const { row, col } = cell;
    this.makeMove(row, col);
    // CODE GUARD: handleClick must always leave the board rendered. If makeMove()
    // or the !cell branch above is changed to skip rendering, a board-edge click
    // or rejected move leaves a blank/black canvas (Feedback #2).
    if (this.renderer.lastBoard !== this.board) {
      throw new Error('Gomoku CODE GUARD: handleClick exited without rendering the board');
    }
  }

  handleMove(e) {
    if (this.isGameOver) return;
    if (!this.board) return;

    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const cell = this.renderer.getCellFromPoint(x, y);
    if (cell && this.board[cell.row][cell.col] === null) {
      // Local games use freestyle; online previews follow the online rule flag.
      const wouldBeForbidden = this.roomId && getRuleFlag('gomoku', 'forbiddenMoves')
        && this.turn === BLACK && isForbiddenMove(this.board, cell.row, cell.col, BLACK, BOARD_SIZE);
      this.previewMove = wouldBeForbidden ? null : cell;
    } else {
      this.previewMove = null;
    }
    this.render();
  }

  makeMove(row, col) {
    if (this.isGameOver) return { success: false };
    // Capture the cell before any mutation attempt so rejected moves can be
    // verified to leave the board unchanged (CODE GUARD below).
    const cellBefore = this.board[row][col];
    if (this.board[row][col] !== null) {
      // Occupied cell: resize() in handleClick already cleared the canvas
      // bitmap, so re-render to avoid leaving a blank screen.
      this.render();
      return { success: false };
    }

    const moveColor = this.turn;
    const forbiddenMoves = !!this.roomId && getRuleFlag('gomoku', 'forbiddenMoves');
    const result = makeMove(this.board, row, col, moveColor, BOARD_SIZE, forbiddenMoves);
    
    if (!result.success) {
      // Rejected move (e.g. forbidden overline / Renju 長連): resize() in
      // handleClick already cleared the canvas bitmap, so re-render to avoid
      // leaving a blank (black) screen.
      this.render();
      // CODE GUARD: a rejected move (forbidden overline / occupied cell) must
      // never mutate the board cell. If this trips, a future edit removed the
      // this.render() re-render above or made makeMove() mutate on rejection —
      // restore the re-render and the non-mutating behavior to prevent the
      // black-screen regression (Feedback #2: six-in-a-row caused blank screen).
      if (this.board[row][col] !== cellBefore) {
        throw new Error('Gomoku CODE GUARD: rejected move mutated board cell at (' + row + ',' + col + ')');
      }
      return result;
    }

    sounds.playMove();

    this.history.push({ row, col, color: moveColor });
    this.moves.push(moveToNotation(row, col));
    this.lastMove = { row, col };
    this.winCells = result.win ? this.getWinCells(row, col, moveColor) : null;

    // Record position for threefold repetition detection
    this.recordPosition();

    // Normal turn switching
    this.turn = this.turn === BLACK ? WHITE : BLACK;

    // Check for win
    if (result.win) {
      this.isGameOver = true;
      this.previewMove = null;
      const winner = moveColor === BLACK ? '黑方' : '白方';
      this.turnIndicator.textContent = `${winner}獲勝！`;
      this.turnIndicator.className = 'turn winner';
      this.setRestartAttention(true);
      sounds.playWin();
      this.triggerOverlay('五子連珠！', `${winner}獲勝`, { persist: true });
      this.renderMoveRecord();
      this.render();
      return result;
    }

    // Check for draw conditions
    if (this.isDraw()) {
      this.isGameOver = true;
      this.previewMove = null;
      this.turnIndicator.textContent = '平手！';
      this.turnIndicator.className = 'turn winner';
      this.setRestartAttention(true);
      this.triggerOverlay('平手', this.getDrawReason(), { persist: true });
      this.renderMoveRecord();
      this.render();
      sounds.playDraw();
      return { success: true, draw: true };
    }

    this.selected = null;
    this.updatePlayerTurnHighlight();
    this.renderMoveRecord();
    this.render();

    return result;
  }

  // Override undo for Gomoku-specific logic
  undoGameSpecific() {
    if (this.history.length === 0) return;

    const last = this.history.pop();
    undoMove(this.board, last.row, last.col, BOARD_SIZE);
    this.moves.pop();
    
    // Decrement move count and remove last position from history
    if (this.positionHistory.length > 0) this.positionHistory.pop();

    this.lastMove = this.history.length > 0 ? { row: this.history[this.history.length - 1].row, col: this.history[this.history.length - 1].col } : null;
    this.winCells = null;
    this.isGameOver = false;
    this.turn = last.color;
    this.selected = null;
    this.previewMove = null;
    this.clearOverlay();
    this.updateStatus();
    this.render();
    this.renderMoveRecord();
  }

  checkGameState() {
    if (this.isGameOver) return;
    
    const lastMove = this.lastMove;
    if (!lastMove) return;

    const color = this.board[lastMove.row][lastMove.col];
    if (!color) return;

    if (this.winCells || this.getWinCells(lastMove.row, lastMove.col, color)) {
      this.winCells = this.winCells || this.getWinCells(lastMove.row, lastMove.col, color);
      this.isGameOver = true;
      const winner = color === BLACK ? '黑方' : '白方';
      this.onTerminal({ winnerColor: color, winner, reason: 'win' });
      return;
    }

    if (isBoardFull(this.board, BOARD_SIZE)) {
      this.isGameOver = true;
      this.onTerminal({ winnerColor: null, winner: '平手', reason: 'draw' });
      return;
    }

    this.updateStatus();
  }

  onTerminal({ winnerColor, winner, reason }) {
    this.setRestartAttention(true);
    
    if (reason === 'draw') {
      this.updateStatus('平手！', 'winner');
      this.triggerOverlay('平手', '棋盤滿了', { persist: true });
    } else {
      const winnerName = winnerColor === BLACK ? '黑方' : '白方';
      this.updateStatus(`${winnerName}五子連珠獲勝！`, 'winner');
      this.triggerOverlay('五子連珠！', `${winnerName}勝出`, { persist: true });
    }
    sounds.playWin();
  }

  updateStatus(customMsg = null, type = null) {
    this.updatePlayerTurnHighlight();
    if (customMsg) {
      this.turnIndicator.textContent = customMsg;
      this.turnIndicator.className = type === 'winner' ? 'turn winner' : 'turn check';
      return;
    }

    if (this.isGameOver) return;
    this.turnIndicator.textContent = this.turn === BLACK ? STRINGS.turn.black : STRINGS.turn.white;
    this.turnIndicator.className = `turn ${this.turn === BLACK ? 'black' : 'white'}`;
  }

  getWinCells(r, c, color) {
    const directions = [[0,1],[1,0],[1,1],[1,-1]];
    
    for (const [dr, dc] of directions) {
      let startR = r, startC = c;
      
      while (true) {
        const prevR = startR - dr;
        const prevC = startC - dc;
        if (prevR >= 0 && prevR < BOARD_SIZE && prevC >= 0 && prevC < BOARD_SIZE 
            && this.board[prevR][prevC] === color) {
          startR = prevR;
          startC = prevC;
        } else {
          break;
        }
      }
      
      const cells = [];
      let cr = startR, cc = startC;
      for (let i = 0; i < 5; i++) {
        if (cr >= 0 && cr < BOARD_SIZE && cc >= 0 && cc < BOARD_SIZE 
            && this.board[cr][cc] === color) {
          cells.push({ row: cr, col: cc });
          cr += dr; cc += dc;
        } else {
          break;
        }
      }
      
      if (cells.length === 5) {
        return cells;
      }
    }
    
    return null;
  }

  render() {
    if (!this.board) return;
    this.renderer.resize();
    const inGameOver = this.isGameOver;
    this.renderer.draw(
      this.board,
      this.selected,
      this.lastMove,
      this.winCells,
      inGameOver,
      this.overlayText,
      this.overlayAlpha,
      false,           // isFlipped (Gomoku doesn't flip)
      this.previewMove
    );
  }

  renderPlayerNames(blackName, whiteName, role) {
    const nameBar = document.getElementById('player-name-bar-gomoku');
    const nameBlack = document.getElementById('name-black-gomoku');
    const nameWhite = document.getElementById('name-white-gomoku');
    
    if (!nameBar || !nameBlack || !nameWhite) {
      return;
    }

    nameBlack.textContent = blackName ? `黑 ${blackName}` : '黑方';
    nameWhite.textContent = whiteName ? `白 ${whiteName}` : '白方';

    nameBlack.classList.remove('me', 'turn-active');
    nameWhite.classList.remove('me', 'turn-active');

    if (role === 'black') {
      nameBlack.classList.add('me');
    } else if (role === 'white') {
      nameWhite.classList.add('me');
    }
    nameBar.classList.remove('hidden');
    
    this.updatePlayerTurnHighlight();
  }

  updatePlayerTurnHighlight() {
    const nameBlack = document.getElementById('name-black-gomoku');
    const nameWhite = document.getElementById('name-white-gomoku');
    if (!nameBlack || !nameWhite) return;
    const active = this.isGameOver ? null : this.turn;
    nameBlack.classList.toggle('turn-active', active === BLACK);
    nameWhite.classList.toggle('turn-active', active === WHITE);
  }

  // Override resetGameSpecificState for Gomoku
  resetGameSpecificState() {
    this.winCells = null;
    this.previewMove = null;
    this.positionHistory = [];
    this.recordPosition(); // Record initial empty board position
  }


  // ============================================================
  // DRAW DETECTION: Threefold Repetition & 50-Move Rule
  // ============================================================

  /**
   * Compute Zobrist hash of current position
   */
  hashPosition() {
    return hashGomokuPosition(this.board, this.turn);
  }

  /**
   * Record current position for repetition detection
   */
  recordPosition() {
    this.positionHistory.push(this.hashPosition());
  }

  /**
   * Check if current position is a draw by threefold repetition or 50-move rule
   * @returns {boolean}
   */
  isDraw() {
    // Threefold repetition check
    const currentHash = this.hashPosition();
    let repetitionCount = 0;
    for (const h of this.positionHistory) {
      if (h === currentHash) repetitionCount++;
    }
    if (repetitionCount >= 3) {
      return true;
    }

    // Gomoku has no captures, so there is no 50-move rule; board-full is the
    // other draw condition (checked in makeMove via isBoardFull).
    return false;
  }

  /**
   * Get human-readable draw reason
   * @returns {string}
   */
  getDrawReason() {
    const currentHash = this.hashPosition();
    let repetitionCount = 0;
    for (const h of this.positionHistory) {
      if (h === currentHash) repetitionCount++;
    }
    if (repetitionCount >= 3) {
      return '三次重複局面';
    }
    return '平手';
  }

  // Clean up audio context on teardown
  cleanupAudio() {
    sounds.cleanup();
  }
}

export function initGomokuGame(swap2 = false) {
  return new GomokuGame(swap2);
}

export { GomokuGame };
// #endregion
