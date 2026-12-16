// #region Shared Game Controller Base Class
// Common functionality for GameController (Chinese Chess) and GomokuGame
// Game-specific logic is implemented via abstract methods

export class GameBase {
  constructor() {
    // Overlay state for win/draw animations
    this.overlayText = null;
    this.overlayAlpha = 0;
    this.overlayStartTimeout = null;
    this.overlayInterval = null;

    // Common game state (set by subclasses)
    this.canvas = null;
    this.renderer = null;
    this.turnIndicator = null;
    this.board = null;
    this.turn = null;
    this.selected = null;
    this.lastMove = null;
    this.history = [];
    this.moves = [];
    this.isGameOver = false;

    // Bound listener references for teardown
    this._onResize = null;
    this._onCanvasClick = null;
    this._onCanvasMove = null;
    this._onRestartClick = null;
    this._onUndoClick = null;
    this._onFlipToggleClick = null;
    this._onCopyClick = null;
  }

  // ============================================================
  // ABSTRACT METHODS (must be implemented by subclass)
  // ============================================================

  // Return the canvas element ID
  getCanvasId() {
    throw new Error('getCanvasId() must be implemented by subclass');
  }

  // Return the turn indicator element ID
  getTurnIndicatorId() {
    throw new Error('getTurnIndicatorId() must be implemented by subclass');
  }

  // Return the move record list element ID
  getMoveRecordListId() {
    throw new Error('getMoveRecordListId() must be implemented by subclass');
  }

  // Return the copy moves button element ID
  getCopyMovesButtonId() {
    throw new Error('getCopyMovesButtonId() must be implemented by subclass');
  }

  // Return the restart button element ID
  getRestartButtonId() {
    throw new Error('getRestartButtonId() must be implemented by subclass');
  }

  // Return the undo button element ID
  getUndoButtonId() {
    throw new Error('getUndoButtonId() must be implemented by subclass');
  }

  // Return the flip toggle button element ID (or null if not applicable)
  getFlipToggleButtonId() {
    return null;
  }

  // Return the renderer instance
  createRenderer(canvas) {
    throw new Error('createRenderer() must be implemented by subclass');
  }

  // Get initial board state
  getInitialBoard() {
    throw new Error('getInitialBoard() must be implemented by subclass');
  }

  // Get starting turn
  getStartingTurn() {
    throw new Error('getStartingTurn() must be implemented by subclass');
  }

  // Format a single move for display
  formatMove(move, index) {
    throw new Error('formatMove() must be implemented by subclass');
  }

  // Get move record row HTML (pair of moves)
  getMoveRecordRowHTML(moveNum, move1, move2) {
    throw new Error('getMoveRecordRowHTML() must be implemented by subclass');
  }

  // Update status bar with current turn
  updateTurnDisplay() {
    throw new Error('updateTurnDisplay() must be implemented by subclass');
  }

  // Check if in PvE mode
  isPvE() {
    return false;
  }

  // Get AI color (for PvE)
  getAIColor() {
    return null;
  }

  // Get human color (for PvE)
  getHumanColor() {
    return null;
  }

  // Schedule AI move if needed (for PvE)
  scheduleAIMoveIfNeeded() {
    // Override in subclass if PvE supported
  }

  // Cancel pending AI move
  cancelPendingAI() {
    // Override in subclass if PvE supported
  }

  // Handle canvas click (game-specific logic)
  handleClick(e) {
    throw new Error('handleClick() must be implemented by subclass');
  }

  // Handle canvas mousemove (for hover preview, optional)
  handleMove(e) {
    // Optional override
  }

  // Make a move (game-specific)
  makeMove(from, to) {
    throw new Error('makeMove() must be implemented by subclass');
  }

  // Check game state after move (win/draw)
  checkGameState() {
    throw new Error('checkGameState() must be implemented by subclass');
  }

  // Handle terminal state (win/draw)
  onTerminal(result) {
    throw new Error('onTerminal() must be implemented by subclass');
  }

  // Render the board
  render() {
    throw new Error('render() must be implemented by subclass');
  }

  // ============================================================
  // SHARED: Overlay Animation System
  // ============================================================

  cancelPendingOverlay() {
    if (this.overlayStartTimeout) {
      clearTimeout(this.overlayStartTimeout);
      this.overlayStartTimeout = null;
    }
    if (this.overlayInterval) {
      clearInterval(this.overlayInterval);
      this.overlayInterval = null;
    }
  }

  clearOverlay() {
    this.cancelPendingOverlay();
    this.overlayText = null;
    this.overlayAlpha = 0;
  }

  triggerOverlay(title, subtitle = null, options = {}) {
    // Options:
    //   startDelay (ms)  – how long text stays fully visible before fading
    //   fadeDuration (ms)– how long the fade-out takes
    //   steps (int)      – number of fade steps (smoothness)
    //   persist (bool)   – if true, never fade (e.g., final result)
    this.cancelPendingOverlay();
    this.overlayText = { title, subtitle };
    this.overlayAlpha = 1.0;

    const startDelay = options.startDelay != null ? options.startDelay : 1600;
    const fadeDuration = options.fadeDuration != null ? options.fadeDuration : 900;
    const steps = options.steps != null ? options.steps : 30;
    const persist = !!options.persist;

    // Draw the fully-opaque overlay immediately
    this.render();

    if (persist) {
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

  // ============================================================
  // SHARED: Restart Button Attention
  // ============================================================

  setRestartAttention(on) {
    const btn = document.getElementById(this.getRestartButtonId());
    if (btn) btn.classList.toggle('restart-attention', !!on);
  }

  // ============================================================
  // SHARED: Move Record Rendering
  // ============================================================

  renderMoveRecord() {
    const list = document.getElementById(this.getMoveRecordListId());
    const copyBtn = document.getElementById(this.getCopyMovesButtonId());
    if (!list || !copyBtn) return;

    const moves = Array.isArray(this.moves) ? this.moves : [];

    // Show copy button only when there are moves
    if (moves.length > 0) {
      copyBtn.classList.remove('hidden');
    } else {
      copyBtn.classList.add('hidden');
    }

    let html = '';
    for (let i = 0; i < moves.length; i += 2) {
      const moveNum = (i / 2) + 1;
      const move1 = moves[i] || '';
      const move2 = moves[i + 1] || '';
      html += this.getMoveRecordRowHTML(moveNum, move1, move2);
    }
    list.innerHTML = html;
    list.scrollTop = list.scrollHeight;
  }

  // ============================================================
  // SHARED: Copy Moves to Clipboard
  // ============================================================

  copyMoves() {
    if (!this.moves || this.moves.length === 0) {
      this.showToast('目前沒有棋譜可複製。');
      return;
    }

    // Format: one line per round with move numbers
    let text = '';
    for (let i = 0; i < this.moves.length; i += 2) {
      const moveNum = (i / 2) + 1;
      const move1 = this.moves[i] || '';
      const move2 = this.moves[i + 1] ? ` ${this.moves[i + 1]}` : '';
      text += `${moveNum}. ${move1}${move2}\n`;
    }

    // Try modern Clipboard API
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(() => {
        this.showToast('棋譜已複製到剪貼簿。');
      }).catch(() => this._copyFallback(text));
    } else {
      // Fallback: use legacy execCommand API
      this._copyFallback(text);
    }
  }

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
      this.showToast('棋譜已複製到剪貼簿。');
    } catch (err) {
      this.showToast('複製失敗，請手動選取棋譜文字。');
    }
    document.body.removeChild(textarea);
  }

  // Toast notification (can be overridden)
  showToast(message, durationMs = 2600) {
    let host = document.getElementById('game-toast');
    if (!host) {
      host = document.createElement('div');
      host.id = 'game-toast';
      host.className = 'game-toast';
      document.body.appendChild(host);
    }
    host.textContent = message;
    host.classList.add('show');
    if (this.showToast._timer) clearTimeout(this.showToast._timer);
    this.showToast._timer = setTimeout(() => host.classList.remove('show'), durationMs);
  }

  // ============================================================
  // SHARED: Turn Highlight in Name Bar
  // ============================================================

  updatePlayerTurnHighlight(player1Id, player2Id, turnValue, player1TurnValue, player2TurnValue) {
    const player1El = document.getElementById(player1Id);
    const player2El = document.getElementById(player2Id);
    if (!player1El || !player2El) return;
    const active = this.isGameOver ? null : this.turn;
    player1El.classList.toggle('turn-active', active === player1TurnValue);
    player2El.classList.toggle('turn-active', active === player2TurnValue);
  }

  // ============================================================
  // SHARED: Initialization & Teardown
  // ============================================================

  init() {
    // Bind event listeners
    this._onResize = () => this.render();
    this._onCanvasClick = (e) => this.handleClick(e);
    this._onCanvasMove = (e) => this.handleMove(e);

    window.addEventListener('resize', this._onResize);
    if (this.canvas) {
      this.canvas.addEventListener('click', this._onCanvasClick);
      this.canvas.addEventListener('mousemove', this._onCanvasMove);
    }

    this.attachLocalActionHandlers();

    // Reset turn indicator
    this.updateTurnDisplay();

    // Defer first render
    requestAnimationFrame(() => {
      this.renderer.resize();
      this.render();
    });
  }

  attachLocalActionHandlers() {
    const btnRestart = document.getElementById(this.getRestartButtonId());
    const btnUndo = document.getElementById(this.getUndoButtonId());
    const btnFlipToggle = this.getFlipToggleButtonId() ? document.getElementById(this.getFlipToggleButtonId()) : null;
    const btnCopy = document.getElementById(this.getCopyMovesButtonId());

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
    if (btnCopy) {
      this._onCopyClick = () => this.copyMoves();
      btnCopy.addEventListener('click', this._onCopyClick);
    }
  }

  teardown() {
    this.cancelPendingAI();
    this.cancelPendingOverlay();
    this.setRestartAttention(false);

    if (this._onResize) window.removeEventListener('resize', this._onResize);
    if (this.canvas && this._onCanvasClick) {
      this.canvas.removeEventListener('click', this._onCanvasClick);
    }
    if (this.canvas && this._onCanvasMove) {
      this.canvas.removeEventListener('mousemove', this._onCanvasMove);
    }

    const btnRestart = document.getElementById(this.getRestartButtonId());
    const btnUndo = document.getElementById(this.getUndoButtonId());
    const btnFlipToggle = this.getFlipToggleButtonId() ? document.getElementById(this.getFlipToggleButtonId()) : null;
    const btnCopy = document.getElementById(this.getCopyMovesButtonId());

    if (btnRestart && this._onRestartClick) btnRestart.removeEventListener('click', this._onRestartClick);
    if (btnUndo && this._onUndoClick) btnUndo.removeEventListener('click', this._onUndoClick);
    if (btnFlipToggle && this._onFlipToggleClick) btnFlipToggle.removeEventListener('click', this._onFlipToggleClick);
    if (btnCopy && this._onCopyClick) btnCopy.removeEventListener('click', this._onCopyClick);

    this._onRestartClick = null;
    this._onUndoClick = null;
    this._onFlipToggleClick = null;
    this._onCopyClick = null;
    this._onCanvasClick = null;
    this._onCanvasMove = null;
    this._onResize = null;

    if (this.renderer && typeof this.renderer.destroy === 'function') {
      this.renderer.destroy();
    }
    // Clear moves and re-render to clear the move record UI
    this.moves = [];
    this.renderMoveRecord();
    // Null out references to help GC
    this.renderer = null;
    this.canvas = null;
  }

  // ============================================================
  // SHARED: Restart Game
  // ============================================================

  restart() {
    this.cancelPendingAI();
    this.cancelPendingOverlay();
    this.setRestartAttention(false);

    this.board = this.getInitialBoard();
    this.turn = this.getStartingTurn();
    this.selected = null;
    this.lastMove = null;
    this.history = [];
    this.moves = [];
    this.isGameOver = false;

    // Reset game-specific state (override in subclass)
    this.resetGameSpecificState();

    this.clearOverlay();
    this.updateTurnDisplay();
    this.render();
    this.renderMoveRecord();

    // PvE: if AI owns first move, start thinking
    this.scheduleAIMoveIfNeeded();
  }

  // Override in subclass to reset game-specific state
  resetGameSpecificState() {
    // Default: nothing
  }

  // ============================================================
  // SHARED: Undo Move
  // ============================================================

  undo() {
    if (this.history.length === 0) return;
    this.cancelPendingAI();
    this.cancelPendingOverlay();
    this.setRestartAttention(false);

    // Default implementation - override in subclass for game-specific logic
    this.undoGameSpecific();
  }

  // Override in subclass for game-specific undo logic
  undoGameSpecific() {
    const lastState = this.history.pop();
    if (!lastState) return;
    this.board = lastState.board;
    this.turn = lastState.turn;
    this.lastMove = lastState.lastMove;
    if (this.moves.length > 0) this.moves.pop();
    this.selected = null;
    this.isGameOver = false;
    this.clearOverlay();
    this.updateTurnDisplay();
    this.render();
    this.renderMoveRecord();
  }

  // ============================================================
  // SHARED: Auto-flip Toggle (Chinese Chess only)
  // ============================================================

  autoFlipEnabled = true;

  toggleAutoFlip() {
    this.autoFlipEnabled = !this.autoFlipEnabled;
    const btnFlipToggle = this.getFlipToggleButtonId() ? document.getElementById(this.getFlipToggleButtonId()) : null;
    if (btnFlipToggle) {
      btnFlipToggle.textContent = this.autoFlipEnabled ? '翻轉棋盤: 開' : '翻轉棋盤: 關';
      btnFlipToggle.classList.toggle('active', this.autoFlipEnabled);
    }
    this.render();
  }
}
// #endregion