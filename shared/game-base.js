// TYPE-DEBT: pre-existing checkJs errors (config/{}-typing, DOM casts) - tracked for cleanup; do not add new untyped code here.
// @ts-nocheck
// #region Shared Game Controller Base Class
// Common functionality for GameController (Chinese Chess), GomokuGame and
// Dou Dizhu. Game-specific logic is implemented via abstract methods and the
// undoGameSpecific()/resetGameSpecificState() hooks.

/** @type {ReturnType<typeof setTimeout> | null} */
let toastTimer = null;

export class GameBase {
  constructor() {
    this.autoFlipEnabled = true;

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
    this._onDownloadClick = null;

    // Pending first-frame handle so teardown can cancel a stale init frame
    this._initFrame = null;
  }

  // ============================================================
  // ABSTRACT METHODS (must be implemented by subclass)
  // ============================================================

  getCanvasId() {
    throw new Error('getCanvasId() must be implemented by subclass');
  }

  getTurnIndicatorId() {
    throw new Error('getTurnIndicatorId() must be implemented by subclass');
  }

  getMoveRecordListId() {
    throw new Error('getMoveRecordListId() must be implemented by subclass');
  }

  getCopyMovesButtonId() {
    throw new Error('getCopyMovesButtonId() must be implemented by subclass');
  }

  getDownloadMovesButtonId() {
    return `${this.getCopyMovesButtonId()}-download`;
  }

  getRestartButtonId() {
    throw new Error('getRestartButtonId() must be implemented by subclass');
  }

  getUndoButtonId() {
    throw new Error('getUndoButtonId() must be implemented by subclass');
  }

  // Return the flip toggle button element ID (or null if not applicable)
  getFlipToggleButtonId() {
    return null;
  }

  createRenderer(canvas) {
    throw new Error('createRenderer() must be implemented by subclass');
  }

  getInitialBoard() {
    throw new Error('getInitialBoard() must be implemented by subclass');
  }

  getStartingTurn() {
    throw new Error('getStartingTurn() must be implemented by subclass');
  }

  formatMove(move, index) {
    throw new Error('formatMove() must be implemented by subclass');
  }

  getMoveRecordRowHTML(moveNum, move1, move2) {
    throw new Error('getMoveRecordRowHTML() must be implemented by subclass');
  }

  updateTurnDisplay() {
    throw new Error('updateTurnDisplay() must be implemented by subclass');
  }

  isPvE() {
    return false;
  }

  getAIColor() {
    return null;
  }

  getHumanColor() {
    return null;
  }

  // Override in subclass if PvE supported
  scheduleAIMoveIfNeeded() {}

  // Override in subclass if PvE supported
  cancelPendingAI() {}

  handleClick(e) {
    throw new Error('handleClick() must be implemented by subclass');
  }

  // Optional override (hover preview)
  handleMove(e) {}

  makeMove(from, to) {
    throw new Error('makeMove() must be implemented by subclass');
  }

  checkGameState() {
    throw new Error('checkGameState() must be implemented by subclass');
  }

  onTerminal(result) {
    throw new Error('onTerminal() must be implemented by subclass');
  }

  render() {
    throw new Error('render() must be implemented by subclass');
  }

  // ============================================================
  // SHARED: Overlay & Animation Helpers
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
    this.cancelPendingOverlay();
    this.overlayText = { title, subtitle };
    this.overlayAlpha = 1;

    const startDelay = options.startDelay != null ? options.startDelay : 1600;
    const fadeDuration = options.fadeDuration != null ? options.fadeDuration : 900;
    const steps = options.steps != null ? options.steps : 30;
    const persist = !!options.persist;

    this.render();

    // Persistent overlays (win/draw screens) never fade out.
    if (persist) return;

    const intervalMs = Math.max(16, Math.round(fadeDuration / steps));
    const fadeStep = 1 / steps;
    this.overlayStartTimeout = setTimeout(() => {
      this.overlayInterval = setInterval(() => {
        this.overlayAlpha -= fadeStep;
        if (this.overlayAlpha <= 0) {
          this.overlayAlpha = 0;
          this.overlayText = null;
          clearInterval(this.overlayInterval);
          this.overlayInterval = null;
        }
        this.render();
      }, intervalMs);
    }, startDelay);
  }

  setRestartAttention(enabled) {
    const btnRestart = document.getElementById(this.getRestartButtonId());
    if (btnRestart) btnRestart.classList.toggle('restart-attention', !!enabled);
  }

  // ============================================================
  // SHARED: Move Record & Copy
  // ============================================================

  renderMoveRecord() {
    const list = document.getElementById(this.getMoveRecordListId());
    const btnCopy = document.getElementById(this.getCopyMovesButtonId());
    const btnDownload = document.getElementById(this.getDownloadMovesButtonId());
    if (!list || !btnCopy) return;

    const moves = Array.isArray(this.moves) ? this.moves : [];
    if (moves.length > 0) {
      btnCopy.classList.remove('hidden');
    } else {
      btnCopy.classList.add('hidden');
    }
    if (btnDownload) btnDownload.classList.toggle('hidden', moves.length === 0);

    let html = '';
    for (let i = 0; i < moves.length; i += 2) {
      const moveNum = i / 2 + 1;
      const move1 = moves[i] || '';
      const move2 = moves[i + 1] || '';
      html += this.getMoveRecordRowHTML(moveNum, move1, move2);
    }
    list.innerHTML = html;
    list.scrollTop = list.scrollHeight;
  }

  getMoveRecordText() {
    let text = '';
    const moves = Array.isArray(this.moves) ? this.moves : [];
    for (let i = 0; i < moves.length; i += 2) {
      const moveNum = i / 2 + 1;
      const move1 = moves[i] || '';
      const move2 = moves[i + 1] ? ` ${moves[i + 1]}` : '';
      text += `${moveNum}. ${move1}${move2}\n`;
    }
    return text;
  }

  downloadMoves() {
    const text = this.getMoveRecordText();
    if (!text) {
      this.showToast('目前沒有棋譜可下載。');
      return;
    }
    const anchor = document.createElement('a');
    let url;
    try {
      url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      anchor.href = url;
      const timestamp = new Date().toISOString().replaceAll(':', '-');
      anchor.download = `${this.getCanvasId()}-record-${timestamp}.txt`;
      document.body.appendChild(anchor);
      anchor.click();
      this.showToast('已送出棋譜下載，請查看瀏覽器下載項目。');
    } catch {
      this.showToast('瀏覽器無法下載，請手動選取棋譜文字另存。');
    } finally {
      anchor.remove();
      // Let the browser consume the URL before releasing it; no controller state retained.
      if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  copyMoves() {
    const text = this.getMoveRecordText();
    if (!text) {
      this.showToast('目前沒有棋譜可複製。');
      return;
    }

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text)
        .then(() => this.showToast('棋譜已複製到剪貼簿。'))
        .catch(() => this._copyFallback(text));
    } else {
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
      const copied = document.execCommand('copy');
      this.showToast(copied ? '棋譜已複製到剪貼簿。' : '複製失敗，可下載棋譜，或手動選取文字。');
    } catch {
      this.showToast('複製失敗，可下載棋譜，或手動選取文字。');
    }
    document.body.removeChild(textarea);
  }

  // ============================================================
  // SHARED: Toast Notifications
  // ============================================================

  showToast(message, durationMs = 2600) {
    let toastHost = document.getElementById('game-toast');
    if (!toastHost) {
      toastHost = document.createElement('div');
      toastHost.id = 'game-toast';
      toastHost.className = 'game-toast';
      document.body.appendChild(toastHost);
    }
    toastHost.textContent = message;
    toastHost.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastHost.classList.remove('show'), durationMs);
  }

  // ============================================================
  // SHARED: Turn Highlight & Player Names
  // ============================================================

  updatePlayerTurnHighlight(player1Id, player2Id, turnValue, player1TurnValue, player2TurnValue) {
    const player1El = document.getElementById(player1Id);
    const player2El = document.getElementById(player2Id);
    if (!player1El || !player2El) return;
    const active = this.isGameOver ? null : this.turn;
    player1El.classList.toggle('turn-active', active === player1TurnValue);
    player2El.classList.toggle('turn-active', active === player2TurnValue);
  }

  // Default implementation - override in subclass
  renderPlayerNames(player1Name, player2Name, currentRole) {}

  // ============================================================
  // SHARED: Initialization & Teardown
  // ============================================================

  init() {
    // Bind event listeners
    this._onResize = () => this.render();
    this._onCanvasClick = (e) => this.handleClick(e);
    this._onCanvasMove = (e) => this.handleMove(e);

    let initialized = false;
    try {
      window.addEventListener('resize', this._onResize);
      if (this.canvas) {
        this.canvas.addEventListener('click', this._onCanvasClick);
        this.canvas.addEventListener('mousemove', this._onCanvasMove);
      }

      this.attachLocalActionHandlers();

      // Reset turn indicator
      this.updateTurnDisplay();

      // Paint the board immediately so it never starts blank. Previously the
      // first resize/render was deferred to a requestAnimationFrame, which left
      // a visible blank board for at least one frame (longer if the canvas had
      // no layout size yet). Render synchronously here.
      //
      // We still schedule exactly one deferred frame so that a racing teardown
      // (e.g. quick mode switch) can cancel it before it touches a cleared
      // renderer. That deferred frame is a no-op once the board has been
      // painted, so it never re-renders over a valid board or touches a null
      // renderer after teardown.
      this._initiallyPainted = false;
      if (this.renderer) {
        this.renderer.resize();
        this.render();
        this._initiallyPainted = true;
      }

      this._initFrame = requestAnimationFrame(() => {
        this._initFrame = null;
        if (!this._initiallyPainted && this.renderer) {
          this.renderer.resize();
          this.render();
          this._initiallyPainted = true;
        }
      });
      initialized = true;
    } finally {
      // If initialization failed, clean up any listeners we added
      if (!initialized) {
        if (this._onResize) {
          window.removeEventListener('resize', this._onResize);
        }
        if (this.canvas) {
          if (this._onCanvasClick) {
            this.canvas.removeEventListener('click', this._onCanvasClick);
          }
          if (this._onCanvasMove) {
            this.canvas.removeEventListener('mousemove', this._onCanvasMove);
          }
        }
      }
    }
  }

  attachLocalActionHandlers() {
    const btnRestart = document.getElementById(this.getRestartButtonId());
    const btnUndo = document.getElementById(this.getUndoButtonId());
    const btnFlipToggle = this.getFlipToggleButtonId() ? document.getElementById(this.getFlipToggleButtonId()) : null;
    const btnCopy = document.getElementById(this.getCopyMovesButtonId());
    const btnDownload = document.getElementById(this.getDownloadMovesButtonId());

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
    if (btnDownload) {
      this._onDownloadClick = () => this.downloadMoves();
      btnDownload.addEventListener('click', this._onDownloadClick);
    }
  }

  teardown() {
    this.cancelPendingAI();
    this.cancelPendingOverlay();
    this.setRestartAttention(false);

    // Cancel a deferred first render that has not run yet
    if (this._initFrame !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this._initFrame);
      }
      this._initFrame = null;
    }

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
    const btnDownload = document.getElementById(this.getDownloadMovesButtonId());

    if (btnRestart && this._onRestartClick) btnRestart.removeEventListener('click', this._onRestartClick);
    if (btnUndo && this._onUndoClick) btnUndo.removeEventListener('click', this._onUndoClick);
    if (btnFlipToggle && this._onFlipToggleClick) btnFlipToggle.removeEventListener('click', this._onFlipToggleClick);
    if (btnCopy && this._onCopyClick) btnCopy.removeEventListener('click', this._onCopyClick);
    if (btnDownload && this._onDownloadClick) btnDownload.removeEventListener('click', this._onDownloadClick);

    this._onRestartClick = null;
    this._onUndoClick = null;
    this._onFlipToggleClick = null;
    this._onCopyClick = null;
    this._onDownloadClick = null;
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

    this.cleanupAudio();
    this.cleanupOnlineState();
  }

  // Override in online controllers to clean up online-specific state
  cleanupOnlineState() {}

  // Override in subclasses to clean up audio (e.g., sounds.cleanup())
  cleanupAudio() {}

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

    this.resetGameSpecificState();
    this.clearOverlay();
    this.updateTurnDisplay();
    this.render();
    this.renderMoveRecord();
    this.scheduleAIMoveIfNeeded();
  }

  // Override in subclasses to reset game-specific state on restart
  resetGameSpecificState() {}

  // ============================================================
  // SHARED: Undo Move
  // ============================================================

  undo() {
    if (this.history.length === 0) return;
    this.cancelPendingAI();
    this.cancelPendingOverlay();
    this.setRestartAttention(false);
    this.undoGameSpecific();
  }

  // Default undo: restore the board snapshot pushed by the subclass.
  // Subclasses with a different history shape must override this.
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
  // SHARED: Board Flip Toggle
  // ============================================================

  toggleAutoFlip() {
    this.autoFlipEnabled = !this.autoFlipEnabled;
    const btnFlipToggle = this.getFlipToggleButtonId()
      ? document.getElementById(this.getFlipToggleButtonId())
      : null;
    if (btnFlipToggle) {
      btnFlipToggle.textContent = this.autoFlipEnabled ? '翻轉棋盤: 開' : '翻轉棋盤: 關';
      btnFlipToggle.classList.toggle('active', this.autoFlipEnabled);
    }
    this.render();
  }
}
// #endregion
