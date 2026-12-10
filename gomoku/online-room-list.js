// #region Lobby room list for Gomoku: realtime browser, stale-room cleanup and creation
// Mirrors chinese-chess/online-room-list.js but uses gomoku-rooms paths.
import {
  ref, get, remove, onValue, push, set
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";
import {
  db, session,
  ONLINE_WINDOW_MS, PRESENCE_RETENTION_MS,
  ROOM_OWNER_GRACE_MS, ROOM_CREATE_GRACE_MS, ROOM_STALE_MS,
  ONLINE_USERS_PATH, TAKEN_NAMES_PATH,
  GOMOKU_ROOMS_ROOT
} from './online-context.js';
import { enterRoom } from './online-rooms.js';
import { showToast } from './game.js';

let lobbyListenersAttached = false;
let lobbyRoomsUnsub = null;
let lobbyUsersUnsub = null;

export function initLobbyListeners() {
  const container = document.getElementById('room-list-container');
  const onlineCountBadge = document.getElementById('online-count-badge');

  // Attach the realtime listeners only once. Re-entering the lobby reuses them,
  // preventing duplicate lists / racing rebuilds that made joining unreliable.
  if (lobbyListenersAttached) return;
  lobbyListenersAttached = true;

  const roomsRef = ref(db, GOMOKU_ROOMS_ROOT);
  const usersRef = ref(db, ONLINE_USERS_PATH);

  lobbyUsersUnsub = onValue(usersRef, (snapshot) => {
    const users = snapshot.val() || {};
    const now = Date.now();
    let activeOnlineCount = 0;
    const removedUids = [];

    Object.keys(users).forEach(uid => {
      const lastSeen = users[uid].lastSeen || 0;
      if (now - lastSeen < ONLINE_WINDOW_MS) {
        activeOnlineCount++;
      } else if (now - lastSeen > PRESENCE_RETENTION_MS) {
        // Keep the presence node a little longer than the "online" window so
        // room retention can still read lastSeen during the 30s grace period.
        removedUids.push(uid);
        remove(ref(db, `${ONLINE_USERS_PATH}/${uid}`)).catch(() => {});
      }
    });

    // Release any usernames still owned by the removed (stale) users so the
    // names become available again if onDisconnect did not fire.
    if (removedUids.length) {
      get(ref(db, TAKEN_NAMES_PATH)).then(nameSnap => {
        const names = nameSnap.val() || {};
        Object.keys(names).forEach(key => {
          if (removedUids.includes(names[key])) {
            remove(ref(db, `${TAKEN_NAMES_PATH}/${key}`)).catch(() => {});
          }
        });
      }).catch(() => {});
    }

    if (onlineCountBadge) onlineCountBadge.textContent = `線上玩家: ${activeOnlineCount}`;

    // Reuse the same users snapshot for the room render.
    get(roomsRef).then(roomSnap => {
      cleanAndRenderRooms(roomSnap, users, now, container);
    });
  });

  lobbyRoomsUnsub = onValue(roomsRef, (roomSnap) => {
    get(usersRef).then(userSnap => {
      const users = userSnap.val() || {};
      const now = Date.now();
      cleanAndRenderRooms(roomSnap, users, now, container);
    });
  });
}

function cleanAndRenderRooms(snapshot, users, now, container) {
  if (!container) return;
  container.innerHTML = '';

  if (!snapshot.exists()) {
    container.innerHTML = '<div style="text-align:center; padding:10px; color:#aaa;">目前沒有對局桌，請自行建立！</div>';
    return;
  }

  let visibleRooms = 0;

  // A player counts as "still here" for room retention if they were seen within
  // the 30s grace window (covers a brief tab switch / reload / network blip).
  const isPresent = (user) => !!(user && now - (user.lastSeen || 0) < ROOM_OWNER_GRACE_MS);

  snapshot.forEach(child => {
    const room = child.val();
    const roomId = child.key;

    const blackPresent = !!(room.blackPlayer && isPresent(users[room.blackPlayer.id]));
    const whitePresent = !!(room.whitePlayer && isPresent(users[room.whitePlayer.id]));
    const hostPresent = !!(room.hostId && isPresent(users[room.hostId]));

    // Spectators are players too: a live spectator keeps the room alive.
    const spectators = room.spectators || {};
    const spectatorCount = Object.keys(spectators).filter(uid => {
      const s = spectators[uid] || {};
      return isPresent(users[uid]) || (now - (s.lastSeen || 0) < ROOM_OWNER_GRACE_MS);
    }).length;

    const createdRecently = now - (room.lastInteraction || 0) < ROOM_CREATE_GRACE_MS;
    const roomStale = now - (room.lastInteraction || 0) > ROOM_STALE_MS;

    // A room is empty when neither seat nor any spectator remains. A host who
    // is merely online in the lobby is NOT inside the room, so it must not keep
    // an empty room alive: delete it promptly once the last occupant leaves.
    // Fall back to the presence/staleness check for seated players who vanished
    // without releasing their seat.
    const roomEmpty = !room.blackPlayer && !room.whitePlayer && Object.keys(spectators).length === 0;
    const nobodyPresent = !blackPresent && !whitePresent && !hostPresent && spectatorCount === 0;
    if (!createdRecently && (roomEmpty || (nobodyPresent && roomStale))) {
      remove(ref(db, `${GOMOKU_ROOMS_ROOT}/${roomId}`)).catch(err => {
        console.error('刪除無人對局桌失敗（可能是 Firebase 寫入規則限制）：', err);
      });
      return;
    }

    visibleRooms++;

    const blackName = blackPresent ? room.blackPlayer.name : '等待加入';
    const whiteName = whitePresent ? room.whitePlayer.name : '等待加入';
    const statusText = room.status === 'waiting' ? '尋覓對手中' : '對戰中';

    const item = document.createElement('div');
    item.className = 'room-item';
    item.innerHTML = `
      <div>
        <strong>${room.roomName}</strong>
        <div style="font-size:0.85rem; color:#ccc;">黑：${blackName} | 白：${whiteName} | 狀態：${statusText} | 旁觀：${spectatorCount}</div>
      </div>
      <button class="btn-primary" data-room-id="${roomId}">進入對局桌</button>
    `;
    // Bind via addEventListener instead of inline onclick for reliability.
    item.querySelector('button').addEventListener('click', () => enterRoom(roomId));
    container.appendChild(item);
  });

  if (visibleRooms === 0) {
    container.innerHTML = '<div style="text-align:center; padding:10px; color:#aaa;">目前沒有對局桌，請自行建立！</div>';
  }
}

export async function createNewRoom() {
  let newRoomRef;
  try {
    const roomsRef = ref(db, GOMOKU_ROOMS_ROOT);
    const snapshot = await get(roomsRef);
    let myRoomCount = 0;
    let maxTableNum = 0;

    if (snapshot.exists()) {
      snapshot.forEach(child => {
        const room = child.val();
        if (room.hostId === session.userId) {
          myRoomCount++;
        }
        const match = room.roomName && room.roomName.match(/#(\d+)/);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxTableNum) maxTableNum = num;
        }
      });
    }

    if (myRoomCount >= 2) {
      showToast('您同時只能建立最多 2 張對局桌！');
      return;
    }

    const nextTableNum = maxTableNum + 1;
    const tableNumberStr = String(nextTableNum).padStart(3, '0');
    newRoomRef = push(roomsRef);
    session.roomId = newRoomRef.key;

    // NOTE: deliberately do NOT hard-delete the room on disconnect. Doing so
    // wiped a room the instant its host switched tabs or reloaded. The room is
    // instead kept for the 30s grace and removed by cleanAndRenderRooms once
    // every participant has been gone for longer than that.
    await set(newRoomRef, {
      roomName: `對局桌 #${tableNumberStr}`,
      hostId: session.userId,
      blackPlayer: null,
      whitePlayer: null,
      spectators: {},
      status: 'waiting',
      lastInteraction: Date.now()
    });

    // After a successful create, go straight into the room view.
    showToast('對局桌已建立，正在進入...');
    enterRoom(session.roomId);
  } catch (err) {
    session.roomId = null;
    console.error('建立對局桌失敗：', err);
    showToast('建立對局桌失敗，請稍後再試。');
  }
}

// Export reset function for logout/session expiry scenarios
export function resetLobbyListeners() {
  if (lobbyRoomsUnsub) {
    lobbyRoomsUnsub();
    lobbyRoomsUnsub = null;
  }
  if (lobbyUsersUnsub) {
    lobbyUsersUnsub();
    lobbyUsersUnsub = null;
  }
  lobbyListenersAttached = false;
}
// #endregion