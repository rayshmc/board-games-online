// TYPE-DEBT: pre-existing checkJs errors (config/{}-typing, DOM casts) - tracked for cleanup; do not add new untyped code here.
// @ts-nocheck
// #region OnlineGameController base class (parameterized)
// Provides common functionality for online game controllers:
// - Firebase realtime sync
// - Request protocol (undo/restart/draw)
// - Shared result handling
// - Teardown with listener cleanup

import { getDatabase, ref, set, update, remove, get, onValue, runTransaction } from 'firebase/database';
import { getDb, getSession, getConfig } from './online-context.js';
import { normalizeBoard, normalizeHistory, normalizeMoves, normalizeDouDizhuState } from './firebase-normalizers.js';
import { showToast } from '../chinese-chess/toast.js'; // Shared toast (both games use same UI)
import { createChatWidgets } from './chat.js';
import {
  createSyncProtocol,
  createStateEnvelope,
  getEnvelopeVersion,
  reconcileRemoteState
} from './online-sync-protocol.js';

// Deep-clone game state for history snapshots and Firebase payloads.
// structuredClone preserves nested structures (including circular references,
// Dates, Maps, Sets) that a JSON round-trip would lose; fall back to JSON when
// structuredClone is unavailable or the value contains non-cloneable data.
export function cloneState(value) {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch (err) {
      // structuredClone throws on functions/DOM nodes; fall through to JSON.
    }
  }
  return JSON.parse(JSON.stringify(value));
}

/**
 * Compute a deterministic hash of a state object for fast conflict detection.
 * Uses a djb2-style hash of the JSON-serialized state.
 * @param {any} state
 * @returns {string} Hex string hash of the state.
 */
export function computeStateHash(state) {
  const canonical = JSON.stringify(state);
  let hash = 0;
  for (let i = 0; i < canonical.length; i++) {
    hash = ((hash << 5) - hash) + canonical.charCodeAt(i);
    hash = hash & hash; // Convert to 32-bit integer
  }
  return hash.toString(16);
}

function findPropertyDescriptor(obj, key) {
  let current = obj;
  while (current && current !== Object.prototype) {
    const desc = Object.getOwnPropertyDescriptor(current, key);
    if (desc) return desc;
    current = Object.getPrototypeOf(current);
  }
  return null;
}

// Wrap a local controller instance without copying its state or binding its
// methods at construction time. Own state is exposed through live accessors
// (shared with the wrapped instance) and methods/accessors forward to whatever
// implementation the wrapped controller currently provides, so later overrides
// on the base instance or its prototype are respected.
//
// CODE GUARD: delegateBase() walks base.prototype with Object.getOwnPropertyNames
// and creates live-delegating accessors on `controller`. If base gains/loses
// properties at runtime, or if controller already defines a conflicting key,
// delegation will break silently. All delegated properties are verified at
// construction time below; if any expected property is missing, a TypeError is
// thrown immediately rather than failing mysteriously later.
function delegateBase(controller, base) {
  const handled = new Set();

  for (const key of Object.getOwnPropertyNames(base)) {
    if (key === 'constructor' || key in controller || handled.has(key)) continue;
    handled.add(key);
    Object.defineProperty(controller, key, {
      get() { return this.base[key]; },
      set(value) { this.base[key] = value; },
      enumerable: true,
      configurable: true
    });
  }

  let proto = Object.getPrototypeOf(base);
  while (proto && proto !== Object.prototype) {
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (key === 'constructor' || handled.has(key) || key in controller) continue;
      handled.add(key);
      const desc = Object.getOwnPropertyDescriptor(proto, key);
      if (desc && typeof desc.value === 'function') {
        Object.defineProperty(controller, key, {
          value: function(...args) {
            const current = findPropertyDescriptor(this.base, key);
            if (!current || typeof current.value !== 'function') {
              throw new TypeError(`Base controller does not provide method "${key}"`);
            }
            return current.value.apply(this, args);
          },
          writable: true,
          enumerable: false,
          configurable: true
        });
      } else if (desc && (desc.get || desc.set)) {
        Object.defineProperty(controller, key, {
          get() {
            const current = findPropertyDescriptor(this.base, key);
            if (current && current.get) return current.get.call(this);
            return current ? current.value : undefined;
          },
          set(value) {
            const current = findPropertyDescriptor(this.base, key);
            if (current && current.set) {
              current.set.call(this, value);
              return;
            }
            this.base[key] = value;
          },
          enumerable: true,
          configurable: true
        });
      } else if (desc && 'value' in desc) {
        Object.defineProperty(controller, key, {
          get() { return this.base[key]; },
          set(value) { this.base[key] = value; },
          enumerable: true,
          configurable: true
        });
      }
    }
    proto = Object.getPrototypeOf(proto);
  }

  // CODE GUARD: verify delegated properties are accessible on `controller`.
  // If any delegated property reads fail immediately after delegation, throw
  // with a clear message instead of failing mysteriously at first use.
  for (const key of handled) {
    try {
      const _ = controller[key];
    } catch (err) {
      throw new Error(
        `delegateBase: delegated property "${key}" is not accessible on controller. ` +
          `Base controller may not properly expose "${key}". Original error: ${err.message}`
      );
    }
  }
}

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
    handleClickFn,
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

  // Unified sync protocol. Games can provide a custom implementation via
  // `config.syncProtocol`; otherwise this default contract matches the shared
  // gameState shape (board/turn/lastMove/moveCount/history/moves).
  const controllerSyncProtocol = createSyncProtocol(config.syncProtocol || {
    serialize: (controller) => ({
      board: cloneState(controller.board),
      turn: controller.turn,
      lastMove: controller.lastMove ? cloneState(controller.lastMove) : null,
      moveCount: controller.moveCount || 0,
      history: Array.isArray(controller._stateHistory) ? cloneState(controller._stateHistory) : [],
      moves: Array.isArray(controller.moves) ? cloneState(controller.moves) : []
    }),
    deserialize: (payload) => ({
      board: normalizeBoard(payload.board),
      turn: payload.turn,
      lastMove: payload.lastMove || null,
      moveCount: payload.moveCount || 0,
      history: normalizeHistory(payload.history),
      moves: normalizeMoves(payload.moves),
      result: payload.result
    }),
    validateMove: (controller, from, to) => {
      if (from && to && typeof from.row === 'number' && typeof to.row === 'number') {
        return (validateMoveFn || (() => true))(
          controller.board, from.row, from.col, to.row, to.col, controller.turn
        );
      }
      return true;
    },
    applyMove: (controller, from, to) => {
      if (!controller.base || typeof controller.base.makeMove !== 'function') {
        return { success: false };
      }
      const [arg1, arg2] = moveAdapter(from, to);
      return controller.base.makeMove.call(controller, arg1, arg2);
    },
    getStateVersion: (controller) => {
      const version = controller._syncVersion !== undefined
        ? controller._syncVersion
        : controller.moveCount;
      return Number(version) || 0;
    },
    restore: (controller, state, version) => {
      controller.board = normalizeBoard(state.board);
      controller.turn = state.turn;
      controller.lastMove = state.lastMove || null;
      controller.moveCount = state.moveCount || 0;
      controller._stateHistory = normalizeHistory(state.history);
      controller.moves = normalizeMoves(state.moves);
      controller._syncVersion = version;
      if (typeof controller.renderMoveRecord === 'function') controller.renderMoveRecord();
      if (typeof controller.render === 'function') controller.render();
      if (typeof controller.updateStatus === 'function') controller.updateStatus();
    }
  });

  return class OnlineGameBase {
    constructor(BaseController, room, uid, playerRole) {
      // BaseController is the local game controller class (GameController or GomokuGame).
      // Wrap an instance and delegate state/methods live so online overrides stay
      // authoritative and base-controller overrides are never stale.
      const self = /** @type {any} */ (this);
      this.base = new BaseController();
      delegateBase(this, this.base);
      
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
      self.renderPlayerNames(player1Name, player2Name, this.role, getPlayerName(room?.[seatLabels.PLAYER_3]));
      self.renderMoveRecord();

      // Validate move function from config (defaults to always true)
      this.validateMove = validateMoveFn || ((board) => true);

      // Live spectator list + shared chat room beside the board
      this.initLiveSidePanels(room, player1Name, player2Name);

      this._finishTimer = null;

      // Force ensure DOM canvas exists
      this.canvas = document.getElementById(this.base.canvas?.id || 'game-board');

      // Hide flip toggle in online mode (not applicable for online play)
      const flipToggle = document.getElementById('btn-flip-toggle');
      if (flipToggle) flipToggle.classList.add('hidden');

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

      // Attach online canvas click/move listeners.
      // Some games (e.g. Dou Dizhu's CardRenderer) already own canvas pointer
      // handling for both mouse and touch and expose handleClick(e). Route
      // those through the per-game online handler instead of binding a second
      // canvas listener that would fire twice per click.
      this._onCanvasClick = (e) => this.handleClick(e);
      this._onCanvasMove = (e) => self.handleMove(e);
      const rendererOwnsClicks = typeof self.renderer?.handleClick === 'function';
      if (typeof handleClickFn === 'function' && rendererOwnsClicks) {
        self.renderer.handleClick = (e) => handleClickFn.call(this, e);
      } else if (this.canvas) {
        this.canvas.addEventListener('click', this._onCanvasClick);
      }
      if (this.canvas) {
        this.canvas.addEventListener('mousemove', this._onCanvasMove);
      }

      // Initial render to avoid blank screen
      this.render();
      this._pendingRenderFrame = null;
      this._pendingRenderTimeout = null;

      // View may not have completed reflow yet, render again next frame.
      // Track both deferred renders so teardown can cancel them: a controller
      // can be disposed before they run, and the renderer is cleared by then.
      this._pendingRenderFrame = requestAnimationFrame(() => {
        this._pendingRenderFrame = null;
        if (!self.renderer) return;
        this.render();
      });
      this._pendingRenderTimeout = setTimeout(() => {
        this._pendingRenderTimeout = null;
        if (!self.renderer) return;
        this.render();
      }, 60);

      // Bind realtime database sync
      this._pendingTransaction = false;
      this.initRealtimeSync();
      this.initOnlineActions();

      // Allow online.js to tear this controller down when returning to the room.
      /** @type {any} */ (window)[teardownOnlineGameHook] = () => this.teardown();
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
      const self = /** @type {any} */ (this);
      const db = getDb();
      const gameStateRef = ref(db, `${paths.rooms}/${this.roomId}/gameState`);
      this._unsubscribers = this._unsubscribers || [];

      const unsubState = onValue(gameStateRef, (snapshot) => {
        // If a transaction is in flight, defer applying remote state. The
        // transaction handler will fetch and apply the remote state after it
        // resolves. This prevents the onValue handler from overwriting local
        // optimistic state before the transaction commits/aborts, which causes
        // spurious version conflicts when two clients move simultaneously.
        if (this._pendingTransaction) return;

        if (snapshot.exists()) {
          const state = snapshot.val();
          this._syncProtocol = controllerSyncProtocol;
          const reconciled = reconcileRemoteState(this, state, controllerSyncProtocol);
          if (reconciled.action === 'ignore') return;
          if (reconciled.action === 'reject') {
            console.warn('Ignoring game state with unsupported sync protocol:', reconciled);
            return;
          }
          if (reconciled.action === 'conflict') {
            // Remote is authoritative on a version tie so both clients converge.
            console.warn('Online state version conflict; applying authoritative remote state.');
          }
          const remote = reconciled.state;
          this.board = normalizeBoard(remote.board);
          if (remote.turn !== undefined) this.turn = remote.turn;
          this.lastMove = remote.lastMove || null;
          this.moveCount = remote.moveCount || 0;
          this._stateHistory = normalizeHistory(remote.history);
          this.moves = normalizeMoves(remote.moves);
          // Restore Dou Dizhu-specific state (hands, bottomCards, phase, etc.)
          // if the remote payload contains it. normalizeDouDizhuState rebuilds
          // Firebase sparse objects back into proper card arrays so card
          // objects keep their structure across a Firebase round-trip.
          if (remote.hands || remote.bottomCards || remote.phase !== undefined) {
            /** @type {any} */ (this).restoreState(normalizeDouDizhuState(remote));
          }
          this._syncVersion = Math.max(
            Number(reconciled.version) || 0,
            Number(state.stateVersion) || 0,
            Number(state.moveCount) || 0
          );

          if (state.result) {
            this.applySharedResult(state.result);
          } else {
            checkGameStateFn(this);
          }
          self.renderMoveRecord();
          this.render();
        } else if (!this.stateWritten) {
          if (this.role === seatLabels.PLAYER_1 || this.role === 'host') {
            this.stateWritten = true;
            // Include Dou Dizhu-specific state (hands, bottomCards, phase, etc.)
            // so the initial state write isn't empty for card games.
            const initialState = /** @type {any} */ (this).getSerializableState
              ? initialBoardFn()
              : { board: this.board, turn: this.turn };
            set(gameStateRef, {
              board: initialState.board ?? this.board ?? null,
              turn: initialState.currentPlayer ?? initialState.turn ?? this.turn,
              lastMove: null,
              moveCount: 0,
              history: [],
              moves: [],
              ...initialState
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
      const protocol = controllerSyncProtocol;
      // Per-game local-move guard (Chinese Chess repetition prevention):
      // veto the LOCAL player's move before anything is mutated or written
      // to Firebase; the game controller shows its own popup. Remote moves
      // are applied through the sync protocol, not this method, so peers
      // cannot desync because of this guard.
      const localGuard = /** @type {any} */ (this).checkRepetitionPrevention;
      if (typeof localGuard === 'function' && localGuard.call(this, from, to)) {
        return false;
      }
      // Validate board moves (Chess/Gomoku) before mutating local state so an
      // illegal move can never be written to Firebase. Dou Dizhu passes
      // non-cell arguments and validates internally in its own makeMove.
      if (!protocol.validateMove(this, from, to)) {
        return false;
      }

      // Capture pre-move state (protocol shape) for history and rollback.
      const previousVersion = protocol.getStateVersion(this);
      const previousState = cloneState(protocol.serialize(this));
      const uiSnapshot = {
        selected: cloneState(this.selected || null),
        isGameOver: this.isGameOver,
        winCells: cloneState(this.winCells || null),
        ...(this.selectedIndices !== undefined
          ? { selectedIndices: cloneState(this.selectedIndices) }
          : {})
      };

      // Capture hover state (e.g., hover cell, hover index) for rollback restoration
      const hoverState = {};
      for (const key of Object.keys(this)) {
        if (key.startsWith('hover')) {
          hoverState[key] = cloneState(this[key]);
        }
      }
      if (Object.keys(hoverState).length > 0) {
        uiSnapshot.hoverState = hoverState;
      }

      // Capture pre-move snapshot without committing it to history yet.
      const snapshot = {
        board: cloneState(this.board),
        turn: this.turn,
        lastMove: this.lastMove || null,
        moveCount: this.moveCount || 0
      };

      let moveResult;
      try {
        moveResult = protocol.applyMove(this, from, to);
      } catch (err) {
        console.error('Local makeMove failed:', err);
        protocol.restore(this, previousState, previousVersion);
        this.selected = uiSnapshot.selected;
        this.isGameOver = uiSnapshot.isGameOver;
        this.winCells = uiSnapshot.winCells;
        if (uiSnapshot.selectedIndices !== undefined) {
          this.selectedIndices = uiSnapshot.selectedIndices;
        }
        if (typeof this.cancelPendingAI === 'function') {
          this.cancelPendingAI();
        }
        if (uiSnapshot.hoverState) {
          for (const [key, value] of Object.entries(uiSnapshot.hoverState)) {
            this[key] = value;
          }
        }
        return false;
      }
      if (moveResult && moveResult.success === false) {
        return false;
      }

      const history = Array.isArray(this._stateHistory) ? this._stateHistory.slice() : [];
      history.push(snapshot);
      if (history.length > 60) history.shift();
      this._stateHistory = history;

      this.moveCount = (this.moveCount || 0) + 1;
      const nextVersion = previousVersion + 1;
      this._syncVersion = nextVersion;

      const payload = createStateEnvelope(this, protocol, nextVersion);
      if (this._pendingResult) {
        payload.result = this._pendingResult;
      }

      const db = getDb();
      const gameStateRef = ref(db, `${paths.rooms}/${this.roomId}/gameState`);
      const rollback = () => {
        protocol.restore(this, previousState, previousVersion);
        this.selected = uiSnapshot.selected;
        this.isGameOver = uiSnapshot.isGameOver;
        this.winCells = uiSnapshot.winCells;
        if (uiSnapshot.selectedIndices !== undefined) {
          this.selectedIndices = uiSnapshot.selectedIndices;
        }
        if (typeof this.cancelPendingAI === 'function') {
          this.cancelPendingAI();
        }
        if (uiSnapshot.hoverState) {
          for (const [key, value] of Object.entries(uiSnapshot.hoverState)) {
            this[key] = value;
          }
        }
      };

      // Optimistic UI: state already mutated locally; commit via transaction
      // that aborts if another client moved from a different version. On
      // conflict, automatically retry by applying our move on top of the remote
      // state (so two tabs on the same computer don't get stuck). Only adopt the
      // remote state as-is if our move is no longer valid after it.
      this._pendingTransaction = true;
      runTransaction(gameStateRef, (remote) => {
        if (remote && getEnvelopeVersion(remote, protocol) !== previousVersion) {
          return; // abort: remote is newer or concurrent
        }
        return payload;
      }).then(result => {
        if (!result || result.committed === false) {
          // Conflict: remote state changed while our transaction was in flight.
          // Try to re-apply our move on top of the remote state so the match
          // can continue without user intervention.
          return get(gameStateRef).then(snap => {
            if (!snap.exists()) {
              this._pendingTransaction = false;
              rollback();
              return;
            }
            const remoteState = snap.val();
            const reconciled = reconcileRemoteState(this, remoteState, protocol);
            if (reconciled.action !== 'apply' && reconciled.action !== 'conflict') {
              this._pendingTransaction = false;
              rollback();
              return;
            }
            const remote = reconciled.state;

            // Apply remote state as the new base
            this.board = normalizeBoard(remote.board);
            if (remote.turn !== undefined) this.turn = remote.turn;
            this.lastMove = remote.lastMove || null;
            this.moveCount = remote.moveCount || 0;
            this._stateHistory = normalizeHistory(remote.history);
            this.moves = normalizeMoves(remote.moves);
            // Restore Dou Dizhu-specific state (hands, bottomCards, phase, etc.)
            if (remote.hands || remote.bottomCards || remote.phase !== undefined) {
              /** @type {any} */ (this).restoreState(normalizeDouDizhuState(remote));
            }
            this.selected = null;

            const retryVersion = protocol.getStateVersion(this);

            // Try to validate and apply our move on top of remote state
            let retryOk = false;
            try {
              if (protocol.validateMove(this, from, to)) {
                const retryResult = protocol.applyMove(this, from, to);
                retryOk = retryResult && retryResult.success !== false;
              }
            } catch (err) {
              retryOk = false;
            }

            if (retryOk) {
              // Move is still valid — retry the transaction on top of remote
              const retryNextVersion = retryVersion + 1;
              const retryPayload = createStateEnvelope(this, protocol, retryNextVersion);
              if (this._pendingResult) {
                retryPayload.result = this._pendingResult;
              }
              return runTransaction(gameStateRef, (remote2) => {
                if (remote2 && getEnvelopeVersion(remote2, protocol) !== retryVersion) {
                  return; // second conflict — give up
                }
                return retryPayload;
              }).then(retryResult => {
                if (!retryResult || retryResult.committed === false) {
                  // Second conflict — adopt remote state as-is
                  this.board = normalizeBoard(remote.board);
                  if (remote.turn !== undefined) this.turn = remote.turn;
                  this.lastMove = remote.lastMove || null;
                  this.moveCount = remote.moveCount || 0;
                  this._stateHistory = normalizeHistory(remote.history);
                  this.moves = normalizeMoves(remote.moves);
                  // Restore Dou Dizhu-specific state (hands, bottomCards, phase, etc.)
                  if (remote.hands || remote.bottomCards || remote.phase !== undefined) {
                    /** @type {any} */ (this).restoreState(normalizeDouDizhuState(remote));
                  }
                  this._syncVersion = Math.max(
                    Number(reconciled.version) || 0,
                    Number(remoteState.stateVersion) || 0,
                    Number(remoteState.moveCount) || 0
                  );
                  this.selected = null;
                  const self = /** @type {any} */ (this);
                  if (typeof self.renderMoveRecord === 'function') self.renderMoveRecord();
                  if (typeof self.render === 'function') self.render();
                  if (typeof self.updateStatus === 'function') self.updateStatus();
                }
                // Retry succeeded — our move is now on top. Handle pending result.
                if (this._pendingResult && !this._resultRecorded) {
                  this._resultRecorded = true;
                  this.finishOnlineGame();
                }
                this._pendingTransaction = false;
              });
            } else {
              // Move no longer valid after remote state — adopt remote state
              this._syncVersion = Math.max(
                Number(reconciled.version) || 0,
                Number(remoteState.stateVersion) || 0,
                Number(remoteState.moveCount) || 0
              );
              const self = /** @type {any} */ (this);
              if (typeof self.renderMoveRecord === 'function') self.renderMoveRecord();
              if (typeof self.render === 'function') self.render();
              if (typeof self.updateStatus === 'function') self.updateStatus();
              this._pendingTransaction = false;
            }
          }).catch(err => {
            console.error('Read remote game state after conflict failed:', err);
            this._pendingTransaction = false;
            rollback();
          });
        }
        if (this._pendingResult && !this._resultRecorded) {
          this._resultRecorded = true;
          this.finishOnlineGame();
        }
        this._pendingTransaction = false;
      }).catch(err => {
        console.error('Write online game state failed:', err);
        this._pendingTransaction = false;
        rollback();
      });
      return true;
    }

    writeResult(result) {
      const gameStateRef = ref(getDb(), `${paths.rooms}/${this.roomId}/gameState`);
      return update(gameStateRef, { result }).catch(err => console.error('Write game result failed:', err));
    }

    onTerminal({ winnerColor, winner, reason }) {
      if (this._resultRecorded) return;
      const self = /** @type {any} */ (this);
      self.setRestartAttention(true);
      this._pendingResult = { winner: winnerColor, reason };
      let title = '絕殺！';
      if (reason === 'repetition' || reason === 'draw') {
        title = '和局！';
        self.updateStatus('和局！', 'winner');
        self.triggerOverlay('和局！', '三次重複局面', { persist: true });
      } else {
        self.updateStatus(`${reason === 'stalemate' ? '困斃' : '絕殺'}！${winner}獲勝！`, 'winner');
        self.triggerOverlay(reason === 'stalemate' ? '困斃！' : '絕殺！', `${winner}勝出`, { persist: true });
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
      const self = /** @type {any} */ (this);
      self.setRestartAttention(true);

      let title, subtitle;
      if (result === 'draw' || result.outcome === 'draw' || result.reason === 'draw' || result.reason === 'repetition') {
        title = '和棋';
        subtitle = '雙方同意';
        self.updateStatus('雙方和棋', 'winner');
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
        self.updateStatus(`${title} ${winner}獲勝！`, 'winner');
      }

      self.clearOverlay();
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
        const onEnded = /** @type {any} */ (window)[onOnlineGameEndedHook];
        if (typeof onEnded === 'function') {
          onEnded(this.roomId);
        } else if (typeof window.__returnToOnlineLobby === 'function') {
          window.__returnToOnlineLobby();
        }
      }, 10000);
    }

    teardown() {
      if (this._pendingRenderFrame !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this._pendingRenderFrame);
      }
      this._pendingRenderFrame = null;
      if (this._pendingRenderTimeout !== null) {
        clearTimeout(this._pendingRenderTimeout);
      }
      this._pendingRenderTimeout = null;
      if (this._finishTimer) {
        clearTimeout(this._finishTimer);
        this._finishTimer = null;
      }
      if (this._unsubscribers) {
        this._unsubscribers.forEach(fn => { try { fn(); } catch (e) {} });
        this._unsubscribers = [];
      }
      if (this._actionsAbort) {
        this._actionsAbort.abort();
        this._actionsAbort = null;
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
      /** @type {any} */ (this).clearOverlay();
    }

    cleanupOnlineState() {
      // Clean up online-specific state
      this._stateHistory = null;
      this._pendingResult = null;
      this._pendingTransaction = false;
      this._resultRecorded = false;
      this._finishTimer = null;
      this._finishScheduled = false;
      this._appliedResultKey = null;
      this._cleanupScheduledFor = null;
      this._requestShownFor = null;
      this._cleanupScheduledFor = null;
      this._unsubscribers = [];
      this._finishTimer = null;
      this._finishScheduled = false;
      this._appliedResultKey = null;
      this._cleanupScheduledFor = null;
      this._requestShownFor = null;
      this._cleanupScheduledFor = null;

      // Clean up Firebase listeners
      if (this._unsubscribers) {
        this._unsubscribers.forEach(fn => { try { fn(); } catch (e) {} });
        this._unsubscribers = [];
      }

      // Clean up chat and spectator panels
      if (this._chatPanel) {
        this._chatPanel.destroy();
        this._chatPanel = null;
      }
      if (this._spectatorList) {
        this._spectatorList.destroy();
        this._spectatorList = null;
      }

      // Hide side column
      const sideColumn = document.getElementById(sideColumnId);
      if (sideColumn) sideColumn.classList.add('hidden');

      // Clear any pending timeouts
      if (this._finishTimer) {
        clearTimeout(this._finishTimer);
        this._finishTimer = null;
      }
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

      const freshAccept = /** @type {HTMLButtonElement} */ (btnAccept.cloneNode(true));
      const freshDecline = /** @type {HTMLButtonElement} */ (btnDecline.cloneNode(true));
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
        const requesterColor = req.fromColor || (req.fromId === this.userId ? (this.role === seatLabels.PLAYER_1 ? 'r' : 'b') : null);

        // Read-modify-write the game state atomically so a move made while the
        // undo is being applied cannot be overwritten by a stale read.
        runTransaction(gameStateRef, (state) => {
          if (!state) return; // abort: no game state available
          const history = normalizeHistory(state.history);
          if (history.length === 0) return; // abort: nothing to undo

          let restored = null;
          const working = history.slice();
          while (working.length > 0) {
            const candidate = working.pop();
            restored = candidate;
            if (!requesterColor || candidate.turn === requesterColor) {
              break;
            }
          }
          if (!restored) return; // abort: no matching snapshot

          return {
            board: restored.board,
            turn: restored.turn,
            lastMove: restored.lastMove || null,
            moveCount: restored.moveCount || 0,
            history: working,
            moves: normalizeMoves(state.moves).slice(0, restored.moveCount || 0)
          };
        }).then(result => {
          if (!result.committed) {
            this.setRequestStatus(req, 'declined');
            showToast('目前沒有可悔棋的紀錄。');
            return;
          }
          this.setRequestStatus(req, 'accepted');
        }).catch(err => console.error('Undo apply failed:', err));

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
      const request = {
        type,
        fromId: this.userId,
        fromName: this.role === seatLabels.PLAYER_1 ? '紅方' : (this.role === seatLabels.PLAYER_2 ? '黑方' : '對手'),
        fromColor: this.role === seatLabels.PLAYER_1 ? 'r' : (this.role === seatLabels.PLAYER_2 ? 'b' : null),
        status: 'pending',
        ts: Date.now()
      };

      // Atomically write only when no other request is still pending, so
      // spamming undo/restart/draw cannot overwrite an existing request.
      return runTransaction(requestRef, (current) => {
        if (current && current.status === 'pending') {
          return; // abort: a request is already awaiting a response
        }
        return request;
      }).then(result => {
        if (!result.committed) {
          showToast('已有待回應的請求，請等待對手回覆。');
          return false;
        }
        return true;
      }).catch(err => {
        console.error('Send request failed:', err);
        showToast('請求發送失敗，請確認 Firebase 寫入規則。');
        return false;
      });
    }

    initOnlineActions() {
      const btnRestart = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-restart'));
      const btnUndo = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-undo'));
      const btnSurrender = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-surrender'));
      const btnDraw = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-draw'));

      // Detach the base controller's local handlers via their tracked
      // references instead of cloning nodes (cloneNode drops element identity,
      // JS properties and non-cloned attribute state).
      const detachLocalHandler = (el, prop) => {
        if (!el) return;
        const handler = this.base[prop];
        if (handler) {
          el.removeEventListener('click', handler);
          this.base[prop] = null;
          if (this[prop] === handler) this[prop] = null;
        }
      };
      detachLocalHandler(btnRestart, '_onRestartClick');
      detachLocalHandler(btnUndo, '_onUndoClick');

      // Abort any previously attached online action handlers before re-binding.
      if (this._actionsAbort) {
        this._actionsAbort.abort();
        this._actionsAbort = null;
      }
      this._actionsAbort = typeof AbortController === 'function' ? new AbortController() : null;
      const listenerOptions = this._actionsAbort ? { signal: this._actionsAbort.signal } : undefined;

      [btnSurrender, btnDraw].forEach(el => {
        if (el) el.classList.remove('hidden');
      });

      if (this.role === 'spectator') {
        [btnSurrender, btnDraw].forEach(el => { if (el) el.classList.add('hidden'); });
        if (btnRestart) btnRestart.disabled = true;
        if (btnUndo) btnUndo.disabled = true;
        if (btnSurrender) btnSurrender.disabled = true;
        if (btnDraw) btnDraw.disabled = true;
        return;
      }

      if (btnRestart) btnRestart.addEventListener('click', () => {
        if (this.isGameOver) { showToast('本局已結束，即將回到對局桌。'); return; }
        if (confirm('確定要向對手發送「請求重開」嗎？')) {
          this.sendRequest('restart').then(ok => {
            if (ok) showToast('已發送重開請求，等待對手確認…');
          });
        }
      }, listenerOptions);

      if (btnUndo) btnUndo.addEventListener('click', () => {
        if (this.isGameOver) { showToast('本局已結束，無法悔棋。'); return; }
        if ((this.moveCount || 0) === 0) {
          showToast('目前沒有可以悔棋的紀錄！');
          return;
        }
        if (confirm('確定要向對手發送「請求悔棋」嗎？')) {
          this.sendRequest('undo').then(ok => {
            if (ok) showToast('已發送悔棋請求，等待對手同意…');
          });
        }
      }, listenerOptions);

      if (btnSurrender) btnSurrender.addEventListener('click', () => {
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
      }, listenerOptions);

      if (btnDraw) btnDraw.addEventListener('click', () => {
        if (this.isGameOver) { showToast('本局已結束。'); return; }
        if (confirm('確定要向對手發送「和棋」嗎？')) {
          this.sendRequest('draw').then(ok => {
            if (ok) showToast('已發送和棋請求，等待對手回覆…');
          });
        }
      }, listenerOptions);
    }

    handleClick(e) {
      const self = /** @type {any} */ (this);
      // Per-game override (Dou Dizhu uses card indices/action objects instead
      // of row/col grid cells; its handler routes actions through makeMove).
      if (typeof handleClickFn === 'function') {
        return handleClickFn.call(this, e);
      }

      if (this.isGameOver) return;
      if (this.role === 'spectator') return;

      const currentTurnColor = this.turn;
      const myColorCode = playerColorCodes[this.role];

      if (currentTurnColor !== myColorCode) {
        return;
      }

      self.renderer.resize();

      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      const cell = self.renderer.getCellFromPoint(x, y, this.isFixedFlipped);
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
      const self = /** @type {any} */ (this);
      if (!self.renderer) return;
      self.renderer.resize();
      // Base class handles rendering
      this.base.render.call(this);
    }
  };
}
// #endregion
