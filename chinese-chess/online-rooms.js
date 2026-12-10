// #region Room view, seating, spectator/chat widgets and match lifecycle
import {
  ref, get, set, update, remove, onValue, onDisconnect
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";
import { db, session, ROOM_STALE_MS } from './online-context.js';
import { getInitialBoard, RED } from './rules.js';
import { ChatPanel, SpectatorList } from './chat.js';
import { navigate, goToRoomView } from './online-navigation.js';

// Keep a single room listener so we can unsubscribe when leaving/re-entering.
export function attachRoomListener(roomId) {
  if (session.roomUnsubscribe) {
    session.roomUnsubscribe();
    session.roomUnsubscribe = null;
  }
  const roomRef = ref(db, `rooms/${roomId}`);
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
  const btnRed = document.getElementById('btn-join-red');
  const btnBlack = document.getElementById('btn-join-black');

  if (titleEl) titleEl.textContent = room.roomName || '對局桌';

  const red = room.redPlayer;
  const black = room.blackPlayer;

  if (hostNameEl) hostNameEl.textContent = red ? red.name : '等待加入';
  if (guestNameEl) guestNameEl.textContent = black ? black.name : '等待加入';
  if (hostStatusEl) {
    hostStatusEl.textContent = red ? '已入座' : '空位';
    hostStatusEl.className = 'opponent-status ' + (red ? 'online' : 'offline');
  }
  if (guestStatusEl) {
    guestStatusEl.textContent = black ? '已入座' : '空位';
    guestStatusEl.className = 'opponent-status ' + (black ? 'online' : 'offline');
  }

  // Disable a seat button if that seat is taken by someone else.
  if (btnRed) btnRed.disabled = !!(red && red.id !== session.userId);
  if (btnBlack) btnBlack.disabled = !!(black && black.id !== session.userId);

  // A match is only "live" when BOTH distinct players hold the two seats AND
  // the room is marked playing (i.e. a game is actually in progress). After a
  // game ends we clear the seats and reset the room to 'waiting', so this will
  // be false and we will NOT relaunch a new board by accident.
  const bothSeated = !!(red && black && red.id !== black.id);
  const matchLive = bothSeated && room.status === 'playing';

  // Keep our own spectator registration in sync with the seat state: seated
  // players are NOT spectators, everyone else in the room is.
  const iAmSeated = !!(red && red.id === session.userId) || !!(black && black.id === session.userId);
  setSpectatorEntry(roomId, !iAmSeated);
  renderSpectatorNotice(iAmSeated, matchLive);

  // Chat room (one shared channel for the whole room). While a board is live it
  // carries its own chat panel beside the board, so the room's panel is released
  // to avoid two sets of listeners on the same messages.
  const myChatRole = (red && red.id === session.userId)
    ? 'red'
    : (black && black.id === session.userId ? 'black' : 'spectator');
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
    const mySeat = red.id === session.userId ? 'red' : (black.id === session.userId ? 'black' : 'spectator');
    startOnlineMatch(roomId, room, mySeat);
  } else {
    // Not in a live match: make sure the online game view is closed and we are
    // showing the room view (covers the post-game return-to-room transition).
    document.body.classList.remove('online-chess');
    if (window.__onlineMatchStarted) {
      window.__onlineMatchStarted = null;
      if (typeof window.__teardownOnlineChess === 'function') window.__teardownOnlineChess();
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
    const specRef = ref(db, `rooms/${roomId}/spectators/${session.userId}`);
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
    remove(ref(db, `rooms/${roomId}/spectators/${session.userId}`)).catch(() => {});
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
      : '您目前在旁觀席，選擇紅方或黑方即可加入對戰。';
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

  // Mark the page as online-chess so the wider layout (board + side record
  // panel) can scale up without squeezing the board on desktops.
  document.body.classList.add('online-chess');

  try {
    // Pass our display name along so the board's chat can tag our messages
    // (spectators are not part of room.redPlayer/blackPlayer, so it cannot be
    // derived from the room object alone).
    const payload = { roomId, username: session.username, ...room };
    if (typeof window.__launchOnlineChess === 'function') {
      await window.__launchOnlineChess(payload, session.userId, role);
    } else {
      const { launchOnlineChess } = await import('../main.js');
      await launchOnlineChess(payload, session.userId, role);
    }
  } catch (err) {
    console.error('啟動線上對局失敗：', err);
    window.__onlineMatchStarted = null;
    document.body.classList.remove('online-chess');
  }
}

export function setupRoomActionButtons() {
  const btnRed = document.getElementById('btn-join-red');
  const btnBlack = document.getElementById('btn-join-black');
  const btnLeave = document.getElementById('btn-leave-room');

  if (btnRed) btnRed.onclick = () => joinSeat('red');
  if (btnBlack) btnBlack.onclick = () => joinSeat('black');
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
  document.body.classList.remove('online-chess');
  const roomRef = ref(db, `rooms/${roomId}`);
  update(roomRef, {
    redPlayer: null,
    blackPlayer: null,
    status: 'waiting',
    lastInteraction: Date.now()
  }).catch(err => console.error('重置對局桌失敗：', err));

  // Reset the shared board so a fresh game can begin cleanly.
  const fresh = getInitialBoard();
  set(ref(db, `rooms/${roomId}/gameState`), {
    board: fresh,
    turn: RED,
    lastMove: null,
    moveCount: 0,
    history: [],
    moves: []
  }).catch(err => console.error('重置棋盤失敗：', err));

  // Also drop any pending request so it can't leak into the next game.
  remove(ref(db, `rooms/${roomId}/request`)).catch(() => {});
}

// Called by the online chess controller when a game ends (win/lose/draw).
// It tears down the game view and returns everyone (players + spectators) to
// the room view where the seats have been cleared.
window.__onOnlineGameEnded = (roomId) => {
  resetRoomAfterGame(roomId);
  // renderRoomView (driven by the room listener) will see status !== 'playing'
  // and tear the board down / restore the room view for every client.
};

export function joinSeat(color) {
  if (!session.roomId) return;
  const seatKey = color === 'red' ? 'redPlayer' : 'blackPlayer';
  const otherSeatKey = color === 'red' ? 'blackPlayer' : 'redPlayer';
  const roomRef = ref(db, `rooms/${session.roomId}`);

  get(roomRef).then(snap => {
    if (!snap.exists()) {
      alert('此對局桌已不存在。');
      handleLeaveRoom();
      return;
    }
    const room = snap.val();
    const targetSeat = room[seatKey];       // the seat I want
    const otherSeat = room[otherSeatKey];    // the opposite seat

    // If I already hold the target seat, there is nothing to do.
    if (targetSeat && targetSeat.id === session.userId) {
      return;
    }
    // If someone else already holds the target seat, it's unavailable.
    if (targetSeat && targetSeat.id !== session.userId) {
      alert('該座位已被其他玩家佔用。');
      return;
    }
    // Don't allow a different player with the same name as the opposite seat.
    if (otherSeat && otherSeat.id !== session.userId && otherSeat.name === session.username) {
      alert('此房間已有相同名稱的玩家，請更換名稱後再加入。');
      return;
    }

    // If I currently occupy the OPPOSITE seat, this is a side swap: vacate it
    // first so I never hold both seats at once.
    const updates = {
      [seatKey]: { id: session.userId, name: session.username },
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
    update(roomRef, updates).catch(err => {
      console.error('入座寫入失敗（可能是 Firebase 寫入規則限制）：', err);
      alert('入座失敗，請確認 Firebase 允許寫入 rooms。');
    });
  }).catch(err => {
    console.error('入座失敗：', err);
    alert('入座失敗，請稍後再試。');
  });
}

function handleLeaveRoom(skipNavigation = false) {
  stopRoomHeartbeat();
  document.body.classList.remove('online-chess');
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
    remove(ref(db, `rooms/${roomId}/spectators/${session.userId}`)).catch(() => {});
  }
  session.spectatorEntryActive = false;

  // Drop the room view's live widgets along with their Firebase listeners.
  destroyRoomChat();
  destroyRoomSpectatorList();

  // Release any seat we held, and delete the room if we were its host and
  // it would be left empty. This makes rooms disappear promptly on leave.
  if (roomId) {
    const roomRef = ref(db, `rooms/${roomId}`);
    get(roomRef).then(snap => {
      if (!snap.exists()) return;
      const room = snap.val();
      const updates = {};
      if (room.redPlayer && room.redPlayer.id === session.userId) updates.redPlayer = null;
      if (room.blackPlayer && room.blackPlayer.id === session.userId) updates.blackPlayer = null;

      // If I walked out mid-match, the game is no longer "playing": a seat is
      // now empty, so put the table back to waiting instead of leaving it
      // listed as 對戰中 for everyone else.
      if (updates.redPlayer === null || updates.blackPlayer === null) {
        updates.status = 'waiting';
      }

      // The room is only kept while at least one person remains inside it
      // (a seated player or a spectator), regardless of who the host is.
      const otherSpectators = Object.keys(room.spectators || {}).filter(uid => uid !== session.userId);
      const remainingRed = room.redPlayer && room.redPlayer.id !== session.userId ? room.redPlayer : null;
      const remainingBlack = room.blackPlayer && room.blackPlayer.id !== session.userId ? room.blackPlayer : null;
      const willBeEmpty = !remainingRed && !remainingBlack && otherSpectators.length === 0;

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
  update(ref(db, `rooms/${roomId}`), { lastInteraction: Date.now() }).catch(() => {});
  if (session.username && session.spectatorEntryActive) {
    update(ref(db, `rooms/${roomId}/spectators/${session.userId}`), {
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
