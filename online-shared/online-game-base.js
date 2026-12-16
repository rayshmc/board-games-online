// #region OnlineGameController base class (parameterized)
// Provides common functionality for online game controllers:
// - Firebase realtime sync
// - Request protocol (undo/restart/draw)
// - Shared result handling
// - Teardown with listener cleanup

import { getDatabase, ref, set, update, remove, get, onValue } from 'firebase/database';
import { getDb, getSession, getConfig } from './online-context.js';
import { normalizeBoard, normalizeHistory, normalizeMoves } from './firebase-normalizers.js';
import { showToast } from '../chinese-chess/toast.js'; // Shared toast (both games use same UI)
import { createChatWidgets } from './chat.js';

export function createOnlineGameBase(config) {
  const { 
    paths,
    seatLabels,
    initialBoardFn,
    initialTurn,
    checkGameStateFn,
    getWinCellsFn,
    bodyClassOnline,
    teardownOnlineGameHook,
    onOnlineGameEndedHook,
    validateMoveFn,
    domIds,
    colorCodes,
    makeMoveAdapter,
  } = config;

  // Resolve DOM IDs from config, with chess-compatible defaults
  const sideColumnId = domIds?.sideColumn || 'online-side-column';
  const spectatorListId = domIds?.spectatorList || 'live-spectator-list';
  const spectatorCountId = domIds?.spectatorCount || 'live-spectator-count';
  const chatMountId = domIds?.chatMount || 'live-chat-mount';

  // Color code per seat for turn validation
  const playerColorCodes = colorCodes || { PLAYER_1: 'r', PLAYER_2: 'b' };

  // Adapter to convert online makeMove(from, to) objects to base game's expected format
  const moveAdapter = makeMoveAdapter || ((from, to) => [from, to]);

  return class OnlineGameBase {
    constructor(BaseController, room, uid, playerRole) {
      // BaseController is the local game controller class (GameController or GomokuGame)
      // We create an instance and extend it
      this.base = new BaseController();
      
      // Copy base properties
      Object.assign(this, this.base);
      
      // Copy prototype methods from BaseController AND its ancestors (GameBase)
      // so renderPlayerNames, renderMoveRecord, updateStatus, triggerOverlay,
      // recordPosition, updatePlayerTurnHighlight, makeMove, checkGameState,
      // onTerminal, undo, restart, teardown, render, etc. exist on this instance.
      let proto = Object.getPrototypeOf(this.base);
      while (proto && proto !== Object.prototype) {
        for (const key of Object.getOwnPropertyNames(proto)) {
          if (key === 'constructor') continue;
          if (key in this) continue; // already set by instance or earlier prototype
          const desc = Object.getOwnPropertyDescriptor(proto, key);
          if (desc && typeof desc.value === 'function') {
            this[key] = desc.value.bind(this);
          } else if (desc && desc.get) {
            Object.defineProperty(this, key, {
              get: desc.get.bind(this),
              enumerable: true,
              configurable: true,
            });
          }
        }
        proto = Object.getPrototypeOf(proto);
      }
      
      this.roomId = (room && (room.roomId || room.id)) || null;
      this.userId = uid;

      if (!this.roomId) {
        console.error('initOnlineGame: roomId missing, cannot sync online game.');
      }

      // Determine role from room data
      if (room[seatLabels.PLAYER_1] && room[seatLabels.PLAYER_1].id === this.userId) {
        this.role = seatLabels.PLAYER_1;
      } else if (room[seatLabels.PLAYER_2] && room[seatLabels.PLAYER_2].id === this.userId) {
        this.role = seatLabels.PLAYER_2;
      } else {
        this.role = playerRole || 'spectator';
      }

      this.isFixedFlipped = (this.role === seatLabels.PLAYER_2);

      // Show spectator banner if watching
      const specBanner = document.getElementById('spectator-banner');
      if (specBanner) {
        if (this.role === 'spectator') {
          specBanner.textContent = '旁觀模式：您正在觀戰，無法走棋';
          specBanner.classList.remove('hidden');
        } else {
          specBanner.classList.add('hidden');
        }
      }

      // Show player name bar + move record panels (online only)
      const getPlayerName = (playerObj) => playerObj?.name ?? playerObj?.username ?? null;
      const player1Name = getPlayerName(room?.[seatLabels.PLAYER_1]);
      const player2Name = getPlayerName(room?.[seatLabels.PLAYER_2]);
      this.renderPlayerNames(player1Name, player2Name, this.role);
      this.renderMoveRecord();

      // Validate move function from config (defaults to always true)
      this.validateMove = validateMoveFn || ((board) => true);

      // Live spectator list + shared chat room beside the board
      this.initLiveSidePanels(room, player1Name, player2Name);

      this._finishTimer = null;

      // Force ensure DOM canvas exists
      this.canvas = document.getElementById(this.base.canvas?.id || 'game-board');

      // Remove the base controller's canvas listeners (added during its init()).
      // They call local handlers that don't write to Firebase.
      if (this.canvas) {
        if (this.base._onCanvasClick) {
          this.canvas.removeEventListener('click', this.base._onCanvasClick);
          this.base._onCanvasClick = null;
        }
        if (this.base._onCanvasMove) {
          this.canvas.removeEventListener('mousemove', this.base._onCanvasMove);
          this.base._onCanvasMove = null;
        }
      }

      // Attach online canvas click/move listeners
      this._onCanvasClick = (e) => this.handleClick(e);
      if (this.canvas) {
        this.canvas.addEventListener('click', this._onCanvasClick);
      }
      this._onCanvasMove = (e) => this.handleMove(e);
      if (this.canvas) {
        this.canvas.addEventListener('mousemove', this._onCanvasMove);
      }

      // Initial render to avoid blank screen
      this.render();

      // View may not have completed reflow yet, render again next frame
      requestAnimationFrame(() => this.render());
      setTimeout(() => this.render(), 60);

      // Bind realtime database sync
      this.initRealtimeSync();
      this.initOnlineActions();

      // Allow online.js to tear this controller down when returning to the room.
      window[teardownOnlineGameHook] = () => this.teardown();
    }

    initLiveSidePanels(room, player1Name, player2Name) {
      const column = document.getElementById(sideColumnId);
      if (column) column.classList.remove('hidden');

      const myName = (room && room.username)
        || (this.role === seatLabels.PLAYER_1 ? player1Name : null)
        || (this.role === seatLabels.PLAYER_2 ? player2Name : null)
        || '旁觀者';

      const { SpectatorList, ChatPanel } = createChatWidgets(config);
      this._spectatorList = new SpectatorList({
        roomId: this.roomId,
        userId: this.userId
      });
      this._spectatorList.mount({
        listEl: document.getElementById(spectatorListId),
        countEl: document.getElementById(spectatorCountId),
        emptyText: '目前沒有旁觀者',
        roomId: this.roomId
      });

      this._chatPanel = new ChatPanel({
        roomId: this.roomId,
        userId: this.userId,
        username: myName,
        role: this.role
      });
      this._chatPanel.mount(document.getElementById(chatMountId), this.roomId);
    }

    initRealtimeSync() {
      const db = getDb();
      const gameStateRef = ref(db, `${paths.rooms}/${this.roomId}/gameState`);
      this._unsubscribers = this._unsubscribers || [];

      const unsubState = onValue(gameStateRef, (snapshot) => {
        if (snapshot.exists()) {
          const state = snapshot.val();
          this.board = normalizeBoard(state.board);
          if (state.turn) this.turn = state.turn;
          this.lastMove = state.lastMove || null;
          this.moveCount = state.moveCount || 0;
          this._stateHistory = normalizeHistory(state.history);
          this.moves = normalizeMoves(state.moves);

          if (state.result) {
            this.applySharedResult(state.result);
          } else {
            checkGameStateFn(this);
          }
          this.renderMoveRecord();
          this.render();
        } else if (!this.stateWritten) {
          if (this.role === seatLabels.PLAYER_1 || this.role === 'host') {
            this.stateWritten = true;
            set(gameStateRef, {
              board: this.board,
              turn: this.turn,
              lastMove: null,
              moveCount: 0,
              history: [],
              moves: []
            }).catch(err => console.error('Initialize online board failed:', err));
          }
        }
      }, (err) => {
        console.error('Read online game state failed:', err);
      });
      this._unsubscribers.push(unsubState);

      this.initRequestWatcher();
    }

    makeMove(from, to) {
      const snapshot = {
        board: JSON.parse(JSON.stringify(this.board)),
        turn: this.turn,
        lastMove: this.lastMove || null,
        moveCount: this.moveCount || 0
      };
      const history = Array.isArray(this._stateHistory) ? this._stateHistory.slice() : [];
      history.push(snapshot);
      if (history.length > 60) history.shift();
      this._stateHistory = history;

      const [arg1, arg2] = moveAdapter(from, to);
      this.base.makeMove.call(this, arg1, arg2);

      this.moveCount = (this.moveCount || 0) + 1;

      const db = getDb();
      const gameStateRef = ref(db, `${paths.rooms}/${this.roomId}/gameState`);
      const payload = {
        board: JSON.parse(JSON.stringify(this.board)),
        turn: this.turn,
        lastMove: this.lastMove,
        moveCount: this.moveCount,
        history,
        moves: this.moves
      };
      if (this._pendingResult) {
        payload.result = this._pendingResult;
      }
      set(gameStateRef, payload);

      if (this._pendingResult && !this._resultRecorded) {
        this._resultRecorded = true;
        this.finishOnlineGame();
      }
    }

    writeResult(result) {
      const gameStateRef = ref(getDb(), `${paths.rooms}/${this.roomId}/gameState`);
      return update(gameStateRef, { result }).catch(err => console.error('Write game result failed:', err));
    }

    onTerminal({ winnerColor, winner, reason }) {
      if (this._resultRecorded) return;
      this.setRestartAttention(true);
      this._pendingResult = { winner: winnerColor, reason };
      let title = '絕殺！';
      if (reason === 'repetition' || reason === 'draw') {
        title = '和局！';
        this.updateStatus('和局！', 'winner');
        this.triggerOverlay('和局！', '三次重複局面', { persist: true });
      } else {
        this.updateStatus(`${reason === 'stalemate' ? '困斃' : '絕殺'}！${winner}獲勝！`, 'winner');
        this.triggerOverlay(reason === 'stalemate' ? '困斃！' : '絕殺！', `${winner}勝出`, { persist: true });
      }
      this._resultRecorded = true;
      this.isGameOver = true;
    }

    applySharedResult(result) {
      if (!result) return;
      const resultKey = typeof result === 'string' ? result : `${result.winner}:${result.reason}`;
      if (this._appliedResultKey === resultKey) {
        this.isGameOver = true;
        return;
      }
      if (this._finishScheduled) {
        this._appliedResultKey = resultKey;
        this._resultRecorded = true;
        this.isGameOver = true;
        return;
      }
      this._appliedResultKey = resultKey;
      this._resultRecorded = true;
      this.isGameOver = true;
      this.setRestartAttention(true);

      let title, subtitle;
      if (result === 'draw' || result.outcome === 'draw' || result.reason === 'draw' || result.reason === 'repetition') {
        title = '和棋';
        subtitle = '雙方同意';
        this.updateStatus('雙方和棋', 'winner');
      } else {
        const winnerColor = result.winner;
        const winner = winnerColor === 'r' ? '紅方' : (winnerColor === 'b' ? '黑方' : (winnerColor === 'w' ? '白方' : '玩家'));
        if (result.reason === 'resign') {
          title = '認輸';
        } else if (result.reason === 'stalemate') {
          title = '困斃！';
        } else if (result.reason === 'repetition') {
          title = '和局！';
        } else {
          title = '絕殺！';
        }
        subtitle = `${winner}勝出`;
        this.updateStatus(`${title} ${winner}獲勝！`, 'winner');
      }

      this.clearOverlay();
      this.overlayText = { title, subtitle };
      this.overlayAlpha = 1.0;
      // sounds.playWin() - handled by base
      this.render();
      this.finishOnlineGame();
    }

    finishOnlineGame() {
      if (this._finishScheduled) return;
      this._finishScheduled = true;
      this._finishTimer = setTimeout(() => {
        this._finishTimer = null;
        if (typeof window[onOnlineGameEndedHook] === 'function') {
          window[onOnlineGameEndedHook](this.roomId);
        } else if (typeof window.__returnToOnlineLobby === 'function') {
          window.__returnToOnlineLobby();
        }
      }, 10000);
    }

    teardown() {
      if (this._finishTimer) {
        clearTimeout(this._finishTimer);
        this._finishTimer = null;
      }
      if (this._unsubscribers) {
        this._unsubscribers.forEach(fn => { try { fn(); } catch (e) {} });
        this._unsubscribers = [];
      }
      ['btn-restart', 'btn-undo', 'btn-surrender', 'btn-draw'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.onclick = null;
      });

      if (this._chatPanel) {
        this._chatPanel.destroy();
        this._chatPanel = null;
      }
      if (this._spectatorList) {
        this._spectatorList.destroy();
        this._spectatorList = null;
      }
      const sideColumn = document.getElementById(sideColumnId);
      if (sideColumn) sideColumn.classList.add('hidden');

      this.base.teardown.call(this);
      this.clearOverlay();
    }

    initRequestWatcher() {
      const db = getDb();
      const requestRef = ref(db, `${paths.rooms}/${this.roomId}/request`);
      this._unsubscribers = this._unsubscribers || [];

      const unsubReq = onValue(requestRef, (snap) => {
        if (!snap.exists()) {
          this._requestShownFor = null;
          return;
        }
        const req = snap.val();
        if (!req || !req.type) return;

        const isMine = req.fromId === this.userId;

        if (isMine) {
          if (req.status === 'accepted') {
            showToast('對手同意了你的請求。');
          } else if (req.status === 'declined') {
            showToast('對手拒絕了你的請求。');
          }
          if (req.status && req.status !== 'pending') {
            this.scheduleRequestCleanup(req.ts);
          }
          return;
        }

        if (req.status !== 'pending') {
          this.scheduleRequestCleanup(req.ts);
          return;
        }
        if (this._requestShownFor === req.ts) return;
        this._requestShownFor = req.ts;
        this.showRequestPrompt(req);
      }, (err) => {
        console.error('Read opponent request failed:', err);
      });
      this._unsubscribers.push(unsubReq);
    }

    scheduleRequestCleanup(ts) {
      if (this._cleanupScheduledFor === ts) return;
      this._cleanupScheduledFor = ts;
      setTimeout(() => {
        const requestRef = ref(getDb(), `${paths.rooms}/${this.roomId}/request`);
        get(requestRef).then(snap => {
          const current = snap.val();
          if (current && current.ts === ts) {
            remove(requestRef).catch(() => {});
          }
        }).catch(() => {});
        this._requestShownFor = null;
        this._cleanupScheduledFor = null;
      }, 1500);
    }

    showRequestPrompt(req) {
      const modal = document.getElementById('request-modal');
      const titleEl = document.getElementById('request-title');
      const msgEl = document.getElementById('request-message');
      const btnAccept = document.getElementById('btn-request-accept');
      const btnDecline = document.getElementById('btn-request-decline');
      if (!modal || !btnAccept || !btnDecline) return;

      const labels = {
        undo: { title: '對手請求悔棋', msg: `${req.fromName || '對手'} 請求悔棋，是否同意？` },
        restart: { title: '對手請求重開', msg: `${req.fromName || '對手'} 請求重新開始本局，是否同意？` },
        draw: { title: '對手請求和棋', msg: `${req.fromName || '對手'} 請求和棋，是否同意？` }
      };
      const info = labels[req.type] || { title: '對手請求', msg: '對手向你發出了一個請求。' };
      if (titleEl) titleEl.textContent = info.title;
      if (msgEl) msgEl.textContent = info.msg;

      const freshAccept = btnAccept.cloneNode(true);
      const freshDecline = btnDecline.cloneNode(true);
      btnAccept.parentNode.replaceChild(freshAccept, btnAccept);
      btnDecline.parentNode.replaceChild(freshDecline, btnDecline);

      modal.classList.remove('hidden');

      const close = () => { modal.classList.add('hidden'); };

      freshAccept.onclick = () => {
        close();
        this.handleAcceptRequest(req);
      };
      freshDecline.onclick = () => {
        close();
        this.handleDeclineRequest(req);
      };
    }

    setRequestStatus(req, status) {
      const db = getDb();
      return update(ref(db, `${paths.rooms}/${this.roomId}/request`), {
        status,
        respondedBy: this.userId,
        respondedAt: Date.now()
      }).catch(err => console.error('Update request status failed:', err));
    }

    handleDeclineRequest(req) {
      this.setRequestStatus(req, 'declined');
    }

    handleAcceptRequest(req) {
      const db = getDb();
      const gameStateRef = ref(db, `${paths.rooms}/${this.roomId}/gameState`);

      if (req.type === 'undo') {
        get(gameStateRef).then(snap => {
          if (!snap.exists()) return;
          const state = snap.val();
          const history = normalizeHistory(state.history);

          const requesterColor = req.fromColor || (req.fromId === this.userId ? (this.role === seatLabels.PLAYER_1 ? 'r' : 'b') : null);

          if (history.length === 0) {
            this.setRequestStatus(req, 'declined');
            showToast('目前沒有可悔棋的紀錄。');
            return;
          }

          let restored = null;
          const working = history.slice();
          while (working.length > 0) {
            const candidate = working.pop();
            restored = candidate;
            if (!requesterColor || candidate.turn === requesterColor) {
              break;
            }
          }

          if (!restored) {
            this.setRequestStatus(req, 'declined');
            showToast('目前沒有可悔棋的紀錄。');
            return;
          }

          set(gameStateRef, {
            board: restored.board,
            turn: restored.turn,
            lastMove: restored.lastMove || null,
            moveCount: restored.moveCount || 0,
            history: working,
            moves: normalizeMoves(state.moves).slice(0, restored.moveCount || 0)
          }).then(() => this.setRequestStatus(req, 'accepted'))
            .catch(err => console.error('Undo apply failed:', err));
        }).catch(err => console.error('Read game state failed:', err));

      } else if (req.type === 'restart') {
        const fresh = initialBoardFn();
        set(gameStateRef, {
          board: fresh,
          turn: initialTurn,
          lastMove: null,
          moveCount: 0,
          history: [],
          moves: []
        }).then(() => this.setRequestStatus(req, 'accepted'))
          .catch(err => console.error('Restart apply failed:', err));

      } else if (req.type === 'draw') {
        get(gameStateRef).then(snap => {
          const state = snap.exists() ? snap.val() : {};
          set(gameStateRef, {
            board: state.board || this.board,
            turn: state.turn || this.turn,
            lastMove: state.lastMove || null,
            moveCount: state.moveCount || 0,
            moves: normalizeMoves(state.moves),
            result: 'draw'
          }).then(() => this.setRequestStatus(req, 'accepted'))
            .catch(err => console.error('Draw apply failed:', err));
        }).catch(err => console.error('Read game state failed:', err));
      }
    }

    sendRequest(type) {
      const db = getDb();
      const requestRef = ref(db, `${paths.rooms}/${this.roomId}/request`);
      set(requestRef, {
        type,
        fromId: this.userId,
        fromName: this.role === seatLabels.PLAYER_1 ? '紅方' : (this.role === seatLabels.PLAYER_2 ? '黑方' : '對手'),
        fromColor: this.role === seatLabels.PLAYER_1 ? 'r' : (this.role === seatLabels.PLAYER_2 ? 'b' : null),
        status: 'pending',
        ts: Date.now()
      }).catch(err => {
        console.error('Send request failed:', err);
        showToast('請求發送失敗，請確認 Firebase 寫入規則。');
      });
    }

    initOnlineActions() {
      const btnRestart = document.getElementById('btn-restart');
      const btnUndo = document.getElementById('btn-undo');
      const btnSurrender = document.getElementById('btn-surrender');
      const btnDraw = document.getElementById('btn-draw');

      const stripListeners = (el) => {
        if (!el) return null;
        const clone = el.cloneNode(true);
        el.parentNode.replaceChild(clone, el);
        return clone;
      };
      const restartEl = stripListeners(btnRestart);
      const undoEl = stripListeners(btnUndo);
      const surrenderEl = stripListeners(btnSurrender);

      [surrenderEl, btnDraw].forEach(el => {
        if (el) el.classList.remove('hidden');
      });

      if (this.role === 'spectator') {
        [surrenderEl, btnDraw].forEach(el => { if (el) el.classList.add('hidden'); });
        if (restartEl) restartEl.disabled = true;
        if (undoEl) undoEl.disabled = true;
        if (surrenderEl) surrenderEl.disabled = true;
        if (btnDraw) btnDraw.disabled = true;
        return;
      }

      if (restartEl) restartEl.onclick = () => {
        if (this.isGameOver) { showToast('本局已結束，即將回到對局桌。'); return; }
        if (confirm('確定要向對手發送「請求重開」嗎？')) {
          this.sendRequest('restart');
          showToast('已發送重開請求，等待對手確認…');
        }
      };

      if (undoEl) undoEl.onclick = () => {
        if (this.isGameOver) { showToast('本局已結束，無法悔棋。'); return; }
        if ((this.moveCount || 0) === 0) {
          showToast('目前沒有可以悔棋的紀錄！');
          return;
        }
        if (confirm('確定要向對手發送「請求悔棋」嗎？')) {
          this.sendRequest('undo');
          showToast('已發送悔棋請求，等待對手同意…');
        }
      };

      if (surrenderEl) surrenderEl.onclick = () => {
        if (this.isGameOver) { showToast('本局已結束。'); return; }
        if (confirm('確定要直接「認輸」放棄本局嗎？此動作無法復原。')) {
          const winnerColor = this.role === seatLabels.PLAYER_1
            ? playerColorCodes[seatLabels.PLAYER_2]
            : playerColorCodes[seatLabels.PLAYER_1];
          this._resultRecorded = true;
          this.isGameOver = true;
          this.writeResult({ winner: winnerColor, reason: 'resign' });
          this.finishOnlineGame();
        }
      };

      if (btnDraw) btnDraw.onclick = () => {
        if (this.isGameOver) { showToast('本局已結束。'); return; }
        if (confirm('確定要向對手發送「和棋」嗎？')) {
          this.sendRequest('draw');
          showToast('已發送和棋請求，等待對手回覆…');
        }
      };
    }

    handleClick(e) {
      if (this.isGameOver) return;
      if (this.role === 'spectator') return;

      const currentTurnColor = this.turn;
      const myColorCode = playerColorCodes[this.role];

      if (currentTurnColor !== myColorCode) {
        return;
      }

      this.renderer.resize();

      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      const cell = this.renderer.getCellFromPoint(x, y, this.isFixedFlipped);
      if (!cell) return;

      const { row, col } = cell;
      const piece = this.board[row][col];

      if (this.selected) {
        if (this.selected.row === row && this.selected.col === col) {
          this.selected = null;
        } else if (piece && piece.startsWith(myColorCode)) {
          this.selected = { row, col };
        } else if (this.validateMove(this.board, this.selected.row, this.selected.col, row, col, this.turn)) {
          this.makeMove(this.selected, { row, col });
        }
      } else if (piece && piece.startsWith(myColorCode)) {
        this.selected = { row, col };
      } else if (!piece) {
        // Gomoku-style: click on empty cell to place piece directly (no select-deselect needed)
        this.makeMove({ row, col }, { row, col });
      }

      this.render();
    }

    render() {
      if (!this.renderer) return;
      this.renderer.resize();
      // Base class handles rendering
      this.base.render.call(this);
    }
  };
}
// #endregion