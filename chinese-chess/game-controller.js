// Local Chinese Chess game controller (hotseat + human vs AI).
import { getInitialBoard, isValidMoveStrict, isInCheck, getAllLegalMoves, RED, BLACK } from './rules.js';
import { BoardRenderer } from './board.js';
import { sounds } from './audio.js';
import { moveToNotation } from './notation.js';
import { getAIMove } from './ai.js';
import { showToast } from './toast.js';

export class GameController {
  constructor() {
    this.canvas = document.getElementById('chess-board');
    this.renderer = new BoardRenderer(this.canvas);
    this.turnIndicator = document.getElementById('turn-indicator');
    
    this.board = getInitialBoard();
    this.turn = RED;
    this.selected = null;
    this.lastMove = null;
    this.history = [];
    this.moves = [];            // list of notation strings, one per ply
    this.isGameOver = false;

    this.overlayText = null;
    this.overlayAlpha = 0;
    this.overlayStartTimeout = null;
    this.overlayInterval = null;

    // Auto-flip board based on current turn (default: enabled for local play)
    this.autoFlipEnabled = true;

    // Local PvE (human vs AI) state. Both null => local two-player hotseat.
    this.aiColor = null;      // colour the AI plays ('r' | 'b')
    this.humanColor = null;   // colour the human plays
    this.aiDifficulty = 'medium';
    this._aiTimer = null;     // pending "AI is thinking" timeout id
    this._aiThinking = false;

    this.init();
  }

    init() {
    // Keep references to the bound listeners so teardown() can remove them.
    // The canvas / buttons are shared by every controller instance, so a
    // controller that is replaced must never keep listening (otherwise a click
    // would be handled twice — once per stale controller).
    
    this._onResize = () => this.render();
    this._onCanvasClick = (e) => this.handleClick(e);

    window.addEventListener('resize', this._onResize);
    this.canvas.addEventListener('click', this._onCanvasClick);

    this.attachLocalActionHandlers();

    // Copy move record button (available in all modes)
    const btnCopy = document.getElementById('btn-copy-moves');
    if (btnCopy) {
      this._onCopyClick = () => this.copyMoves();
      btnCopy.addEventListener('click', this._onCopyClick);
    }

    this.renderer.resize();
    this.render();

    // Make sure a previous match's pulsing restart button does not linger.
    this.setRestartAttention(false);
  }

  // Local (hotseat) controls. Online mode overrides these via initOnlineActions().
    attachLocalActionHandlers() {
      const btnRestart = document.getElementById('btn-restart');
      const btnUndo = document.getElementById('btn-undo');
      const btnFlipToggle = document.getElementById('btn-flip-toggle');
      if (btnRestart) {
        this._onRestartClick = () => this.restart();
        btnRestart.addEventListener('click', this._onRestartClick);
      }
      if (btnUndo) {
        this._onUndoClick = () => this.undo();
        btnUndo.addEventListener('click', this._onUndoClick);
      }
      if (btnFlipToggle) {
        this._onFlipToggleClick = () => this.toggleAutoFlip();
        btnFlipToggle.addEventListener('click', this._onFlipToggleClick);
        // Initialize button text
        btnFlipToggle.textContent = this.autoFlipEnabled ? '翻轉棋盤: 開' : '翻轉棋盤: 關';
        btnFlipToggle.classList.toggle('active', this.autoFlipEnabled);
      }
    }

  // Detach every listener this controller installed. Called before the
    // controller is discarded (switching between local and online play).
    teardown() {
      this.cancelPendingAI();
      this.setRestartAttention(false);
      if (this._onResize) window.removeEventListener('resize', this._onResize);
      if (this.canvas && this._onCanvasClick) {
        this.canvas.removeEventListener('click', this._onCanvasClick);
      }
      const btnRestart = document.getElementById('btn-restart');
      const btnUndo = document.getElementById('btn-undo');
      const btnFlipToggle = document.getElementById('btn-flip-toggle');
      if (btnRestart && this._onRestartClick) {
        btnRestart.removeEventListener('click', this._onRestartClick);
      }
      if (btnUndo && this._onUndoClick) {
        btnUndo.removeEventListener('click', this._onUndoClick);
      }
      if (btnFlipToggle && this._onFlipToggleClick) {
        btnFlipToggle.removeEventListener('click', this._onFlipToggleClick);
      }
      const btnCopy = document.getElementById('btn-copy-moves');
      if (btnCopy && this._onCopyClick) {
        btnCopy.removeEventListener('click', this._onCopyClick);
      }
      this._onRestartClick = null;
      this._onUndoClick = null;
      this._onFlipToggleClick = null;
      this._onCopyClick = null;
      this.clearOverlay();
      if (this.renderer && typeof this.renderer.destroy === 'function') {
        this.renderer.destroy();
      }
    }

    restart() {
    this.cancelPendingAI();
    this.setRestartAttention(false);
    this.board = getInitialBoard();
    this.turn = RED;
    this.selected = null;
    this.lastMove = null;
    this.history = [];
    this.moves = [];
    this.isGameOver = false;
    this.clearOverlay();
    this.updateStatus();
    this.render();
    this.renderMoveRecord();
    // PvE: if the AI happens to own the first move, it starts again.
    this.scheduleAIMoveIfNeeded();
  }

  undo() {
    if (this.history.length === 0) return;
    this.cancelPendingAI();
    this.setRestartAttention(false);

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
    } while (targetTurn && this.turn !== targetTurn && this.history.length > 0);

    this.selected = null;
    this.isGameOver = false;
    this.clearOverlay();
    this.updateStatus();
    this.render();
    this.renderMoveRecord();
  }

    clearOverlay() {
    if (this.overlayStartTimeout) clearTimeout(this.overlayStartTimeout);
    if (this.overlayInterval) clearInterval(this.overlayInterval);
    this.overlayStartTimeout = null;
    this.overlayInterval = null;
    this.overlayText = null;
    this.overlayAlpha = 0;
  }

    triggerOverlay(title, subtitle = null, options = {}) {
        // options:
        //   startDelay (ms)  – how long the text stays fully visible before fading
        //   fadeDuration (ms)– how long the fade-out takes
        //   steps (int)      – number of fade steps (smoothness)
        //   persist (bool)   – if true, never fade (e.g. final result the player
        //                      should read at their own pace)
        this.clearOverlay();
        this.overlayText = { title, subtitle };
        this.overlayAlpha = 1.0;

        const startDelay = options.startDelay != null ? options.startDelay : 1600;
        const fadeDuration = options.fadeDuration != null ? options.fadeDuration : 900;
        const steps = options.steps != null ? options.steps : 30;
        const persist = !!options.persist;

        // Draw the fully-opaque overlay immediately (not after a delay).
        this.render();

        if (persist) {
          // Keep it on screen; a later clearOverlay()/restart will remove it.
          return;
        }

        const stepMs = Math.max(16, Math.round(fadeDuration / steps));
        const decrement = 1 / steps;

        this.overlayStartTimeout = setTimeout(() => {
          this.overlayInterval = setInterval(() => {
            this.overlayAlpha -= decrement;
            if (this.overlayAlpha <= 0) {
              this.overlayAlpha = 0;
              this.overlayText = null;
              clearInterval(this.overlayInterval);
              this.overlayInterval = null;
            }
            this.render();
          }, stepMs);
        }, startDelay);
      }

      // Toggle auto-flip board based on current turn
      toggleAutoFlip() {
        this.autoFlipEnabled = !this.autoFlipEnabled;
        const btnFlipToggle = document.getElementById('btn-flip-toggle');
        if (btnFlipToggle) {
          btnFlipToggle.textContent = this.autoFlipEnabled ? '翻轉棋盤: 開' : '翻轉棋盤: 關';
          btnFlipToggle.classList.toggle('active', this.autoFlipEnabled);
        }
        this.render();
      }
// #endregion

// #region CELL 2: 點擊互動與走子邏輯
  handleClick(e) {
    if (this.isGameOver) return;

    // PvE: never accept input while the AI is thinking or on its turn, and
    // only ever let the human pick up their own pieces.
    const pve = this.isPvE();
    if (pve && (this._aiThinking || this.turn === this.aiColor)) return;

    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    // 根據當前執子方判定是否翻轉棋盤來計算點擊格子
    const isFlipped = this.autoFlipEnabled && (this.turn === BLACK);
    const cell = this.renderer.getCellFromPoint(x, y, isFlipped);
    if (!cell) return;

    const { row, col } = cell;
    const piece = this.board[row][col];
    // Hotseat: the side to move may move everything. PvE: the human only.
    const activeColor = pve ? this.humanColor : this.turn;

    if (this.selected) {
      if (this.selected.row === row && this.selected.col === col) {
        this.selected = null;
      } else if (piece && piece.startsWith(activeColor)) {
        this.selected = { row, col };
      } else if (isValidMoveStrict(this.board, this.selected.row, this.selected.col, row, col, this.turn)) {
        // makeMove() re-renders and queues the AI reply itself.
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

    this.checkGameState();
    this.render();
    this.renderMoveRecord();

    // Local PvE: hand the turn over to the AI whenever it is the AI's move.
    this.scheduleAIMoveIfNeeded();
  }

  // -----------------------------------------------------------------------
  // Local PvE (human vs AI) support
  // -----------------------------------------------------------------------
  isPvE() {
    return !!(this.aiColor && this.humanColor);
  }

  // Configure this controller as a local human-vs-AI game (called by main.js).
  configureAI({ aiColor = BLACK, humanColor = RED, difficulty = 'medium' } = {}) {
    this.cancelPendingAI();
    this.aiColor = aiColor === RED ? RED : BLACK;
    this.humanColor = this.aiColor === RED ? BLACK : RED;
    this.aiDifficulty = difficulty || 'medium';

    // The human always keeps their own side at the bottom of the screen, so
    // the hotseat auto-flip (which rotates after every move) must be off.
    this.autoFlipEnabled = false;
    this.selected = null;

    this.updateStatus();
    this.render();
    // If the AI owns the first move, it starts thinking right away.
    this.scheduleAIMoveIfNeeded();
  }

  // Configure this controller for local two-player hotseat play.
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
    this.updateStatus();
    this.render();
  }

  // Drop a queued AI reply (leaving the board, restart, undo, teardown, ...).
  cancelPendingAI() {
    if (this._aiTimer) {
      clearTimeout(this._aiTimer);
      this._aiTimer = null;
    }
    this._aiThinking = false;
  }

  // Queue the AI's reply when it is the AI's turn. The pending-timer guard is
  // what makes this safe to call from render()/status updates: otherwise the
  // overlay fade (which re-renders every few ms) would stack dozens of AI
  // moves on top of each other.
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

  // Compute and play one AI move. The search is time-boxed inside ai.js; the
  // setTimeout above lets the "AI 思考中…" status paint before the search
  // blocks the thread.
  aiMove() {
    this._aiThinking = false;
    if (!this.isPvE() || this.isGameOver) return;
    if (this.turn !== this.aiColor) return;

    let move = null;
    try {
      move = getAIMove(this.board, this.turn, this.aiDifficulty);
    } catch (err) {
      console.error('AI 走子計算失敗：', err);
    }

    if (!move || !move.from || !move.to) {
      // No legal reply — checkGameState() has already ended the game.
      this.updateStatus();
      return;
    }

    this.makeMove(move.from, move.to);
  }
// #endregion

// #region CELL 3: 狀態判定與畫面渲染
    checkGameState() {
    const checking = isInCheck(this.board, this.turn);
    const legalMoves = getAllLegalMoves(this.board, this.turn);

    if (legalMoves.length === 0) {
      this.isGameOver = true;
      // Winner color code is the OPPOSITE of the side to move (they have no moves).
      const winnerColor = this.turn === RED ? BLACK : RED;
      const winner = winnerColor === RED ? '紅方' : '黑方';
      // Delegate presentation/termination to a hook so online mode can also
      // persist the result and return players to the room.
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

  // Default (local / hotseat) terminal handling: just show the result overlay.
  // Online mode overrides this to also write the result to Firebase.
  onTerminal({ winnerColor, winner, reason, checking }) {
    // End of a local match: draw the eye to the restart button so the player
    // notices the game is over and can immediately start a rematch.
    this.setRestartAttention(true);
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

  setRestartAttention(on) {
    // 對局結束時讓「重開」按鈕發光脈動，吸引玩家注意
    const btn = document.getElementById('btn-restart');
    if (btn) btn.classList.toggle('restart-attention', !!on);
  }

  updateStatus(customMsg = null, type = null) {
    // Keep the name-bar turn marker in sync with every status change (normal
    // turn switch, check, or a finished game).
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

    // Render the traditional move record (pairs of Red/Black moves per row).
  // Auto-scrolls to the most recent ply.
  renderMoveRecord() {
    const list = document.getElementById('move-record-list');
    if (!list) return;
    const moves = Array.isArray(this.moves) ? this.moves : [];
    let html = '';
    for (let i = 0; i < moves.length; i += 2) {
      const no = (i / 2) + 1;
      const redMv = moves[i] || '';
      const blackMv = moves[i + 1] || '';
      html += `<div class="mv-row"><span class="mv-no">${no}.</span>`
            + `<span class="mv-red">${redMv}</span>`
            + `<span class="mv-black">${blackMv}</span></div>`;
    }
    list.innerHTML = html;
    list.scrollTop = list.scrollHeight;
  }

  // Copy the full move list (traditional notation) to the clipboard.
  copyMoves() {
    if (!this.moves || this.moves.length === 0) {
      showToast('目前沒有棋譜可複製。');
      return;
    }
    const text = this.moves.join(' ');
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(() => {
        showToast('棋譜已複製到剪貼簿。');
      }).catch(() => {
        this._copyFallback(text);
      });
    } else {
      this._copyFallback(text);
    }
  }

  // Fallback for browsers without Clipboard API support.
  _copyFallback(text) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'absolute';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
      showToast('棋譜已複製到剪貼簿。');
    } catch (err) {
      showToast('複製失敗，請手動選取棋譜文字。');
    }
    document.body.removeChild(textarea);
  }

  // Show the online player names bar and mark which side is "you".
  // redName/blackName are display strings; mySide is 'red'|'black'|'spectator'.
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

  // Make it obvious whose turn it is in the online name bar: the side on move
  // gets a "▶" marker + pulsing glow in its colour. Harmless in local mode
  // (the bar is hidden there, so the class toggle is invisible) and after the
  // game ends (both sides are cleared).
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
    
      // 當輪到黑方時自動將棋盤旋轉翻轉180度 (若啟用自動翻轉)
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
}

export function initChessGame() {
  return new GameController();
}
// #endregion
