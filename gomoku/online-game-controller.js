// Online Gomoku game controller (Firebase realtime match).
// Mirrors chinese-chess/online-game-controller.js but for Gomoku rules.
import { getDatabase, ref, set, update, remove, get, onValue } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";
import { getInitialBoard, makeMove, undoMove, checkWin, isBoardFull, BLACK, WHITE, BOARD_SIZE } from './configurable-rules.js';
import { sounds } from './audio.js';
import { ChatPanel, SpectatorList } from './chat.js';
import { GomokuGame, showToast } from './game-controller.js';
import { normalizeBoard, normalizeHistory, normalizeMoves } from './firebase-normalizers.js';
import { GOMOKU_ROOMS_ROOT } from './online-context.js';

export function initOnlineGomokuGame(roomData, userId, role) {
  class OnlineGomokuGame extends GomokuGame {
    constructor(room, uid, playerRole) {
      super(); // Initialize local game first
      // room is the room object passed in; roomId must be supplied explicitly.
      this.roomId = (room && (room.roomId || room.id)) || null;
      this.userId = uid;

      // Set teardown hook IMMEDIATELY so early navigation away doesn't leak listeners
      window.__teardownOnlineGomoku = () => this.teardown();

      if (!this.roomId) {
        console.error('initOnlineGomokuGame: roomId 缺失，無法同步線上對局。');
      }

      // Determine role from room data
      if (room.blackPlayer && room.blackPlayer.id === this.userId) {
        this.role = 'black';
      } else if (room.whitePlayer && room.whitePlayer.id === this.userId) {
        this.role = 'white';
      } else {
        this.role = playerRole || 'spectator';
      }

      // Show spectator banner if watching
      const specBanner = document.getElementById('spectator-banner-gomoku');
      if (specBanner) {
        if (this.role === 'spectator') {
          specBanner.textContent = '旁觀模式：您正在觀戰，無法走棋';
          specBanner.classList.remove('hidden');
        } else {
          specBanner.classList.add('hidden');
        }
      }

      // Store initial room data for later use (e.g., player names in updateTurnIndicator)
      this._initialRoomData = room;
      
      // Show player name bar + move record panels (online only)
      // Handle both possible room object structures (from payload or from Firebase directly)
      const getPlayerName = (playerObj) => playerObj?.name ?? playerObj?.username ?? null;
      const blackName = getPlayerName(room?.blackPlayer);
      const whiteName = getPlayerName(room?.whitePlayer);
      console.log('[Gomoku Online] Full room object:', JSON.stringify(room, null, 2));
      console.log('[Gomoku Online] Full room object:', room);
      console.log('[Gomoku Online] Room data received:', { 
        roomKeys: Object.keys(room || {}),
        hasBlackPlayer: !!room?.blackPlayer, 
        hasWhitePlayer: !!room?.whitePlayer,
        blackPlayer: room?.blackPlayer,
        whitePlayer: room?.whitePlayer,
        blackPlayerKeys: room?.blackPlayer ? Object.keys(room.blackPlayer) : null,
        whitePlayerKeys: room?.whitePlayer ? Object.keys(room.whitePlayer) : null,
        blackName, whiteName, role: this.role 
      });
      this.renderPlayerNames(blackName, whiteName, this.role);
      const recPanel = document.getElementById('gomoku-move-record-panel');
      if (recPanel) recPanel.classList.remove('hidden');
      this.renderMoveRecord();

      // Live spectator list + shared chat room beside the board
      this.initLiveSidePanels(room, blackName, whiteName);

      // Force ensure DOM canvas exists and set size
      this.canvas = document.getElementById('gomoku-board');

      // Debug: check if name bar elements exist
      console.log('[Gomoku Online] DOM check:', {
        nameBar: !!document.getElementById('player-name-bar-gomoku'),
        nameBlack: !!document.getElementById('name-black-gomoku'),
        nameWhite: !!document.getElementById('name-white-gomoku'),
        turnIndicator: !!document.getElementById('gomoku-turn-indicator'),
        bodyClass: document.body.className,
        hasOnlineGomoku: document.body.classList.contains('online-gomoku')
      });

      // Initial render to avoid blank screen
      this.render();

      // Set initial turn indicator
      this.updateTurnIndicator();

      // View may not have completed reflow yet, render again next frame
      requestAnimationFrame(() => this.render());
      setTimeout(() => this.render(), 60);

      // Bind realtime database sync
      this.initRealtimeSync();
      this.initOnlineActions();
    }

    // Mount the two live side widgets next to the board:
    // 1) the spectator list so players/spectators see who is watching
    // 2) the chat panel: ONE shared channel for players and spectators
    initLiveSidePanels(room, blackName, whiteName) {
      const column = document.getElementById('online-side-column-gomoku');
      if (column) column.classList.remove('hidden');

      // Display name for chat messages
      const getPlayerName = (playerObj) => playerObj?.name ?? playerObj?.username ?? null;
      const currentBlackName = getPlayerName(room?.blackPlayer);
      const currentWhiteName = getPlayerName(room?.whitePlayer);
      const myName = (room && room.username)
        || (this.role === 'black' ? currentBlackName : null)
        || (this.role === 'white' ? currentWhiteName : null)
        || '旁觀者';

      this._spectatorList = new SpectatorList({
        roomId: this.roomId,
        userId: this.userId
      });
      this._spectatorList.mount({
        listEl: document.getElementById('live-spectator-list-gomoku'),
        countEl: document.getElementById('live-spectator-count-gomoku'),
        emptyText: '目前沒有旁觀者'
      });

      this._chatPanel = new ChatPanel({
        roomId: this.roomId,
        userId: this.userId,
        username: myName,
        role: this.role
      });
      this._chatPanel.mount(document.getElementById('live-chat-mount-gomoku'));
    }

    initRealtimeSync() {
      const db = getDatabase();
      const gameStateRef = ref(db, `${GOMOKU_ROOMS_ROOT}/${this.roomId}/gameState`);
      const roomRef = ref(db, `${GOMOKU_ROOMS_ROOT}/${this.roomId}`);
      this._unsubscribers = this._unsubscribers || [];

      // Ensure board is initialized before listener fires
      if (!this.board) {
        this.board = getInitialBoard();
      }

      // Listen to room data for player names
      const unsubRoom = onValue(roomRef, (snapshot) => {
        if (snapshot.exists()) {
          const room = snapshot.val();
          console.log('[Gomoku Online] Room data updated:', { 
            blackPlayer: room?.blackPlayer,
            whitePlayer: room?.whitePlayer,
            blackName: room?.blackPlayer?.name,
            whiteName: room?.whitePlayer?.name
          });
          if (room?.blackPlayer?.name || room?.whitePlayer?.name) {
            this._initialRoomData = room;
            this.updateTurnIndicator(); // This will re-render player names
          }
        }
      });
      this._unsubscribers.push(unsubRoom);

      // Also fetch room data once immediately to handle case where listener fires after initial render
      get(roomRef).then(snapshot => {
        if (snapshot.exists()) {
          const room = snapshot.val();
          console.log('[Gomoku Online] Initial room data fetch:', { 
            blackPlayer: room?.blackPlayer,
            whitePlayer: room?.whitePlayer,
            blackName: room?.blackPlayer?.name,
            whiteName: room?.whitePlayer?.name
          });
          if (room?.blackPlayer?.name || room?.whitePlayer?.name) {
            this._initialRoomData = room;
            this.updateTurnIndicator();
          }
        }
      }).catch(err => console.error('[Gomoku Online] Failed to fetch room data:', err));

      const unsubState = onValue(gameStateRef, (snapshot) => {
        if (snapshot.exists()) {
          const state = snapshot.val();
          // Rebuild the board into a proper 2D array (Firebase drops nulls).
          this.board = normalizeBoard(state.board, BOARD_SIZE);
          if (state.turn) this.turn = state.turn;
          this.lastMove = state.lastMove || null;
          this.moveCount = state.moveCount || 0;
          // Keep local undo history in sync with what is stored online.
          this._stateHistory = normalizeHistory(state.history, BOARD_SIZE);
          // Move record (notation) — authoritative list.
          this.moves = normalizeMoves(state.moves);

          // Reflect a shared result (win/lose/draw) so BOTH players AND
          // spectators see the same ending, then return everyone to the room.
          if (state.result) {
            this.applySharedResult(state.result);
          } else {
            this.checkGameState();
            // Update the player turn indicator when receiving opponent's move
            this.updateTurnIndicator();
          }
          
          // Fallback: if the game is over locally but no result was applied from Firebase,
          // check if the board has a winning line and apply the result.
          if (this.isGameOver && !this._appliedResultKey && !state.result) {
            const color = this.board[this.lastMove?.row]?.[this.lastMove?.col];
            if (color && this.winCells) {
              this.applySharedResult({ winner: color, reason: 'win' });
            }
          }
          
          this.renderMoveRecord();
          this.render();
        } else if (!this.stateWritten) {
          // If no game data, black (first player) or host initializes default board.
          if (this.role === 'black' || this.role === 'host') {
            this.stateWritten = true;
            set(gameStateRef, {
              board: this.board || getInitialBoard(),
              turn: this.turn,
              lastMove: null,
              moveCount: 0,
              history: [],
              moves: []
            }).catch(err => console.error('初始化線上棋盤失敗：', err));
          }
        }
      }, (err) => {
        console.error('讀取線上對局狀態失敗（可能是讀取規則限制）：', err);
      });
      this._unsubscribers.push(unsubState);

      // Watch for incoming undo/restart/draw requests from the opponent.
      this.initRequestWatcher();

    }

    makeMove(row, col) {
      // Snapshot the PRE-move state before super.makeMove() mutates the board
      // and turn. An accepted undo rolls back to this position, so snapshotting
      // afterwards would store the position we are trying to undo instead.
      const snapshot = {
        board: JSON.parse(JSON.stringify(this.board)),
        turn: this.turn,
        lastMove: this.lastMove || null,
        moveCount: this.moveCount || 0
      };

      const result = super.makeMove(row, col);
      // Only commit successful moves to the shared undo history.
      if (!result.success) return result;

      const history = Array.isArray(this._stateHistory) ? this._stateHistory.slice() : [];
      history.push(snapshot);
      // Cap to avoid unbounded growth; 60 plies (~30 moves each) is plenty.
      if (history.length > 60) history.shift();
      this._stateHistory = history;

      // Base makeMove returns early on win/draw without calling checkGameState/onTerminal.
      // We must detect game end here and call onTerminal to set _pendingResult for Firebase sync.
      if (this.isGameOver && !this._pendingResult) {
        if (this.winCells) {
          // Win detected
          const winnerColor = this.turn; // turn is still the winner's color at this point
          const winner = winnerColor === BLACK ? '黑方' : '白方';
          this.onTerminal({ winnerColor, winner, reason: 'win' });
        } else {
          // Draw detected
          this.onTerminal({ winnerColor: null, winner: '平手', reason: 'draw' });
        }
      }

      // Update the turn indicator with contextual message
      this.updateTurnIndicator();

      this.moveCount = (this.moveCount || 0) + 1;

      const db = getDatabase();
      const gameStateRef = ref(db, `${GOMOKU_ROOMS_ROOT}/${this.roomId}/gameState`);
      const payload = {
        board: this.board,
        turn: this.turn,
        lastMove: this.lastMove,
        moveCount: this.moveCount,
        history,
        moves: this.moves
      };
      // If this move ended the game, persist the result in the SAME write so it
      // is never clobbered by a later set().
      if (this._pendingResult) {
        payload.result = this._pendingResult;
      }
      set(gameStateRef, payload).catch(err => {
        console.error('寫入遊戲狀態失敗：', err);
        showToast('同步失敗，請檢查網絡連線');
      });

      // Now that the final position + result are committed, schedule the return
      // to the room (only the side that ended the game has _pendingResult set;
      // the other side picks the result up via onValue -> applySharedResult).
      if (this._pendingResult && !this._resultRecorded) {
        this._resultRecorded = true;
        this.finishOnlineGame();
      }
      return result;
    }

    // Shared result model: gameState.result = { winner:'b'|'w', reason, outcome:'reason' }
    // or the string 'draw'. Writing it here makes win/lose/draw visible to the
    // opponent AND spectators, and lets every client converge.
    writeResult(result) {
      const gameStateRef = ref(getDatabase(), `${GOMOKU_ROOMS_ROOT}/${this.roomId}/gameState`);
      // Merge (not overwrite) so the current board snapshot is preserved.
      return update(gameStateRef, { result }).catch(err => console.error('寫入對局結果失敗：', err));
    }

    // Called by the base checkGameState when a side wins.
    // NOTE: this runs *inside* super.makeMove(), before our own gameState write,
    // so we stash the result and let makeMove() persist it together with the
    // final board snapshot (avoids a race where a later set() wipes the result).
    onTerminal({ winnerColor, winner, reason }) {
      if (this._resultRecorded) return;
      // Both sides should see the restart button glow once the game is over.
      this.setRestartAttention(true);
      
      if (reason === 'draw') {
        this._pendingResult = 'draw';
        this.updateStatus('平手！', 'winner');
        this.triggerOverlay('平手', '棋盤滿了', { persist: true });
      } else {
        this._pendingResult = { winner: winnerColor, reason };
        const winnerName = winnerColor === BLACK ? '黑方' : '白方';
        this.updateStatus(`${winnerName}五子連珠獲勝！`, 'winner');
        this.triggerOverlay('五子連珠！', `${winnerName}勝出`, { persist: true });
      }
      sounds.playWin();
    }

    // Render a result that came from Firebase (opponent's move, resignation, or
    // agreed draw). Called for players and spectators alike. Idempotent: only
    // the first time we see a result do we show it and schedule the return.
    applySharedResult(result) {
      if (!result) return;
      const resultKey = typeof result === 'string' ? result : `${result.winner}:${result.reason}`;
      if (this._appliedResultKey === resultKey) {
        this.isGameOver = true;
        return;
      }
      // If the local winner already scheduled the return, don't double-schedule
      if (this._finishScheduled) {
        this._appliedResultKey = resultKey;
        this._resultRecorded = true;
        this.isGameOver = true;
        return;
      }
      this._appliedResultKey = resultKey;
      this._resultRecorded = true;
      this.isGameOver = true;
      // The opponent (and any spectator) reaches the result through Firebase;
      // make their restart button glow too.
      this.setRestartAttention(true);

      let title, subtitle;
      if (result === 'draw' || result.outcome === 'draw' || result.reason === 'draw') {
        title = '和棋';
        subtitle = '雙方同意';
        this.updateStatus('雙方和棋', 'winner');
      } else {
        const winnerColor = result.winner;
        const winner = winnerColor === BLACK ? '黑方' : '白方';
        if (result.reason === 'resign') {
          title = '認輸';
        } else {
          title = '五子連珠！';
        }
        subtitle = `${winner}勝出`;
        this.updateStatus(`${title} ${winner}獲勝！`, 'winner');
      }

      this.clearOverlay();
      this.overlayText = { title, subtitle };
      this.overlayAlpha = 1.0;
      sounds.playWin();
      this.render();
      this.finishOnlineGame();
    }

    // After a result is shown, give the players a few seconds to read it, then
    // return everyone to the room (which resets seats + board for a rematch).
    // The restart button doubles as a manual shortcut: it shows the remaining
    // seconds and clicking it skips the wait and opens the choose-side screen.
    finishOnlineGame() {
      if (this._finishScheduled) return;
      this._finishScheduled = true;
      this._finishSecondsLeft = 10;
      this._updateFinishCountdown();

      this._finishCountdownInterval = setInterval(() => {
        this._finishSecondsLeft -= 1;
        if (this._finishSecondsLeft > 0) {
          this._updateFinishCountdown();
        } else {
          this.finishOnlineGameNow();
        }
      }, 1000);
    }

    _updateFinishCountdown() {
      // Spectators cannot act, so leave their disabled button untouched.
      if (this.role === 'spectator') return;
      const restartEl = document.getElementById('btn-gomoku-restart');
      if (!restartEl) return;
      restartEl.disabled = false;
      restartEl.textContent = `重新開始（${this._finishSecondsLeft}）`;
    }

    // Skip the countdown and go straight to the room's choose-side screen.
    finishOnlineGameNow() {
      this._clearFinishCountdown();
      if (this._finishNavigated) return;
      this._finishNavigated = true;
      if (typeof window.__onOnlineGomokuGameEnded === 'function') {
        window.__onOnlineGomokuGameEnded(this.roomId);
      } else if (typeof window.__returnToOnlineLobby === 'function') {
        window.__returnToOnlineLobby();
      }
    }

    _clearFinishCountdown() {
      if (this._finishCountdownInterval) {
        clearInterval(this._finishCountdownInterval);
        this._finishCountdownInterval = null;
      }
    }

    // Override to show contextual turn messages (Your turn / Opponent's turn)
    // Also calls base updatePlayerTurnHighlight to keep name bar in sync.
    updateTurnIndicator() {
      // Update the name bar turn-active marker
      this.updatePlayerTurnHighlight();
      
      // Also re-render player names from initial room data if available
      // This ensures names are displayed even if they weren't available initially
      if (this._initialRoomData) {
        const getPlayerName = (playerObj) => playerObj?.name ?? playerObj?.username ?? null;
        const blackName = getPlayerName(this._initialRoomData?.blackPlayer);
        const whiteName = getPlayerName(this._initialRoomData?.whitePlayer);
        console.log('[Gomoku Online] updateTurnIndicator - _initialRoomData:', JSON.stringify(this._initialRoomData, null, 2));
      console.log('[Gomoku Online] updateTurnIndicator using names:', { blackName, whiteName, role: this.role });
        if (blackName || whiteName) {
          this.renderPlayerNames(blackName, whiteName, this.role);
        }
      }
      
      const indicator = document.getElementById('gomoku-turn-indicator');
      if (!indicator) return;
      if (this.isGameOver) return;
      
      const isMyTurn = (this.turn === BLACK && this.role === 'black') || 
                       (this.turn === WHITE && this.role === 'white');
      const isSpectator = this.role === 'spectator';
      const turnText = this.turn === BLACK ? '黑方走棋' : '白方走棋';
      
      if (isSpectator) {
        indicator.textContent = `旁觀中 - ${turnText}`;
        indicator.className = 'turn spectator';
      } else if (isMyTurn) {
        indicator.textContent = turnText;
        indicator.className = `turn ${this.turn === BLACK ? 'black' : 'white'} my-turn`;
      } else {
        indicator.textContent = turnText;
        indicator.className = `turn ${this.turn === BLACK ? 'black' : 'white'} opponent-turn`;
      }
    }

    // Detach all Firebase listeners so a finished board can be safely discarded
    // when we return to the room view.
    teardown() {
      this._clearFinishCountdown();
      const restartEl = document.getElementById('btn-gomoku-restart');
      if (restartEl) {
        restartEl.textContent = '重開';
        restartEl.disabled = false;
      }
      if (this._unsubscribers) {
        this._unsubscribers.forEach(fn => { try { fn(); } catch (e) {} });
        this._unsubscribers = [];
      }
      // Drop the DOM listeners installed by the online controller
      ['btn-gomoku-restart', 'btn-gomoku-undo', 'btn-surrender-gomoku', 'btn-draw-gomoku'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.onclick = null;
      });

      // Detach the live spectator / chat listeners
      if (this._chatPanel) {
        this._chatPanel.destroy();
        this._chatPanel = null;
      }
      if (this._spectatorList) {
        this._spectatorList.destroy();
        this._spectatorList = null;
      }
      const sideColumn = document.getElementById('online-side-column-gomoku');
      if (sideColumn) sideColumn.classList.add('hidden');

      super.teardown();
      this.clearOverlay();
    }

    // ----- Request protocol (undo / restart / draw) -------------------------
    // A player writes rooms/{roomId}/request = { type, fromId, fromName,
    // status:'pending', ts }. The opponent sees it and either accepts (the
    // acceptor performs the state change, then flips status) or declines.
    // The sender watches status to show accurate feedback.
    initRequestWatcher() {
      const db = getDatabase();
      const requestRef = ref(db, `${GOMOKU_ROOMS_ROOT}/${this.roomId}/request`);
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
          // Sender side: react to the outcome decided by the opponent.
          if (req.status === 'accepted') {
            showToast('對手同意了你的請求。');
          } else if (req.status === 'declined') {
            showToast('對手拒絕了你的請求。');
          }
          // Clear the finished request node shortly after, whoever we are,
          // once it is no longer pending.
          if (req.status && req.status !== 'pending') {
            this.scheduleRequestCleanup(req.ts);
          }
          return;
        }

        // Receiver side: show the prompt when a NEW pending request arrives.
        if (req.status !== 'pending') {
          this.scheduleRequestCleanup(req.ts);
          return;
        }
        if (this._requestShownFor === req.ts) return; // already showing this one
        this._requestShownFor = req.ts;
        this.showRequestPrompt(req);
      }, (err) => {
        console.error('讀取對手指令請求失敗：', err);
      });
      this._unsubscribers.push(unsubReq);
    }

    scheduleRequestCleanup(ts) {
      if (this._cleanupScheduledFor === ts) return;
      this._cleanupScheduledFor = ts;
      setTimeout(() => {
        const requestRef = ref(getDatabase(), `${GOMOKU_ROOMS_ROOT}/${this.roomId}/request`);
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

      // Replace buttons to avoid stacked handlers.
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
      const db = getDatabase();
      return update(ref(db, `${GOMOKU_ROOMS_ROOT}/${this.roomId}/request`), {
        status,
        respondedBy: this.userId,
        respondedAt: Date.now()
      }).catch(err => console.error('更新請求狀態失敗：', err));
    }

    handleDeclineRequest(req) {
      this.setRequestStatus(req, 'declined');
    }

    handleAcceptRequest(req) {
      const db = getDatabase();
      const gameStateRef = ref(db, `${GOMOKU_ROOMS_ROOT}/${this.roomId}/gameState`);

      if (req.type === 'undo') {
        get(gameStateRef).then(snap => {
          if (!snap.exists()) return;
          const state = snap.val();
          const history = normalizeHistory(state.history, BOARD_SIZE);

          const requesterColor = req.fromColor || (req.fromId === this.userId ? (this.role === 'black' ? 'b' : 'w') : null);

          if (history.length === 0) {
            this.setRequestStatus(req, 'declined');
            showToast('目前沒有可悔棋的紀錄。');
            return;
          }

          // Pop snapshots from the end until the resulting turn equals the
          // requester's color (and we've popped at least one).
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
            .catch(err => console.error('悔棋套用失敗：', err));
        }).catch(err => console.error('讀取對局狀態失敗：', err));

      } else if (req.type === 'restart') {
        const fresh = getInitialBoard();
        set(gameStateRef, {
          board: fresh,
          turn: BLACK,
          lastMove: null,
          moveCount: 0,
          history: [],
          moves: []
        }).then(() => this.setRequestStatus(req, 'accepted'))
          .catch(err => console.error('重開套用失敗：', err));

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
            .catch(err => console.error('和棋套用失敗：', err));
        }).catch(err => console.error('讀取對局狀態失敗：', err));
      }
    }

    // Called by an action button: write a pending request for the opponent.
    sendRequest(type) {
      const db = getDatabase();
      const requestRef = ref(db, `${GOMOKU_ROOMS_ROOT}/${this.roomId}/request`);
      set(requestRef, {
        type,
        fromId: this.userId,
        fromName: this.role === 'black' ? '黑方' : (this.role === 'white' ? '白方' : '對手'),
        fromColor: this.role === 'black' ? 'b' : (this.role === 'white' ? 'w' : null),
        status: 'pending',
        ts: Date.now()
      }).catch(err => {
        console.error('發送請求失敗：', err);
        showToast('請求發送失敗，請確認 Firebase 寫入規則。');
      });
    }

    initOnlineActions() {
      const btnRestart = document.getElementById('btn-gomoku-restart');
      const btnUndo = document.getElementById('btn-gomoku-undo');
      const btnSurrender = document.getElementById('btn-surrender-gomoku');
      const btnDraw = document.getElementById('btn-draw-gomoku');

      // super() already attached local hotseat handlers via addEventListener.
      // Clone-replace them to drop those listeners so online mode does not
      // also run the local restart()/undo() logic.
      const stripListeners = (el) => {
        if (!el) return null;
        const clone = el.cloneNode(true);
        el.parentNode.replaceChild(clone, el);
        return clone;
      };
      const restartEl = stripListeners(btnRestart);
      const undoEl = stripListeners(btnUndo);
      const surrenderEl = stripListeners(btnSurrender);

      // Surrender / Draw buttons only make sense online, so they are hidden in the
      // shared markup and revealed here for the players in this match.
      [surrenderEl, btnDraw].forEach(el => {
        if (el) el.classList.remove('hidden');
      });

      if (this.role === 'spectator') {
        // Spectators cannot act at all — hide the extra buttons entirely.
        [surrenderEl, btnDraw].forEach(el => { if (el) el.classList.add('hidden'); });
        if (restartEl) restartEl.disabled = true;
        if (undoEl) undoEl.disabled = true;
        if (surrenderEl) surrenderEl.disabled = true;
        if (btnDraw) btnDraw.disabled = true;
        return;
      }

      if (restartEl) restartEl.onclick = () => {
        if (this.isGameOver) {
          // During the post-game countdown this is a manual "go now" button.
          if (this._finishScheduled) {
            this.finishOnlineGameNow();
          } else {
            showToast('本局已結束，即將回到對局桌。');
          }
          return;
        }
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
        if (this.isGameOver) {
          showToast('本局已結束。');
          return;
        }
        if (confirm('確定要直接「認輸」放棄本局嗎？此動作無法復原。')) {
          const winnerColor = this.role === 'black' ? WHITE : BLACK;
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
      const myColorCode = (this.role === 'black') ? 'b' : 'w';

      if (currentTurnColor !== myColorCode) {
        return;
      }

      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      const cell = this.renderer.getCellFromPoint(x, y);
      if (!cell) return;

      const { row, col } = cell;
      if (this.board[row][col] !== null) return;

      // Call parent makeMove which handles the move and sync (includes render)
      this.makeMove(row, col);
    }

    render() {
      if (!this.renderer || !this.board) return;
      this.renderer.resize();
      this.renderer.draw(
        this.board,
        this.selected,
        this.lastMove,
        this.winCells,
        this.isGameOver,
        this.overlayText,
        this.overlayAlpha,
        false,           // isFlipped (Gomoku doesn't flip)
        this.previewMove
      );
    }
  }

  return new OnlineGomokuGame(roomData, userId, role);
}
// #endregion