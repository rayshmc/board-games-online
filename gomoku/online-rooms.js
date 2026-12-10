// #region Room view, seating, spectator/chat widgets and match lifecycle for Gomoku
// Mirrors chinese-chess/online-rooms.js but uses gomoku-rooms paths and Gomoku roles.
import {
  ref, get, set, update, remove, onValue, onDisconnect, runTransaction
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";
import { db, session, ROOM_STALE_MS, GOMOKU_ROOMS_ROOT } from './online-context.js';
import { getInitialBoard, BLACK } from './configurable-rules.js';
import { ChatPanel, SpectatorList } from './chat.js';
import { navigate, goToRoomView } from './online-navigation.js';
import { showToast } from './game.js';

// Keep a single room listener so we can unsubscribe when leaving/re-entering.
export function attachRoomListener(roomId) {
  if (session.roomUnsubscribe) {
    session.roomUnsubscribe();
    session.roomUnsubscribe = null;
  }
  const roomRef = ref(db, `${GOMOKU_ROOMS_ROOT}/${roomId}`);
  session.roomUnsubscribe = onValue(roomRef, (snap) => {
    if (!snap.exists()) {
      // Room was deleted / never existed (e.g. stale entry or host left):
      // clean up locally and bounce back to the lobby list.
      const wasCurrent = session.roomId;
      handleLeaveRoom(true);
      if (wasCurrent) navigate('__returnToOnlineLobby', 'returnToOnlineLobby');
      return;
    }
    renderRoomView(roomId, snap.val());
  }, (err) => {
    console.error('讀取對局桌失敗（可能是 Firebase 讀取規則限制）：', err);
  });
}

function renderRoomView(roomId, room) {
  const titleEl = document.getElementById('room-title-display');
  const hostNameEl = document.getElementById('host-name-display');
  const guestNameEl = document.getElementById('guest-name-display');
  const hostStatusEl = document.getElementById('host-status');
  const guestStatusEl = document.getElementById('guest-status');
  const tipEl = document.getElementById('room-status-tip');
  // Room view uses Chinese Chess button IDs (btn-join-red, btn-join-black)
  // but we update labels for Gomoku (黑方 / 白方)
  const btnBlack = document.getElementById('btn-join-red');   // "紅方" slot -> 黑方
  const btnWhite = document.getElementById('btn-join-black'); // "黑方" slot -> 白方

  if (titleEl) titleEl.textContent = room.roomName || '對局桌';

  const black = room.blackPlayer;
  const white = room.whitePlayer;

  if (hostNameEl) hostNameEl.textContent = black ? black.name : '等待加入';
  if (guestNameEl) guestNameEl.textContent = white ? white.name : '等待加入';
  if (hostStatusEl) {
    hostStatusEl.textContent = black ? '已入座' : '空位';
    hostStatusEl.className = 'opponent-status ' + (black ? 'online' : 'offline');
  }
  if (guestStatusEl) {
    guestStatusEl.textContent = white ? '已入座' : '空位';
    guestStatusEl.className = 'opponent-status ' + (white ? 'online' : 'offline');
  }

  // Update player slot labels for Gomoku (黑方 / 白方 instead of 紅方 / 黑方)
  const hostLabelEl = document.querySelector('.player-slot:first-child h4');
  const guestLabelEl = document.querySelector('.player-slot:last-child h4');
  if (hostLabelEl) hostLabelEl.textContent = '黑方';
  if (guestLabelEl) guestLabelEl.textContent = '白方';

  // Update button labels for Gomoku (黑方 / 白方)
  if (btnBlack) btnBlack.textContent = '選擇黑方';
  if (btnWhite) btnWhite.textContent = '選擇白方';

  // Disable a seat button if that seat is taken by someone else.
  if (btnBlack) btnBlack.disabled = !!(black && black.id !== session.userId);
  if (btnWhite) btnWhite.disabled = !!(white && white.id !== session.userId);

  // A match is only "live" when BOTH distinct players hold the two seats AND
  // the room is marked playing (i.e. a game is actually in progress). After a
  // game ends we clear the seats and reset the room to 'waiting', so this will
  // be false and we will NOT relaunch a new board by accident.
  const bothSeated = !!(black && white && black.id !== white.id);
  const matchLive = bothSeated && room.status === 'playing';

  // Keep our own spectator registration in sync with the seat state: seated
  // players are NOT spectators, everyone else in the room is.
  const iAmSeated = !!(black && black.id === session.userId) || !!(white && white.id === session.userId);
  setSpectatorEntry(roomId, !iAmSeated);
  renderSpectatorNotice(iAmSeated, matchLive);

  // Chat room (one shared channel for the whole room). While a board is live it
  // carries its own chat panel beside the board, so the room's panel is released
  // to avoid two sets of listeners on the same messages.
  const myChatRole = (black && black.id === session.userId)
    ? 'black'
    : (white && white.id === session.userId ? 'white' : 'spectator');
  if (matchLive) {
    destroyRoomChat();
  } else {
    ensureRoomChat(roomId, myChatRole, session.username);
  }

  if (tipEl) {
    if (bothSeated) {
      tipEl.textContent = iAmSeated
        ? '雙方已就座，開始對局！'
        : '對局進行中，您正在旁觀此局。';
    } else {
      tipEl.textContent = '請選擇您的陣營以開始對局...';
    }
  }

  if (matchLive) {
    const mySeat = black.id === session.userId ? 'black' : (white.id === session.userId ? 'white' : 'spectator');
    startOnlineMatch(roomId, room, mySeat);
  } else {
    // Not in a live match: make sure the online game view is closed and we are
    // showing the room view (covers the post-game return-to-room transition).
    document.body.classList.remove('online-gomoku');
    if (window.__onlineMatchStarted) {
      window.__onlineMatchStarted = null;
      if (typeof window.__teardownOnlineGomoku === 'function') window.__teardownOnlineGomoku();
      if (typeof window.__showRoomRoute === 'function') window.__showRoomRoute();
    }
  }
}

// Register / unregister this client in the room's spectator list. Called from
// renderRoomView so the list always matches the current seat state, with an
// internal guard so repeated renders do not spam the database.
function setSpectatorEntry(roomId, active) {
  if (!roomId || !session.username) return;
  if (active) {
    if (session.spectatorEntryActive) return;
    session.spectatorEntryActive = true;
    const specRef = ref(db, `${GOMOKU_ROOMS_ROOT}/${roomId}/spectators/${session.userId}`);
    set(specRef, {
      name: session.username,
      joinedAt: session.spectatorJoinedAt || Date.now(),
      lastSeen: Date.now()
    }).catch(err => console.error('登記旁觀者失敗：', err));
    // If this tab vanishes, drop it from the list without waiting for cleanup.
    onDisconnect(specRef).remove();
  } else {
    if (!session.spectatorEntryActive) return;
    session.spectatorEntryActive = false;
    remove(ref(db, `${GOMOKU_ROOMS_ROOT}/${roomId}/spectators/${session.userId}`)).catch(() => {});
  }
}

// Draw the "you are only watching" notice in the room view. The list itself is
// rendered by the shared SpectatorList component (mounted in enterRoom), so the
// room view and the live board share one implementation.
function renderSpectatorNotice(iAmSeated, matchLive) {
  const noticeEl = document.getElementById('spectator-notice');
  if (!noticeEl) return;

  if (iAmSeated) {
    noticeEl.classList.add('hidden');
  } else {
    noticeEl.classList.remove('hidden');
    noticeEl.textContent = matchLive
      ? '您正在旁觀此局（未入座），無法走棋。'
      : '您目前在旁觀席，選擇黑方或白方即可加入對戰。';
  }
}

// The spectator list inside the room view (旁觀者 N).
let roomSpectatorList = null;

function mountRoomSpectatorList(roomId) {
  if (!roomId) return;
  if (!roomSpectatorList) {
    roomSpectatorList = new SpectatorList({ roomId, userId: session.userId, staleMs: ROOM_STALE_MS });
  }
  roomSpectatorList.mount({
    listEl: document.getElementById('spectator-list'),
    countEl: document.getElementById('spectator-count'),
    emptyText: '目前沒有旁觀者'
  });
}

function destroyRoomSpectatorList() {
  if (roomSpectatorList) {
    roomSpectatorList.destroy();
    roomSpectatorList = null;
  }
}

// The chat panel inside the room view (one shared channel for everyone).
let roomChatPanel = null;
let roomChatRole = null;

function ensureRoomChat(roomId, role, username) {
  if (!roomId) return;
  const mountEl = document.getElementById('room-chat-mount');
  if (!mountEl) return;

  if (!roomChatPanel) {
    roomChatPanel = new ChatPanel({ roomId, userId: session.userId, username, role });
    roomChatPanel.mount(mountEl);
    roomChatRole = role;
    return;
  }
  // Keep the identity badge / hint in step when we take or leave a seat.
  if (roomChatRole !== role) {
    roomChatPanel.setRole(role);
    roomChatRole = role;
  }
}

function destroyRoomChat() {
  if (roomChatPanel) {
    roomChatPanel.destroy();
    roomChatPanel = null;
    roomChatRole = null;
  }
}

async function startOnlineMatch(roomId, room, role) {
  // Guard against starting twice (renderRoomView can fire repeatedly).
  if (window.__onlineMatchStarted === roomId + ':' + role) return;
  window.__onlineMatchStarted = roomId + ':' + role;

  // Mark the page as online-gomoku so the wider layout (board + side record
  // panel) can scale up without squeezing the board on desktops.
  document.body.classList.add('online-gomoku');

  try {
    // Pass our display name along so the board's chat can tag our messages
    // (spectators are not part of room.blackPlayer/whitePlayer, so it cannot be
    // derived from the room object alone).
    const payload = { roomId, username: session.username, ...room };
    console.log('[Gomoku Online] startOnlineMatch payload:', { 
      roomId, 
      username: session.username, 
      roomKeys: Object.keys(room || {}),
      blackPlayer: room?.blackPlayer,
      whitePlayer: room?.whitePlayer,
      role 
    });
    if (typeof window.__launchOnlineGomoku === 'function') {
      await window.__launchOnlineGomoku(payload, session.userId, role);
    } else {
      const { launchOnlineGomoku } = await import('../main.js');
      await launchOnlineGomoku(payload, session.userId, role);
    }
  } catch (err) {
    console.error('啟動線上對局失敗：', err);
    window.__onlineMatchStarted = null;
    document.body.classList.remove('online-gomoku');
  }
}

export function setupRoomActionButtons() {
  // Room view uses Chinese Chess button IDs
  const btnBlack = document.getElementById('btn-join-red');   // "紅方" slot -> 黑方
  const btnWhite = document.getElementById('btn-join-black'); // "黑方" slot -> 白方
  const btnLeave = document.getElementById('btn-leave-room');

  if (btnBlack) btnBlack.onclick = () => joinSeat('black');
  if (btnWhite) btnWhite.onclick = () => joinSeat('white');
  if (btnLeave) btnLeave.onclick = () => handleLeaveRoom();
}

// Reset a room after a game finishes: clear both seats, mark it waiting again,
// and reset the shared game state to a fresh board (no lingering result). This
// keeps players INSIDE the room so they can re-select a side and play again,
// instead of being forced back to the lobby. Spectators stay as spectators.
function resetRoomAfterGame(roomId) {
  if (!roomId) return;
  // The board is being closed: drop the online-only layout class so the lobby
  // and local games do not inherit the widened online board layout.
  document.body.classList.remove('online-gomoku');
  const roomRef = ref(db, `${GOMOKU_ROOMS_ROOT}/${roomId}`);
  update(roomRef, {
    blackPlayer: null,
    whitePlayer: null,
    status: 'waiting',
    lastInteraction: Date.now()
  }).catch(err => console.error('重置對局桌失敗：', err));

  // Reset the shared board so a fresh game can begin cleanly.
  const fresh = getInitialBoard();
  set(ref(db, `${GOMOKU_ROOMS_ROOT}/${roomId}/gameState`), {
    board: fresh,
    turn: BLACK,
    lastMove: null,
    moveCount: 0,
    history: [],
    moves: []
  }).catch(err => console.error('重置棋盤失敗：', err));

  // Also drop any pending request so it can't leak into the next game.
  remove(ref(db, `${GOMOKU_ROOMS_ROOT}/${roomId}/request`)).catch(() => {});
}

// Called by the online Gomoku controller when a game ends (win/lose/draw).
// It tears down the game view and returns everyone (players + spectators) to
// the room view where the seats have been cleared.
window.__onOnlineGomokuGameEnded = (roomId) => {
  resetRoomAfterGame(roomId);
  // renderRoomView (driven by the room listener) will see status !== 'playing'
  // and tear the board down / restore the room view for every client.
};

export function joinSeat(color) {
  if (!session.roomId) return;
  const seatKey = color === 'black' ? 'blackPlayer' : 'whitePlayer';
  const otherSeatKey = color === 'black' ? 'whitePlayer' : 'blackPlayer';
  const roomRef = ref(db, `${GOMOKU_ROOMS_ROOT}/${session.roomId}`);
  const seatRef = ref(db, `${GOMOKU_ROOMS_ROOT}/${session.roomId}/${seatKey}`);

  // Use a transaction for atomic check-and-set to prevent race conditions
  runTransaction(seatRef, (current) => {
    // If seat is taken by someone else, abort
    if (current && current.id !== session.userId) {
      return; // abort transaction
    }
    // If seat is taken by us, no change needed
    if (current && current.id === session.userId) {
      return; // abort transaction (no change)
    }
    // Seat is empty, claim it
    return { id: session.userId, name: session.username };
  }).then((result) => {
    if (!result.committed) {
      // Transaction aborted - seat was taken by someone else or already ours
      get(seatRef).then(snap => {
        if (snap.exists() && snap.val().id !== session.userId) {
          showToast('該座位已被其他玩家佔用。');
        }
      }).catch(() => {});
      return;
    }

    // Seat claimed successfully, now update room status and other seat if needed
    return get(roomRef).then(snap => {
      if (!snap.exists()) {
        showToast('此對局桌已不存在。');
        handleLeaveRoom();
        return;
      }
      const room = snap.val();
      const otherSeat = room[otherSeatKey];

      // Don't allow a different player with the same name as the opposite seat.
      if (otherSeat && otherSeat.id !== session.userId && otherSeat.name === session.username) {
        // Rollback our seat claim
        remove(seatRef).catch(() => {});
        showToast('此房間已有相同名稱的玩家，請更換名稱後再加入。');
        return;
      }

      // If I currently occupy the OPPOSITE seat, this is a side swap: vacate it
      const updates = {
        lastInteraction: Date.now()
      };
      if (otherSeat && otherSeat.id === session.userId) {
        updates[otherSeatKey] = null;
      }

      // After the move, a match is "playing" only if the opposite seat is held by
      // another player (not by me, and not empty).
      const opponentPresent = !!(otherSeat && otherSeat.id !== session.userId);
      updates.status = opponentPresent ? 'playing' : 'waiting';

      session.role = color;
      // Once seated we are a player, not a spectator.
      setSpectatorEntry(session.roomId, false);
      return update(roomRef, updates);
    });
  }).catch(err => {
    console.error('入座失敗：', err);
    showToast('入座失敗，請稍後再試。');
  });
}

function handleLeaveRoom(skipNavigation = false) {
  stopRoomHeartbeat();
  document.body.classList.remove('online-gomoku');
  if (session.roomUnsubscribe) {
    session.roomUnsubscribe();
    session.roomUnsubscribe = null;
  }
  window.__onlineMatchStarted = null;

  const roomId = session.roomId;
  session.roomId = null;
  session.role = null;

  // Leave the spectator list before releasing the seat below.
  if (roomId && session.spectatorEntryActive) {
    remove(ref(db, `${GOMOKU_ROOMS_ROOT}/${roomId}/spectators/${session.userId}`)).catch(() => {});
  }
  session.spectatorEntryActive = false;

  // Drop the room view's live widgets along with their Firebase listeners.
  destroyRoomChat();
  destroyRoomSpectatorList();

  // Release any seat we held, and delete the room if we were its host and
  // it would be left empty. This makes rooms disappear promptly on leave.
  if (roomId) {
    const roomRef = ref(db, `${GOMOKU_ROOMS_ROOT}/${roomId}`);
    get(roomRef).then(snap => {
      if (!snap.exists()) return;
      const room = snap.val();
      const updates = {};
      if (room.blackPlayer && room.blackPlayer.id === session.userId) updates.blackPlayer = null;
      if (room.whitePlayer && room.whitePlayer.id === session.userId) updates.whitePlayer = null;

      // If I walked out mid-match, the game is no longer "playing": a seat is
      // now empty, so put the table back to waiting instead of leaving it
      // listed as 對戰中 for everyone else.
      if (updates.blackPlayer === null || updates.whitePlayer === null) {
        updates.status = 'waiting';
      }

      // The room is only kept while at least one person remains inside it
      // (a seated player or a spectator), regardless of who the host is.
      const otherSpectators = Object.keys(room.spectators || {}).filter(uid => uid !== session.userId);
      const remainingBlack = room.blackPlayer && room.blackPlayer.id !== session.userId ? room.blackPlayer : null;
      const remainingWhite = room.whitePlayer && room.whitePlayer.id !== session.userId ? room.whitePlayer : null;
      const willBeEmpty = !remainingBlack && !remainingWhite && otherSpectators.length === 0;

      if (willBeEmpty) {
        return remove(roomRef);
      }
      updates.lastInteraction = Date.now();
      return update(roomRef, updates);
    }).catch(err => console.error('離開對局桌失敗：', err));
  }

  // Return to the lobby view (unless the caller controls navigation).
  if (!skipNavigation) {
    navigate('__returnToOnlineLobby', 'returnToOnlineLobby');
  }
}

export function enterRoom(roomId) {
  session.roomId = roomId;
  session.role = null;
  session.spectatorEntryActive = false;
  session.spectatorJoinedAt = Date.now();
  window.__onlineMatchStarted = null;
  goToRoomView();
  attachRoomListener(roomId);
  startRoomHeartbeat(roomId);
  // Register ourselves as a spectator right away; if we take a seat the room
  // listener / joinSeat will remove us from the list again.
  setSpectatorEntry(roomId, true);
  // Live spectator list + chat panel for this room.
  mountRoomSpectatorList(roomId);
  ensureRoomChat(roomId, 'spectator', session.username);
}

// While a player is inside a room, keep its lastInteraction fresh so the
// stale-room cleanup doesn't remove a room that's legitimately waiting.
let roomHeartbeat = null;

// Refresh the room's activity timestamp (and our spectator heartbeat) so the
// stale-room cleanup keeps a room that still has a live participant.
export function touchCurrentRoom(roomId) {
  if (!roomId || session.roomId !== roomId) return;
  update(ref(db, `${GOMOKU_ROOMS_ROOT}/${roomId}`), { lastInteraction: Date.now() }).catch(() => {});
  if (session.username && session.spectatorEntryActive) {
    update(ref(db, `${GOMOKU_ROOMS_ROOT}/${roomId}/spectators/${session.userId}`), {
      name: session.username,
      joinedAt: session.spectatorJoinedAt || Date.now(),
      lastSeen: Date.now()
    }).catch(() => {});
  }
}

function startRoomHeartbeat(roomId) {
  stopRoomHeartbeat();
  const touch = () => touchCurrentRoom(roomId);
  touch();
  roomHeartbeat = setInterval(touch, 10000);
}
function stopRoomHeartbeat() {
  if (roomHeartbeat) clearInterval(roomHeartbeat);
  roomHeartbeat = null;
}

// Expose the lobby "進入對局桌" button handler used in the rendered list.
window.joinRoom = (roomId) => enterRoom(roomId);

// Let main.js trigger a clean seat/room release when navigating away via the
// back/home buttons (without going through the in-room "離開對局桌" button).
window.__leaveOnlineRoom = () => {
  if (session.roomId) handleLeaveRoom(true);
};
// #endregion