// Online Chinese Chess game controller (Firebase realtime match).
import { getDatabase, ref, set, update, remove, get, onValue } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";
import { getInitialBoard, isValidMoveStrict, isInCheck, RED, BLACK } from './rules.js';
import { sounds } from './audio.js';
import { ChatPanel, SpectatorList } from './chat.js';
import { GameController } from './game-controller.js';
import { showToast } from './toast.js';
import { normalizeBoard, normalizeHistory, normalizeMoves } from './firebase-normalizers.js';

export function initOnlineChessGame(roomData, userId, role) {
  class OnlineGameController extends GameController {
    constructor(room, uid, playerRole) {
      super();
      // room is the room object passed in; roomId must be supplied explicitly.
      this.roomId = (room && (room.roomId || room.id)) || null;
      this.userId = uid;

      if (!this.roomId) {
        console.error('initOnlineChessGame: roomId 缺失，無法同步線上對局。');
      }

      if (room.redPlayer && room.redPlayer.id === this.userId) {
        this.role = 'red';
      } else if (room.blackPlayer && room.blackPlayer.id === this.userId) {
        this.role = 'black';
      } else {
        this.role = playerRole || 'spectator';
      }

      this.isFixedFlipped = (this.role === 'black');

      // Clearly tell spectators that they are only watching (they cannot move).
      const specBanner = document.getElementById('spectator-banner');
      if (specBanner) {
        if (this.role === 'spectator') {
          specBanner.textContent = '旁觀模式：您正在觀戰，無法走棋';
          specBanner.classList.remove('hidden');
        } else {
          specBanner.classList.add('hidden');
        }
      }

      // Show the opponent/player name bar + move record panels (online only).
      const redName = (room && room.redPlayer && room.redPlayer.name) || null;
      const blackName = (room && room.blackPlayer && room.blackPlayer.name) || null;
            this.renderPlayerNames(redName, blackName, this.role);
      const recPanel = document.getElementById('move-record-panel');
      if (recPanel) recPanel.classList.remove('hidden');
      this.renderMoveRecord();

            // Live spectator list + shared chat room beside the board.
      this.initLiveSidePanels(room, redName, blackName);

      // 1. 強制確保 DOM 畫布存在並設置尺寸
      this.canvas = document.getElementById('chess-board');
      this.ctx = this.canvas.getContext('2d');

      // 2. 立即進行首幀渲染（避免黑屏/空白）
      this.render();

      // 3. 視圖剛顯示時版面可能尚未完成 reflow，下一次動畫幀再渲染一次，
      //    確保棋盤量到正確寬度（否則 canvas 會是 0x0 而空白）。
      requestAnimationFrame(() => this.render());
      setTimeout(() => this.render(), 60);

            // 4. 綁定即時資料庫同步
      this.initRealtimeSync();
      this.initOnlineActions();
    }

        // Mount the two live side widgets next to the board:
    //   1) the spectator list ("旁觀者 N") so players/spectators see who is
    //      watching WHILE the match is in progress (the room view's list is
    //      hidden once the board opens), and
    //   2) the chat panel: ONE shared channel that players and spectators post
    //      to alike, with a 紅 / 黑 / 觀 badge on each message.
    // Both subscribe to rooms/{roomId} and are destroyed in teardown().
    initLiveSidePanels(room, redName, blackName) {
      const column = document.getElementById('online-side-column');
      if (column) column.classList.remove('hidden');

      // Display name for chat messages: prefer the name handed over by
      // online.js, then fall back to the seat we occupy.
      const myName = (room && room.username)
        || (this.role === 'red' ? redName : null)
        || (this.role === 'black' ? blackName : null)
        || '旁觀者';

      this._spectatorList = new SpectatorList({
        roomId: this.roomId,
        userId: this.userId
      });
      this._spectatorList.mount({
        listEl: document.getElementById('live-spectator-list'),
        countEl: document.getElementById('live-spectator-count'),
        emptyText: '目前沒有旁觀者'
      });

      this._chatPanel = new ChatPanel({
        roomId: this.roomId,
        userId: this.userId,
                username: myName,
        role: this.role
      });
      this._chatPanel.mount(document.getElementById('live-chat-mount'));
    }

    initRealtimeSync() {
          const db = getDatabase();
          const gameStateRef = ref(db, `rooms/${this.roomId}/gameState`);
          this._unsubscribers = this._unsubscribers || [];

          const unsubState = onValue(gameStateRef, (snapshot) => {
        if (snapshot.exists()) {
          const state = snapshot.val();
          // Rebuild the board into a proper 2D array (Firebase drops nulls).
          this.board = normalizeBoard(state.board);
          if (state.turn) this.turn = state.turn;
                    this.lastMove = state.lastMove || null;
                    this.moveCount = state.moveCount || 0;
                                        // Keep local undo history in sync with what is stored online.
                    this._stateHistory = normalizeHistory(state.history);
                    // Move record (traditional notation) — authoritative list.
                    this.moves = normalizeMoves(state.moves);

                                        // Reflect a shared result (win/lose/draw) so BOTH players AND
          // spectators see the same ending, then return everyone to the room.
          if (state.result) {
            this.applySharedResult(state.result);
                    } else {
            this.checkGameState();
          }
          this.renderMoveRecord();
          this.render();
        } else if (!this.stateWritten) {
          // 若無對局資料，由紅方或房主初始化寫入預設棋盤
          if (this.role === 'red' || this.role === 'host') {
            this.stateWritten = true;
                        set(gameStateRef, {
              board: this.board,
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

      // Allow online.js to tear this controller down when returning to the room.
      window.__teardownOnlineChess = () => this.teardown();
    }

        makeMove(from, to) {
      // Snapshot the pre-move state and keep a history stack so an accepted
      // undo can roll back to a well-defined earlier position (online undo
      // must revert the requester's own move AND the opponent's reply).
      const snapshot = {
        board: JSON.parse(JSON.stringify(this.board)),
        turn: this.turn,
        lastMove: this.lastMove || null,
        moveCount: this.moveCount || 0
      };
      const history = Array.isArray(this._stateHistory) ? this._stateHistory.slice() : [];
      history.push(snapshot);
      // Cap to avoid unbounded growth; 60 plies (~30 moves each) is plenty.
      if (history.length > 60) history.shift();
      this._stateHistory = history;

      super.makeMove(from, to);

      this.moveCount = (this.moveCount || 0) + 1;

            const db = getDatabase();
      const gameStateRef = ref(db, `rooms/${this.roomId}/gameState`);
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
      set(gameStateRef, payload);

      // Now that the final position + result are committed, schedule the return
      // to the room (only the side that ended the game has _pendingResult set;
      // the other side picks the result up via onValue → applySharedResult).
      if (this._pendingResult && !this._resultRecorded) {
        this._resultRecorded = true;
        this.finishOnlineGame();
      }
    }

    // Shared result model: gameState.result = { winner:'r'|'b', reason, outcome:'reason' }
    // or the string 'draw'. Writing it here makes win/lose/draw visible to the
    // opponent AND spectators, and lets every client converge.
    writeResult(result) {
      const gameStateRef = ref(getDatabase(), `rooms/${this.roomId}/gameState`);
      // Merge (not overwrite) so the current board snapshot is preserved.
      return update(gameStateRef, { result }).catch(err => console.error('寫入對局結果失敗：', err));
    }

        // Called by the base checkGameState when a side has no legal moves.
    // NOTE: this runs *inside* super.makeMove(), before our own gameState write,
    // so we stash the result and let makeMove() persist it together with the
    // final board snapshot (avoids a race where a later set() wipes the result).
    onTerminal({ winnerColor, winner, reason }) {
      if (this._resultRecorded) return;
      // Both sides should see the restart button glow once the game is over.
      this.setRestartAttention(true);
      this._pendingResult = { winner: winnerColor, reason };
      this.updateStatus(`${reason === 'stalemate' ? '困斃' : '絕殺'}！${winner}獲勝！`, 'winner');
      this.triggerOverlay(reason === 'stalemate' ? '困斃！' : '絕殺！', `${winner}勝出`, { persist: true });
      sounds.playWin();
    }

        // Render a result that came from Firebase (opponent's move, resignation, or
    // agreed draw). Called for players and spectators alike. Idempotent: only
    // the first time we see a result do we show it and schedule the return.
    applySharedResult(result) {
      if (!result) return;
      const resultKey = typeof result === 'string' ? result : `${result.winner}:${result.reason}`;
      if (this._appliedResultKey === resultKey) {
        // Already showing this exact result; keep the overlay drawn.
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
        const winner = winnerColor === RED ? '紅方' : '黑方';
        if (result.reason === 'resign') {
          title = '認輸';
        } else if (result.reason === 'stalemate') {
          title = '困斃！';
        } else {
          title = '絕殺！';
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
    finishOnlineGame() {
      if (this._finishScheduled) return;
      this._finishScheduled = true;
      setTimeout(() => {
        if (typeof window.__onOnlineGameEnded === 'function') {
          window.__onOnlineGameEnded(this.roomId);
        } else if (typeof window.__returnToOnlineLobby === 'function') {
          window.__returnToOnlineLobby();
        }
      }, 10000); // 10 seconds to let players read the result
    }

        // Detach all Firebase listeners so a finished board can be safely discarded
    // when we return to the room view.
    teardown() {
      if (this._unsubscribers) {
        this._unsubscribers.forEach(fn => { try { fn(); } catch (e) {} });
        this._unsubscribers = [];
      }
      // Drop the DOM listeners installed by the online controller (canvas click,
      // resize, and the onclick handlers on the request buttons) so a returning
      // local game does not fire two controllers at once.
            ['btn-restart', 'btn-undo', 'btn-surrender', 'btn-draw'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.onclick = null;
      });

      // Detach the live spectator / chat listeners so a closed board cannot
      // keep writing to (or hearing from) the room.
      if (this._chatPanel) {
        this._chatPanel.destroy();
        this._chatPanel = null;
      }
      if (this._spectatorList) {
        this._spectatorList.destroy();
        this._spectatorList = null;
      }
      const sideColumn = document.getElementById('online-side-column');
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
      const requestRef = ref(db, `rooms/${this.roomId}/request`);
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
        const requestRef = ref(getDatabase(), `rooms/${this.roomId}/request`);
        // Re-check before deleting: a NEW request may have been written during
        // the delay, and blind-removing the node would silently drop it.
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
      return update(ref(db, `rooms/${this.roomId}/request`), {
        status,
        respondedBy: this.userId,
        respondedAt: Date.now()
      }).catch(err => console.error('更新請求狀態失敗：', err));
    }

    handleDeclineRequest(req) {
      this.setRequestStatus(req, 'declined');
      // The watcher on both sides will clean the node up.
    }

    handleAcceptRequest(req) {
      const db = getDatabase();
      const gameStateRef = ref(db, `rooms/${this.roomId}/gameState`);

            if (req.type === 'undo') {
        get(gameStateRef).then(snap => {
          if (!snap.exists()) return;
          const state = snap.val();
          const history = normalizeHistory(state.history);

          // The requester's color (fromColor). We roll the position back until
          // it is the requester's turn again — normally two plies (their move
          // + the opponent's reply), but only one if the opponent hasn't
          // replied yet.
          const requesterColor = req.fromColor || (req.fromId === this.userId ? (this.role === 'red' ? 'r' : 'b') : null);

          if (history.length === 0) {
            this.setRequestStatus(req, 'declined');
            showToast('目前沒有可悔棋的紀錄。');
            return;
          }

          // Pop snapshots from the end until the resulting turn equals the
          // requester's color (and we've popped at least one). Each popped
          // entry is a state we can restore.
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
            // Keep the move record consistent with the restored position.
            moves: normalizeMoves(state.moves).slice(0, restored.moveCount || 0)
          }).then(() => this.setRequestStatus(req, 'accepted'))
            .catch(err => console.error('悔棋套用失敗：', err));
        }).catch(err => console.error('讀取對局狀態失敗：', err));

            } else if (req.type === 'restart') {
        const fresh = getInitialBoard();
                set(gameStateRef, {
          board: fresh,
          turn: RED,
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
            // Preserve the move record so it stays visible during the draw overlay.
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
      const requestRef = ref(db, `rooms/${this.roomId}/request`);
      set(requestRef, {
        type,
        fromId: this.userId,
        fromName: this.role === 'red' ? '紅方' : (this.role === 'black' ? '黑方' : '對手'),
        // Color code of the requester (r/b) so undo can roll back to THEIR turn.
        fromColor: this.role === 'red' ? 'r' : (this.role === 'black' ? 'b' : null),
        status: 'pending',
        ts: Date.now()
      }).catch(err => {
        console.error('發送請求失敗：', err);
        showToast('請求發送失敗，請確認 Firebase 寫入規則。');
      });
    }

        initOnlineActions() {
      const btnRestart = document.getElementById('btn-restart');
      const btnUndo = document.getElementById('btn-undo');
      const btnSurrender = document.getElementById('btn-surrender');
      const btnDraw = document.getElementById('btn-draw');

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

      // 認輸 / 和棋 buttons only make sense online, so they are hidden in the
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
        if (this.isGameOver) {
          showToast('本局已結束。');
          return;
        }
        if (confirm('確定要直接「認輸」放棄本局嗎？此動作無法復原。')) {
          // The resigner loses; the winner is the opposite side.
          const winnerColor = this.role === 'red' ? BLACK : RED;
          this._resultRecorded = true;
          this.isGameOver = true;
          // Write the result so the OPPONENT and SPECTATORS see it too.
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
      const myColorCode = (this.role === 'red') ? 'r' : 'b';

      if (currentTurnColor !== myColorCode) {
        return;
      }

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
        } else if (isValidMoveStrict(this.board, this.selected.row, this.selected.col, row, col, this.turn)) {
          this.makeMove(this.selected, { row, col });
        }
      } else if (piece && piece.startsWith(myColorCode)) {
        this.selected = { row, col };
      }

      this.render();
    }

        render() {
      if (!this.renderer) return;
      this.renderer.resize();
      const inCheck = isInCheck(this.board, this.turn);
      const kingPos = inCheck ? this.getKingPos(this.turn) : null;

      this.renderer.draw(
        this.board, 
        this.selected, 
        this.lastMove, 
        kingPos, 
        this.overlayText, 
        this.overlayAlpha, 
        this.isGameOver, 
        this.isFixedFlipped
      );


    }
  }

  return new OnlineGameController(roomData, userId, role);
}
// #endregion
