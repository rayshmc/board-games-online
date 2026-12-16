// Gomoku Game Controller
import { BoardRenderer } from './board.js';
import { getInitialBoard, makeMove, undoMove, moveToNotation, BLACK, WHITE, BOARD_SIZE, isBoardFull, checkWin } from './configurable-rules.js';
import { sounds } from './audio.js';
import { STRINGS, formatGomokuString } from './strings.js';
import { GameBase } from '../shared/game-base.js';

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
  if (showToast._timer) clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => host.classList.remove('show'), durationMs);
}

class GomokuGame extends GameBase {
  constructor() {
    super();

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
    if (!cell) return;

    const { row, col } = cell;
    this.makeMove(row, col);
  }

  handleMove(e) {
    if (this.isGameOver) return;
    if (!this.board) return;

    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const cell = this.renderer.getCellFromPoint(x, y);
    if (cell && this.board[cell.row][cell.col] === null) {
      this.previewMove = cell;
    } else {
      this.previewMove = null;
    }
    this.render();
  }

  makeMove(row, col) {
    if (this.isGameOver) return { success: false };
    if (this.board[row][col] !== null) return { success: false };

    const result = makeMove(this.board, row, col, this.turn, BOARD_SIZE);
    if (!result.success) return result;

    sounds.playMove();

    this.history.push({ row, col, color: this.turn });
    this.moves.push(moveToNotation(row, col));
    this.lastMove = { row, col };
    this.winCells = result.win ? this.getWinCells(row, col, this.turn) : null;

    if (result.win) {
      this.isGameOver = true;
      this.previewMove = null;
      const winner = this.turn === BLACK ? '黑方' : '白方';
      this.turnIndicator.textContent = `${winner}獲勝！`;
      this.turnIndicator.className = 'turn winner';
      this.setRestartAttention(true);
      sounds.playWin();
      this.triggerOverlay('五子連珠！', `${winner}獲勝`, { persist: true });
      this.renderMoveRecord();
      this.render();
      return result;
    }

    if (result.draw) {
      this.isGameOver = true;
      this.previewMove = null;
      this.turnIndicator.textContent = '平手！';
      this.turnIndicator.className = 'turn winner';
      this.setRestartAttention(true);
      this.triggerOverlay('平手', '棋盤滿了', { persist: true });
      this.renderMoveRecord();
      this.render();
      return result;
    }

    // Switch turn and update status display
    this.turn = this.turn === BLACK ? WHITE : BLACK;
    this.selected = null;
    this.updatePlayerTurnHighlight();
    this.renderMoveRecord();
    this.render();
    return result;
  }

  // Override undo for Gomoku-specific logic
  undoGameSpecific() {
    const last = this.history.pop();
    undoMove(this.board, last.row, last.col, BOARD_SIZE);
    this.moves.pop();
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
  }
}

export function initGomokuGame() {
  return new GomokuGame();
}

export { GomokuGame };
// #endregion