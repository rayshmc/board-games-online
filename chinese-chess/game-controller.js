// Local Chinese Chess game controller (hotseat + human vs AI).
import { getInitialBoard, isValidMoveStrict, isInCheck, getAllLegalMoves, RED, BLACK } from './rules.js';
import { BoardRenderer } from './board.js';
import { sounds } from './audio.js';
import { moveToNotation } from './notation.js';
import { getAIMove, findBestMove, hashBoard } from './ai.js';
import { GameBase } from '../shared/game-base.js';

export class GameController extends GameBase {
  constructor() {
    super();

    this.canvas = document.getElementById(this.getCanvasId());
    this.renderer = this.createRenderer(this.canvas);
    this.turnIndicator = document.getElementById(this.getTurnIndicatorId());

    this.board = getInitialBoard();
    this.turn = RED;
    this.selected = null;
    this.lastMove = null;
    this.history = [];
    this.moves = [];            // list of notation strings, one per ply
    this.isGameOver = false;

    // Auto-flip board based on current turn (default: enabled for local play)
    this.autoFlipEnabled = true;

    // Local PvE (human vs AI) state. Both null => local two-player hotseat.
    this.aiColor = null;      // colour the AI plays ('r' | 'b')
    this.humanColor = null;   // colour the human plays
    this.aiDifficulty = 'medium';
    this._aiTimer = null;     // pending "AI is thinking" timeout id
    this._aiThinking = false;

    // Position history for repetition detection (threefold repetition rule)
    this.positionHistory = [];

    this.init();
    this.recordPosition(); // Record initial position
  }

  // ============================================================
  // ABSTRACT METHOD IMPLEMENTATIONS
  // ============================================================

  getCanvasId() { return 'chess-board'; }
  getTurnIndicatorId() { return 'turn-indicator'; }
  getMoveRecordListId() { return 'move-record-list'; }
  getCopyMovesButtonId() { return 'btn-copy-moves'; }
  getRestartButtonId() { return 'btn-restart'; }
  getUndoButtonId() { return 'btn-undo'; }
  getFlipToggleButtonId() { return 'btn-flip-toggle'; }

  createRenderer(canvas) { return new BoardRenderer(canvas); }
  getInitialBoard() { return getInitialBoard(); }
  getStartingTurn() { return RED; }

  formatMove(move, index) { return move; }

  getMoveRecordRowHTML(moveNum, redMv, blackMv) {
    return `<div class="mv-row"><span class="mv-no">${moveNum}.</span>`
      + `<span class="mv-red">${redMv}</span>`
      + `<span class="mv-black">${blackMv}</span></div>`;
  }

  updateTurnDisplay() {
    // Delegate to updateStatus which handles PvE/hotseat
    this.updateStatus();
  }

  isPvE() {
    return !!(this.aiColor && this.humanColor);
  }

  getAIColor() { return this.aiColor; }
  getHumanColor() { return this.humanColor; }

  // ============================================================
  // PvE SUPPORT
  // ============================================================

  scheduleAIMoveIfNeeded() {
    if (!this.isPvE() || this.isGameOver) return;
    if (this.turn !== this.aiColor) return;
    if (this._aiTimer) return;

    this._aiThinking = true;
    this.updateStatus();

    const thinkDelay = this.aiDifficulty === 'easy' ? 240 : 360;
    this._aiTimer = setTimeout(() => {
      this._aiTimer = null;
      this.aiMove();
    }, thinkDelay);
  }

  cancelPendingAI() {
    if (this._aiTimer) {
      clearTimeout(this._aiTimer);
      this._aiTimer = null;
    }
    this._aiThinking = false;
  }

  aiMove() {
    this._aiThinking = false;
    if (!this.isPvE() || this.isGameOver) return;
    if (this.turn !== this.aiColor) return;

    let move = null;
    try {
      move = findBestMove(this.board, this.turn, this.aiDifficulty, this.positionHistory);
    } catch (err) {
      console.error('AI move calculation failed:', err);
    }

    if (!move || !move.from || !move.to) {
      this.updateStatus();
      return;
    }

    this.makeMove(move.from, move.to);
  }

  // ============================================================
  // GAME LOGIC
  // ============================================================

  handleClick(e) {
    if (this.isGameOver) return;

    const pve = this.isPvE();
    if (pve && (this._aiThinking || this.turn === this.aiColor)) return;

    this.renderer.resize();

    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const isFlipped = this.autoFlipEnabled && (this.turn === BLACK);
    const cell = this.renderer.getCellFromPoint(x, y, isFlipped);
    if (!cell) return;

    const { row, col } = cell;
    const piece = this.board[row][col];
    const activeColor = pve ? this.humanColor : this.turn;

    if (this.selected) {
      if (this.selected.row === row && this.selected.col === col) {
        this.selected = null;
      } else if (piece && piece.startsWith(activeColor)) {
        this.selected = { row, col };
      } else if (isValidMoveStrict(this.board, this.selected.row, this.selected.col, row, col, this.turn)) {
        this.makeMove(this.selected, { row, col });
        return;
      }
    } else if (piece && piece.startsWith(activeColor)) {
      this.selected = { row, col };
    }

    this.render();
  }

  makeMove(from, to) {
    this.history.push({
      board: JSON.parse(JSON.stringify(this.board)),
      turn: this.turn,
      lastMove: this.lastMove
    });

    // Record this move in traditional notation BEFORE mutating the board.
    const notation = moveToNotation(this.board, from, to);
    this._lastNotation = notation;
    if (notation) this.moves.push(notation);

    const targetPiece = this.board[to.row][to.col];
    const piece = this.board[from.row][from.col];

    if (targetPiece) {
      sounds.playCapture();
    } else {
      sounds.playMove();
    }

    this.board[to.row][to.col] = piece;
    this.board[from.row][from.col] = null;

    this.lastMove = { from, to };
    this.selected = null;
    this.turn = this.turn === RED ? BLACK : RED;

    // Record position for repetition detection
    this.recordPosition();

    this.checkGameState();
    this.render();
    this.renderMoveRecord();

    // Local PvE: hand the turn over to the AI whenever it is the AI's move.
    this.scheduleAIMoveIfNeeded();
  }

  // Record current position for repetition detection
  recordPosition() {
    this.positionHistory.push(hashBoard(this.board, this.turn));
  }

  // Override undo for PvE support
  undoGameSpecific() {
    // PvE: one "undo" must take back the AI reply AND the player's own move,
    // otherwise the AI would instantly replay into the same position.
    const targetTurn = this.isPvE() ? this.humanColor : null;

    do {
      const lastState = this.history.pop();
      if (!lastState) break;
      this.board = lastState.board;
      this.turn = lastState.turn;
      this.lastMove = lastState.lastMove;
      if (this.moves.length > 0) this.moves.pop();
      // Also pop position history (one entry per ply)
      if (this.positionHistory.length > 0) this.positionHistory.pop();
    } while (targetTurn && this.turn !== targetTurn && this.history.length > 0);

    this.selected = null;
    this.isGameOver = false;
    this.clearOverlay();
    this.updateStatus();
    this.render();
    this.renderMoveRecord();
  }

  checkGameState() {
    const checking = isInCheck(this.board, this.turn);
    const legalMoves = getAllLegalMoves(this.board, this.turn);

    // Check for threefold repetition (draw)
    const currentHash = hashBoard(this.board, this.turn);
    let repetitionCount = 0;
    for (const h of this.positionHistory) {
      if (h === currentHash) repetitionCount++;
    }
    if (repetitionCount >= 3) {
      this.isGameOver = true;
      this.onTerminal({ winnerColor: null, winner: '和局', reason: 'repetition', checking: false });
      return;
    }

    if (legalMoves.length === 0) {
      this.isGameOver = true;
      const winnerColor = this.turn === RED ? BLACK : RED;
      const winner = winnerColor === RED ? '紅方' : '黑方';
      this.onTerminal({ winnerColor, winner, reason: checking ? 'checkmate' : 'stalemate', checking });
    } else if (checking) {
      const attacker = this.turn === RED ? '黑方' : '紅方';
      const defender = this.turn === RED ? '紅方' : '黑方';

      this.updateStatus(`${attacker}叫將，${defender}須應將！`, 'check');
      this.triggerOverlay('將軍！', null, { startDelay: 1200, fadeDuration: 1000 });
      sounds.playCheck();
    } else {
      this.updateStatus();
    }
  }

  onTerminal({ winnerColor, winner, reason, checking }) {
    this.setRestartAttention(true);

    // Handle draw by repetition
    if (reason === 'repetition') {
      const title = '和局！';
      const subtitle = '三次重複局面 (三折重複)';

      if (this.isPvE()) {
        this.updateStatus('和局！', 'draw');
        this.triggerOverlay(title, subtitle, { persist: true });
        sounds.playDraw();
        return;
      }

      this.updateStatus(`和局！${subtitle}`, 'draw');
      this.triggerOverlay(title, subtitle, { persist: true });
      sounds.playDraw();
      return;
    }

    const title = reason === 'stalemate' ? '困斃！' : '絕殺！';

    if (this.isPvE()) {
      const humanWon = winnerColor === this.humanColor;
      this.updateStatus(humanWon ? '你贏了！' : 'AI 獲勝！', 'winner');
      this.triggerOverlay(
        title,
        humanWon ? '恭喜，你擊敗了 AI' : 'AI 獲勝，再接再厲',
        { persist: true }
      );
      sounds.playWin();
      return;
    }

    if (reason === 'stalemate') {
      this.updateStatus(`困斃！${winner}獲勝！`, 'winner');
      this.triggerOverlay('困斃！', `${winner}勝出`, { persist: true });
    } else {
      this.updateStatus(`絕殺！${winner}獲勝！`, 'winner');
      this.triggerOverlay('絕殺！', `${winner}勝出`, { persist: true });
    }
    sounds.playWin();
  }

  updateStatus(customMsg = null, type = null) {
    // Keep the name-bar turn marker in sync with every status change
    this.updatePlayerTurnHighlight();
    if (customMsg) {
      this.turnIndicator.textContent = customMsg;
      this.turnIndicator.className = type === 'check' ? 'turn check' : 'turn winner';
      return;
    }

    if (this.isPvE()) {
      const aiTurn = this._aiThinking || this.turn === this.aiColor;
      this.turnIndicator.className = this.turn === RED ? 'turn red' : 'turn black';
      this.turnIndicator.textContent = aiTurn ? 'AI 思考中…' : '輪到你了';
      return;
    }

    if (this.turn === RED) {
      this.turnIndicator.className = 'turn red';
      this.turnIndicator.textContent = "紅方走棋";
    } else {
      this.turnIndicator.className = 'turn black';
      this.turnIndicator.textContent = "黑方走棋";
    }
  }

  getKingPos(color) {
    const target = `${color}_k`;
    for (let r = 0; r < 10; r++) {
      for (let c = 3; c <= 5; c++) {
        if (this.board[r][c] === target) return { row: r, col: c };
      }
    }
    return null;
  }

  // Override renderMoveRecord to use base class implementation
  // The base class uses getMoveRecordRowHTML which we implemented

  renderPlayerNames(redName, blackName, mySide) {
    const bar = document.getElementById('player-name-bar');
    const redEl = document.getElementById('name-red');
    const blackEl = document.getElementById('name-black');
    if (!bar) return;
    bar.classList.remove('hidden');
    if (redEl) {
      redEl.textContent = redName ? `紅 ${redName}` : '紅方';
      redEl.classList.toggle('me', mySide === 'red');
    }
    if (blackEl) {
      blackEl.textContent = blackName ? `黑 ${blackName}` : '黑方';
      blackEl.classList.toggle('me', mySide === 'black');
    }
    this.updatePlayerTurnHighlight();
  }

  updatePlayerTurnHighlight() {
    const redEl = document.getElementById('name-red');
    const blackEl = document.getElementById('name-black');
    if (!redEl || !blackEl) return;
    const active = this.isGameOver ? null : this.turn;
    redEl.classList.toggle('turn-active', active === RED);
    blackEl.classList.toggle('turn-active', active === BLACK);
  }

  render() {
    this.renderer.resize();
    const inCheck = isInCheck(this.board, this.turn);
    const kingPos = inCheck ? this.getKingPos(this.turn) : null;

    const isFlipped = this.autoFlipEnabled && (this.turn === BLACK);

    this.renderer.draw(
      this.board,
      this.selected,
      this.lastMove,
      kingPos,
      this.overlayText,
      this.overlayAlpha,
      this.isGameOver,
      isFlipped
    );
  }

  // Override resetGameSpecificState for Chinese Chess
  resetGameSpecificState() {
    this.positionHistory = [];
    this.recordPosition();
  }

  // Configure AI for PvE
  configureAI({ aiColor = BLACK, humanColor = RED, difficulty = 'medium' } = {}) {
    this.cancelPendingAI();
    this.aiColor = aiColor === RED ? RED : BLACK;
    this.humanColor = this.aiColor === RED ? BLACK : RED;
    this.aiDifficulty = difficulty || 'medium';

    this.autoFlipEnabled = false;
    this.selected = null;

    this.resetGameSpecificState();

    this.updateStatus();
    this.render();
    this.scheduleAIMoveIfNeeded();
  }

  // Configure for hotseat
  configureHotseat() {
    this.cancelPendingAI();
    this.aiColor = null;
    this.humanColor = null;
    this.autoFlipEnabled = true;
    const flipBtn = document.getElementById('btn-flip-toggle');
    if (flipBtn) {
      flipBtn.textContent = '翻轉棋盤: 開';
      flipBtn.classList.add('active');
    }

    this.resetGameSpecificState();

    this.updateStatus();
    this.render();
  }
}

export function initChessGame() {
  return new GameController();
}
// #endregion