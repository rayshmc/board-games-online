// Local Chinese Chess game controller (hotseat + human vs AI).
import { getInitialBoard, isValidMoveStrict, isInCheck, getAllLegalMoves, RED, BLACK } from './rules.js';
import { BoardRenderer } from './board.js';
import { sounds } from './audio.js';
import { moveToNotation } from './notation.js';
import { getAIMove, findBestMove } from './ai.js';
import { hashBoard, isThreefoldRepetitionHistory, countPositionOccurrences } from './repetition.js';
import { GameBase } from '../shared/game-base.js';
import { getRuleFlag } from '../shared/rule-flags.js';

export class GameController extends GameBase {
  constructor() {
    super();

    this.canvas = document.getElementById(this.getCanvasId());
    this.renderer = this.createRenderer(this.canvas);
    this.turnIndicator = document.getElementById(this.getTurnIndicatorId());
    this.turnIndicatorSub = document.getElementById('turn-indicator-sub');

    this.board = getInitialBoard();
    this.turn = RED;
    this.selected = null;
    this.lastMove = null;
    this.history = [];
    this.moves = [];            // list of notation strings, one per ply
    // Structured per-ply move records ({ color, givesCheck, from, to }) used
    // to attribute repetition blame (perpetual check → block the CHECKER,
    // never the forced defender). Kept in lock-step with this.history.
    this.moveLog = [];
    this.isGameOver = false;

    // Auto-flip board based on current turn (default: enabled for local play)
    this.autoFlipEnabled = true;

    // Local PvE (human vs AI) state. Both null => local two-player hotseat.
    this.aiColor = null;      // colour the AI plays ('r' | 'b')
    this.humanColor = null;   // colour the human plays
    this.aiDifficulty = 'medium';
    this._aiTimer = null;     // pending "AI is thinking" timeout id
    this._aiThinking = false;

    // Phase 3: AI search runs in a Web Worker when available so the board
    // stays interactive during "電腦思考中…". Falls back to the synchronous
    // main-thread search wherever workers are unavailable (GAS inline sandbox,
    // jsdom tests) or when the worker fails/times out.
    this._aiWorker = null;
    this._aiWorkerFailed = false;
    this._aiRequestId = 0;
    this._aiPending = null;   // { id, resolve, reject, timer }

    // Repetition modal keyboard focus state (focus trap / Escape handling)
    this._repetitionModalKeyHandler = null;
    this._repetitionModalPrevFocus = null;

    // Position history for repetition detection (threefold repetition rule)
    this.positionHistory = [];

    // 50-move rule counter (increments on non-capture/non-pawn moves, resets on captures/pawn moves)
    this.moveCount50 = 0;
    this.drawMoveLimit50 = 100; // 50 moves each side = 100 half-moves

    // Render-call guard counter: handleClick must always leave the board
    // rendered after resize() clears the canvas bitmap (prevents blank board
    // / edge-click flash). Incremented in render().
    this._renderCallCount = 0;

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

    // Every AI turn waits at least half a second, even if search is instant.
    const thinkDelay = 500;
    this._aiTimer = setTimeout(() => {
      this._aiTimer = null;
      this.aiMove();
    }, thinkDelay);
  }

  // ============================================================
  // AI WORKER (Phase 3) — off-thread search with sync fallback
  // ============================================================

  _getAiWorker() {
    if (this._aiWorkerFailed) return null;
    if (this._aiWorker) return this._aiWorker;
    if (typeof Worker === 'undefined') {
      this._aiWorkerFailed = true;
      return null;
    }
    try {
      const worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (event) => {
        const data = event.data || {};
        const pending = this._aiPending;
        if (!pending || data.id !== pending.id) return; // stale reply — drop
        this._clearAiPending();
        pending.resolve(data);
      };
      worker.onerror = (event) => {
        const pending = this._aiPending;
        this._aiWorkerFailed = true;
        this._destroyAiWorker();
        if (pending) {
          this._clearAiPending();
          pending.reject({ workerError: event && event.message ? event.message : 'worker error' });
        }
      };
      this._aiWorker = worker;
      return worker;
    } catch (err) {
      // Worker construction unavailable (GAS inline sandbox, old browsers).
      this._aiWorkerFailed = true;
      return null;
    }
  }

  _clearAiPending() {
    if (this._aiPending && this._aiPending.timer) {
      clearTimeout(this._aiPending.timer);
    }
    this._aiPending = null;
  }

  // Sends a search request to the worker; resolves with { move } / { error }.
  // A wedged worker (no reply within the timeout) is terminated and the
  // controller falls back to the synchronous search permanently.
  _requestWorkerMove(payload, timeoutMs) {
    const worker = this._getAiWorker();
    if (!worker) return Promise.reject({ workerUnavailable: true });
    const id = ++this._aiRequestId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const pending = this._aiPending;
        if (!pending || pending.id !== id) return; // stale timeout — ignore
        this._aiWorkerFailed = true;
        this._destroyAiWorker();
        reject({ timeout: true });
      }, timeoutMs);
      this._aiPending = { id, resolve, reject, timer };
      try {
        worker.postMessage({ id, ...payload });
      } catch (err) {
        // Synchronous clone/serialization failure: clear the pending request
        // and its timer before falling back to the main-thread search.
        this._aiWorkerFailed = true;
        this._destroyAiWorker();
        reject(err);
      }
    });
  }

  _destroyAiWorker() {
    this._clearAiPending();
    if (this._aiWorker) {
      try { this._aiWorker.terminate(); } catch (_) { /* already gone */ }
      this._aiWorker = null;
    }
  }

  // Compute the AI move: worker first, synchronous fallback on any failure
  // (unavailable / error / timeout). Cancellation propagates so aiMove can
  // return silently without triggering the fallback.
  async _computeAiMove() {
    const payload = {
      board: this.board.map((row) => row.slice()),
      color: this.turn,
      difficulty: this.aiDifficulty,
      history: this.positionHistory.slice(),
      // Repetition prevention: moves the search must not choose.
      bannedMoves: (this._pendingAiBans || []).slice()
    };
    const worker = this._getAiWorker();
    if (worker) {
      try {
        const result = await this._requestWorkerMove(payload, 6000);
        if (result && result.error) throw new Error(result.error);
        return result ? result.move : null;
      } catch (err) {
        if (err && err.cancelled) throw err;
        console.error('AI worker search failed, falling back to main thread:', err);
      }
    }
    return findBestMove(payload.board, payload.color, payload.difficulty, payload.history, {
      bannedMoves: payload.bannedMoves
    });
  }

  cancelPendingAI() {
    if (this._aiTimer) {
      clearTimeout(this._aiTimer);
      this._aiTimer = null;
    }
    if (this._aiPending) {
      const pending = this._aiPending;
      this._clearAiPending();
      pending.reject({ cancelled: true });
    }
    this._aiThinking = false;
  }

  async aiMove() {
    this._aiThinking = false;
    if (!this.isPvE() || this.isGameOver) return;
    if (this.turn !== this.aiColor) return;

    // Repetition prevention: the AI may not create a threefold repetition.
    // Threefold-causing legal moves are passed to the search as bannedMoves.
    // If EVERY legal move would repeat the position, the side with no other
    // moves takes the draw (rule: 沒有其他走法可用 → 和棋).
    const { legal, banned } = this._collectThreefoldBans();
    if (legal.length > 0 && banned.length === legal.length) {
      this.updateStatus();
      this._repetitionDrawAction();
      return;
    }
    this._pendingAiBans = banned;

    // Snapshot the position the search is computed for. The reply may arrive
    // hundreds of ms later (worker search); if the game was restarted, undone
    // or left PvE during that time, the reply is STALE and must be dropped.
    const searchBoard = this.board;
    const searchTurn = this.turn;

    let move = null;
    try {
      move = await this._computeAiMove();
    } catch (err) {
      if (err && err.cancelled) return;
      console.error('AI move calculation failed:', err);
    }
    this._pendingAiBans = null;

    // STATE RE-VALIDATION after the await: never apply a move computed for a
    // different board / turn / mode / finished game.
    if (!this.isPvE() || this.isGameOver) return;
    if (this.turn !== searchTurn || this.board !== searchBoard) return;

    // Defensive: a banned move must never be played even if a stale worker
    // reply or a search edge slipped through. Respect the attribution — a
    // forced reply to the opponent's perpetual check is allowed (the checker
    // is the offender), so it must never trigger the draw action.
    if (
      move && move.from && move.to &&
      this._wouldCauseThreefold(move.from, move.to) &&
      !this._isForcedCheckResponse(move.from, move.to)
    ) {
      this.updateStatus();
      this._repetitionDrawAction();
      return;
    }

    if (!move || !move.from || !move.to) {
      // AI has no legal moves: checkmated or stalemated. Delegate to
      // checkGameState() so the isGameOver flag and 絕殺！/和局！ overlay
      // are shown even though the AI never made a move.
      this.checkGameState();
      if (!this.isGameOver) {
        // The search failed (returned null or threw) on a NON-terminal
        // position — the AI still has legal moves but couldn't pick one.
        // Without this, the game freezes: it's still the AI's turn,
        // handleClick() blocks human input, and nothing reschedules the AI.
        // Reschedule so the AI retries instead of leaving the match stuck.
        this.scheduleAIMoveIfNeeded();
      }
      return;
    }

    this.makeMove(move.from, move.to);
  }

  // ============================================================
  // REPETITION PREVENTION (重複走子限制) — all Chinese Chess modes
  // A side may not create a threefold repetition: the move that would make
  // the resulting position its THIRD occurrence is blocked.
  //   - Other moves available  -> popup: 重複走子限制 ── 其他走法可用
  //   - No other moves at all  -> popup: 重複走子限制 ── 沒有其他走法可用 ── 和棋或認輸？
  //     (和棋 / 認輸 buttons; online routes through the existing draw-request
  //      and surrender buttons so both clients stay in sync)
  // Enforced in: local handleClick (hotseat + PvE human), PvE aiMove (banned
  // root moves), and online local makeMove (online-game-base guard hook).
  // The old threefold auto-draw in checkGameState stays as a safety net.
  // ============================================================

  // Would applying from->to make the resulting position (board + side to
  // move) occur a third time in the recorded position history?
  _wouldCauseThreefold(from, to) {
    const sim = this.board.map((row) => row.slice());
    sim[to.row][to.col] = sim[from.row][from.col];
    sim[from.row][from.col] = null;
    const nextTurn = this.turn === RED ? BLACK : RED;
    const newHash = hashBoard(sim, nextTurn);
    return countPositionOccurrences(this.positionHistory, newHash) + 1 >= 3;
  }

  // Repetition blame attribution (perpetual check):
  // Returns true when the candidate move would recreate a position a 3rd
  // time ONLY as a forced reply to the opponent's repeated checks — the
  // defender is responding, the CHECKING side is the offender. In that case
  // the defender's move must NOT be blocked: the checker's next repeating
  // check will be blocked instead (so an aggressor can never push the
  // defender into draw/resign by perpetual check).
  // Conservative: requires the structured moveLog to be in sync with history;
  // otherwise falls back to the normal (block the mover) behavior.
  _isForcedCheckResponse(from, to) {
    if (this.moveLog.length !== this.history.length) return false;

    // The candidate move itself must NOT give check (if both sides check,
    // the mover is also an aggressor — block).
    const sim = this.board.map((row) => row.slice());
    sim[to.row][to.col] = sim[from.row][from.col];
    sim[from.row][from.col] = null;
    const nextTurn = this.turn === RED ? BLACK : RED;
    if (isInCheck(sim, nextTurn)) return false;

    // Last previous occurrence of the resulting position.
    const newHash = hashBoard(sim, nextTurn);
    let lastPrev = -1;
    for (let i = 0; i < this.positionHistory.length; i++) {
      if (this.positionHistory[i] === newHash) lastPrev = i;
    }
    if (lastPrev < 0) return false;

    // Cycle moves = moveLog[lastPrev .. history.length-1]. Every opponent
    // move in the cycle must have been a check — that is what identifies
    // the opponent as the perpetual checker.
    const opponent = this.turn === RED ? BLACK : RED;
    let sawOpponentCheck = false;
    for (let p = lastPrev; p < this.history.length; p++) {
      const rec = this.moveLog[p];
      if (!rec) return false;
      if (rec.color === opponent) {
        if (!rec.givesCheck) return false;
        sawOpponentCheck = true;
      }
    }
    return sawOpponentCheck;
  }

  // Safety-net threefold draw check (checkGameState): skip the automatic draw
  // when the 3rd occurrence was just produced by the DEFENDER's forced reply
  // to the opponent's perpetual check (the checker must be blocked on their
  // next repeating check instead — the defender must never be drawn by force).
  _shouldSkipThreefoldDraw(currentHash) {
    if (this.moveLog.length !== this.history.length) return false;
    const occurrences = [];
    for (let i = 0; i < this.positionHistory.length; i++) {
      if (this.positionHistory[i] === currentHash) occurrences.push(i);
    }
    if (occurrences.length < 3) return false;
    const prevIdx = occurrences[occurrences.length - 2]; // start of the last cycle
    const n = this.history.length;
    const lastMoveRec = this.moveLog[n - 1];
    if (!lastMoveRec) return false;
    if (lastMoveRec.givesCheck) return false; // last mover also checked → aggressor, let the draw stand
    const checker = lastMoveRec.color === RED ? BLACK : RED;
    let sawCheckerMove = false;
    for (let p = prevIdx; p < n; p++) {
      const rec = this.moveLog[p];
      if (!rec) return false;
      if (rec.color === checker) {
        if (!rec.givesCheck) return false;
        sawCheckerMove = true;
      }
    }
    return sawCheckerMove;
  }

  // Returns null when the move is allowed; otherwise shows the popup and
  // returns { hasAlternatives }. Shared by every mode.
  checkRepetitionPrevention(from, to) {
    if (!getRuleFlag('chess', 'threefoldRepetition')) return null;
    if (!this._wouldCauseThreefold(from, to)) return null;
    // Forced response to the opponent's perpetual check → the defender is
    // allowed; the checker gets blocked on their next repeating check.
    if (this._isForcedCheckResponse(from, to)) return null;

    const legal = getAllLegalMoves(this.board, this.turn);
    const hasAlternatives = legal.some((m) => {
      if (m.from.row === from.row && m.from.col === from.col &&
          m.to.row === to.row && m.to.col === to.col) return false;
      return (
        !this._wouldCauseThreefold(m.from, m.to) ||
        this._isForcedCheckResponse(m.from, m.to)
      );
    });
    this._showRepetitionModal(hasAlternatives);
    return { hasAlternatives };
  }

  // All legal moves for the current side, split into normal and
  // threefold-causing (used as AI bannedMoves and for the no-alternatives test).
  _collectThreefoldBans() {
    if (!getRuleFlag('chess', 'threefoldRepetition')) return { legal: [], banned: [] };
    const legal = getAllLegalMoves(this.board, this.turn);
    // Same attribution as the human guard: a forced response to the
    // opponent's perpetual check is NOT banned (the checker is the offender).
    const banned = legal.filter(
      (m) => this._wouldCauseThreefold(m.from, m.to) && !this._isForcedCheckResponse(m.from, m.to)
    );
    return { legal, banned };
  }

  _showRepetitionModal(hasAlternatives) {
    const modal = document.getElementById('repetition-modal');
    const msg = document.getElementById('repetition-message');
    const btnDraw = document.getElementById('btn-repetition-draw');
    const btnResign = document.getElementById('btn-repetition-resign');
    const btnOk = document.getElementById('btn-repetition-ok');
    if (!modal) {
      // No DOM (headless/tests without modal markup): no alternatives means
      // the rule ends the game as a draw; otherwise the move is just blocked.
      if (!hasAlternatives) this._repetitionDrawAction();
      return;
    }
    this._hideRepetitionModal();
    this._repetitionModalPrevFocus = document.activeElement || null;
    if (msg) {
      msg.textContent = hasAlternatives
        ? '重複走子限制 ── 其他走法可用'
        : '重複走子限制 ── 沒有其他走法可用 ── 和棋或認輸？';
    }
    if (btnDraw) btnDraw.classList.toggle('hidden', hasAlternatives);
    if (btnResign) btnResign.classList.toggle('hidden', hasAlternatives);
    if (btnOk) btnOk.classList.toggle('hidden', !hasAlternatives);
    if (btnOk) btnOk.onclick = () => this._hideRepetitionModal();
    if (btnDraw) btnDraw.onclick = () => { this._hideRepetitionModal(); this._repetitionDrawAction(); };
    if (btnResign) btnResign.onclick = () => { this._hideRepetitionModal(); this._repetitionResignAction(); };

    // Keep keyboard focus inside the dialog while it is open. Type-A can be
    // dismissed with Escape; type-B requires an explicit 和棋/認輸 choice.
    const onKeyDown = (e) => {
      if (!e || modal.classList.contains('hidden')) return;
      if (e.key === 'Escape') {
        if (hasAlternatives) {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          this._hideRepetitionModal();
        }
        return;
      }
      if (e.key !== 'Tab') return;
      const buttons = [btnDraw, btnResign, btnOk].filter(
        (b) => b && !b.classList.contains('hidden') && typeof b.focus === 'function'
      );
      if (buttons.length === 0) return;
      const active = document.activeElement;
      const idx = buttons.indexOf(/** @type {any} */ (active));
      let target = null;
      if (e.shiftKey) {
        if (idx <= 0) target = buttons[buttons.length - 1];
      } else if (idx === -1 || idx === buttons.length - 1) {
        target = buttons[0];
      }
      if (target) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        try { target.focus(); } catch (_) { /* mock/non-focusable element */ }
      }
    };
    this._repetitionModalKeyHandler = onKeyDown;
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('keydown', onKeyDown);
    }

    const firstFocusable = hasAlternatives ? btnOk : btnDraw;
    if (firstFocusable && typeof firstFocusable.focus === 'function') {
      try { firstFocusable.focus(); } catch (_) { /* non-focusable mock */ }
    }
    modal.classList.remove('hidden');
  }

  _hideRepetitionModal() {
    if (this._repetitionModalKeyHandler) {
      if (typeof document.removeEventListener === 'function') {
        document.removeEventListener('keydown', this._repetitionModalKeyHandler);
      }
      this._repetitionModalKeyHandler = null;
    }
    const modal = document.getElementById('repetition-modal');
    if (modal) modal.classList.add('hidden');
    for (const id of ['btn-repetition-draw', 'btn-repetition-resign', 'btn-repetition-ok']) {
      const btn = document.getElementById(id);
      if (btn) btn.onclick = null;
    }
    const prev = /** @type {HTMLElement|null} */ (this._repetitionModalPrevFocus);
    this._repetitionModalPrevFocus = null;
    if (prev && typeof prev.focus === 'function') {
      try {
        if (typeof document.contains !== 'function' || document.contains(prev)) prev.focus();
      } catch (_) { /* element no longer focusable */ }
    }
  }

  _repetitionDrawAction() {
    // Online: reuse the existing draw-request flow (opponent must accept).
    const onlineDrawBtn = document.getElementById('btn-draw');
    if (onlineDrawBtn && !onlineDrawBtn.classList.contains('hidden')) {
      onlineDrawBtn.click();
      return;
    }
    if (this.isGameOver) return;
    this.cancelPendingAI();
    this.isGameOver = true;
    this.onTerminal({ winnerColor: null, winner: '和局', reason: 'repetition-prevention', checking: false });
  }

  _repetitionResignAction() {
    // Online: reuse the existing surrender flow so both clients stay in sync.
    const onlineSurrenderBtn = document.getElementById('btn-surrender');
    if (onlineSurrenderBtn && !onlineSurrenderBtn.classList.contains('hidden')) {
      onlineSurrenderBtn.click();
      return;
    }
    if (this.isGameOver) return;
    this.cancelPendingAI();
    this.isGameOver = true;
    const winnerColor = this.turn === RED ? BLACK : RED;
    this.onTerminal({
      winnerColor,
      winner: winnerColor === RED ? '紅方' : '黑方',
      reason: 'resign',
      checking: false
    });
  }

  // ============================================================
  // GAME LOGIC
  // ============================================================

  handleClick(e) {
    if (this.isGameOver) return;

    const pve = this.isPvE();
    if (pve && (this._aiThinking || this.turn === this.aiColor)) return;

    this.renderer.resize();

    // After resize() clears the canvas bitmap, handleClick MUST leave the
    // board rendered. Track render calls so any early-return path that skips
    // repainting is caught (board starts blank / edge-click flash).
    const renderCallsBefore = this._renderCallCount;

    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const isFlipped = this.autoFlipEnabled && (this.turn === BLACK);
    const cell = this.renderer.getCellFromPoint(x, y, isFlipped);
    if (!cell) {
      // Click outside the board (board edge): resize() cleared the canvas
      // bitmap, so re-render to repaint the board and avoid a blank screen.
      // CODE GUARD: this.render() MUST NOT be removed — without it, clicking
      // outside the board leaves a blank/black canvas until the next render.
      this.render();
      if (this._renderCallCount <= renderCallsBefore) {
        throw new Error(
          'Chinese Chess CODE GUARD: edge-click handleClick exited without rendering the board'
        );
      }
      return;
    }

    const { row, col } = cell;
    const piece = this.board[row][col];
    const activeColor = pve ? this.humanColor : this.turn;

    if (this.selected) {
      if (this.selected.row === row && this.selected.col === col) {
        this.selected = null;
      } else if (piece && piece.startsWith(activeColor)) {
        this.selected = { row, col };
      } else if (isValidMoveStrict(this.board, this.selected.row, this.selected.col, row, col, this.turn)) {
        // Repetition prevention: block a move that would create a threefold
        // repetition; the popup explains what (if anything) the player can do.
        if (this.checkRepetitionPrevention(this.selected, { row, col })) {
          this.selected = null;
          this.render();
          return;
        }
        this.makeMove(this.selected, { row, col });
        // makeMove() renders internally; guard that a render happened.
        if (this._renderCallCount <= renderCallsBefore) {
          throw new Error(
            'Chinese Chess CODE GUARD: makeMove handleClick path exited without rendering the board'
          );
        }
        return;
      }
    } else if (piece && piece.startsWith(activeColor)) {
      this.selected = { row, col };
    }

    this.render();
    // CODE GUARD: handleClick must always leave the board rendered after
    // resize() cleared the canvas bitmap. If this trips, a path returned
    // without repainting — restore the this.render() call to prevent the
    // blank-board / edge-click flash regression.
    if (this._renderCallCount <= renderCallsBefore) {
      throw new Error(
        'Chinese Chess CODE GUARD: handleClick exited without rendering the board'
      );
    }
  }

  makeMove(from, to) {
    this.history.push({
      board: JSON.parse(JSON.stringify(this.board)),
      turn: this.turn,
      lastMove: this.lastMove,
      moveCount50: this.moveCount50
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

    // 50-move rule: reset counter on capture or pawn move, otherwise increment
    const pieceType = piece ? piece[2] : null; // e.g., 'r', 'c', 'n', 'a', 'b', 'p', 'k'
    if (targetPiece || pieceType === 'p') {
      this.moveCount50 = 0;
    } else {
      this.moveCount50 = (this.moveCount50 || 0) + 1;
    }

    this.board[to.row][to.col] = piece;
    this.board[from.row][from.col] = null;

    this.lastMove = { from, to };
    this.selected = null;
    this.turn = this.turn === RED ? BLACK : RED;

    // Record the move for repetition blame attribution (mover colour and
    // whether the move gives check — from the resulting position).
    this.moveLog.push({
      color: piece[0],
      givesCheck: isInCheck(this.board, this.turn),
      from: { row: from.row, col: from.col },
      to: { row: to.row, col: to.col }
    });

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
    this._hideRepetitionModal();
    // PvE: one "undo" must take back the AI reply AND the player's own move,
    // otherwise the AI would instantly replay into the same position.
    const targetTurn = this.isPvE() ? this.humanColor : null;

    do {
      const lastState = this.history.pop();
      if (!lastState) break;
      this.board = lastState.board;
      this.turn = lastState.turn;
      this.lastMove = lastState.lastMove;
      // Restore 50-move rule counter
      if (typeof lastState.moveCount50 === 'number') {
        this.moveCount50 = lastState.moveCount50;
      }
      if (this.moves.length > 0) this.moves.pop();
      if (this.moveLog.length > 0) this.moveLog.pop();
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

    // Check for threefold repetition (draw) when the variant enables it.
    // Skip the auto-draw when the defender's forced reply to a perpetual
    // check produced the 3rd occurrence — the checker gets blocked instead.
    // (typeof guard: callers that stub a controller without the method,
    // e.g. unit tests, fall back to the normal draw.)
    if (getRuleFlag('chess', 'threefoldRepetition')) {
      const currentHash = hashBoard(this.board, this.turn);
      if (
        isThreefoldRepetitionHistory(this.positionHistory, currentHash) &&
        !(typeof this._shouldSkipThreefoldDraw === 'function' &&
          this._shouldSkipThreefoldDraw(currentHash))
      ) {
        this.isGameOver = true;
        this.onTerminal({ winnerColor: null, winner: '和局', reason: 'repetition', checking: false });
        return;
      }
    }

    // 50-move rule check (draw if 100 half-moves without capture or pawn move)
    if (getRuleFlag('chess', 'fiftyMoveRule') && this.moveCount50 >= this.drawMoveLimit50) {
      this.isGameOver = true;
      this.onTerminal({ winnerColor: null, winner: '和局', reason: 'fifty-move', checking: false });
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

    // Handle draw by 50-move rule
    if (reason === 'fifty-move') {
      const title = '和局！';
      const subtitle = '五十手規則 (無吃子/兵行 100 手)';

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

    // Handle draw from repetition prevention (no other move was available)
    if (reason === 'repetition-prevention') {
      const title = '和局！';
      const subtitle = '重複走子限制 (無其他走法可用)';
      if (this.isPvE()) {
        this.updateStatus('和局！', 'draw');
      } else {
        this.updateStatus(`和局！${subtitle}`, 'draw');
      }
      this.triggerOverlay(title, subtitle, { persist: true });
      sounds.playDraw();
      return;
    }

    // Handle resignation (from the repetition-prevention popup)
    if (reason === 'resign') {
      const title = '認輸！';
      if (this.isPvE()) {
        const humanWon = winnerColor === this.humanColor;
        this.updateStatus(humanWon ? '你贏了！' : 'AI 獲勝！', 'winner');
        this.triggerOverlay(title, humanWon ? '對手認輸' : '你已認輸', { persist: true });
        if (humanWon) sounds.playWin(); else sounds.playDraw();
        return;
      }
      this.updateStatus(`${title}${winner}獲勝！`, 'winner');
      this.triggerOverlay(title, `${winner}勝出`, { persist: true });
      sounds.playWin();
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
      if (humanWon) sounds.playWin(); else sounds.playDraw();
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
      this.turnIndicatorSub.textContent = '';
      return;
    }

    if (this.isPvE()) {
      const aiTurn = this._aiThinking || this.turn === this.aiColor;
      this.turnIndicator.className = this.turn === RED ? 'turn red' : 'turn black';
      if (aiTurn) {
        this.turnIndicator.textContent = '電腦思考中…';
        this.turnIndicatorSub.textContent = '(電腦正在計算走法，請稍候)';
      } else {
        this.turnIndicator.textContent = '輪到你了';
        this.turnIndicatorSub.textContent = '(請選擇您要移動的棋子)';
      }
      return;
    }

    if (this.turn === RED) {
      this.turnIndicator.className = 'turn red';
      this.turnIndicator.textContent = '紅方走棋';
      this.turnIndicatorSub.textContent = '(紅方請移動棋子)';
    } else {
      this.turnIndicator.className = 'turn black';
      this.turnIndicator.textContent = '黑方走棋';
      this.turnIndicatorSub.textContent = '(黑方請移動棋子)';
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
    this._renderCallCount = (this._renderCallCount || 0) + 1;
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
    this._hideRepetitionModal();
    this.positionHistory = [];
    this.moveLog = [];
    this.moveCount50 = 0;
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

    // Defensive: ensure a fresh PvE match isn't stained by a previous
    // game-over state if configureAI() is ever reused on an existing
    // controller (currently always called on a fresh GameController).
    this.isGameOver = false;
    this.clearOverlay();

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

  // Clean up modal state before base teardown (online wrappers call this via base.teardown)
  teardown() {
    this._hideRepetitionModal();
    super.teardown();
  }

  // Clean up audio context + AI worker on teardown
  cleanupAudio() {
    // Worker termination must happen on teardown so a discarded controller
    // (game switch / back to menu) never leaves a search thread running.
    this._destroyAiWorker();
    sounds.cleanup();
  }
}

export function initChessGame() {
  return new GameController();
}
// #endregion
