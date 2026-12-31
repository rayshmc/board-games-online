// #region Lobby room list: realtime browser, stale-room cleanup and creation (parameterized)
import {
  ref, get, remove, onValue, push, set, runTransaction
} from 'firebase/database';
import { getDb, getSession, getConfig, ONLINE_WINDOW_MS, PRESENCE_RETENTION_MS, ROOM_OWNER_GRACE_MS, ROOM_CREATE_GRACE_MS, ROOM_STALE_MS } from './online-context.js';
import { roomBelongsToGame } from './online-paths.js';

export function createRoomListModule(config) {
  const { paths, gamePrefix, roomDisplayPrefix, seatLabels, statusLabels, enterRoomFn, roleShort } = config;

  // Derive role strings from seatLabels (e.g., 'redPlayer' -> 'red', 'blackPlayer' -> 'black')
  const roleFromSeatLabel = (label) => label.replace(/Player$/i, '').toLowerCase();
  const seats = Object.keys(seatLabels).sort().map(key => seatLabels[key]);
  const displayNames = seats.map(roleFromSeatLabel).map(role => roleShort ? roleShort(role) : role);

  let lobbyListenersAttached = false;
  let lobbyRoomsUnsub = null;
  let lobbyUsersUnsub = null;

  // Debounce timer for cleanAndRenderRooms to prevent flickering from dual listeners
  let renderDebounceTimer = null;
  const RENDER_DEBOUNCE_MS = 50;

  function initLobbyListeners() {
    const container = document.getElementById('room-list-container');
    const onlineCountBadge = document.getElementById('online-count-badge');

    if (lobbyListenersAttached) return;
    lobbyListenersAttached = true;

    const roomsRef = ref(getDb(), paths.rooms);
    const usersRef = ref(getDb(), paths.onlineUsers);

    // Track both states to avoid race conditions
    let cachedUsers = null;
    let cachedRooms = null;

    function tryRender() {
      // Wait until both listeners have delivered an initial snapshot.
      if (cachedUsers === null || cachedRooms === null) return;
      // Debounce to prevent flickering from dual listeners firing rapidly.
      if (renderDebounceTimer) clearTimeout(renderDebounceTimer);
      renderDebounceTimer = setTimeout(() => {
        renderDebounceTimer = null;
        cleanAndRenderRooms(cachedRooms, cachedUsers, Date.now(), container);
      }, RENDER_DEBOUNCE_MS);
    }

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
          removedUids.push(uid);
          remove(ref(getDb(), `${paths.onlineUsers}/${uid}`)).catch(() => {});
        }
      });

      if (removedUids.length) {
        get(ref(getDb(), paths.takenNames)).then(nameSnap => {
          const names = nameSnap.val() || {};
          Object.keys(names).forEach(key => {
            if (removedUids.includes(names[key])) {
              remove(ref(getDb(), `${paths.takenNames}/${key}`)).catch(() => {});
            }
          });
        }).catch(() => {});
      }

      if (onlineCountBadge) onlineCountBadge.textContent = `線上玩家: ${activeOnlineCount}`;

      cachedUsers = users;
      tryRender();
    });

    lobbyRoomsUnsub = onValue(roomsRef, (roomSnap) => {
      cachedRooms = roomSnap;
      tryRender();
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

    // Use different grace periods: ROOM_OWNER_GRACE_MS (30s) for host, ONLINE_WINDOW_MS (20s) for participants
    const isPresent = (user, graceMs = ROOM_OWNER_GRACE_MS) => !!(user && now - (user.lastSeen || 0) < graceMs);

    snapshot.forEach(child => {
      const room = child.val();
      const roomId = child.key;

      // Shared `rooms` node holds every game; only render/clean our own game.
      if (!roomBelongsToGame(room, gamePrefix)) return;

      // Participants (players) use ONLINE_WINDOW_MS (20s), host uses ROOM_OWNER_GRACE_MS (30s)
      const players = seats.map(seat => room[seat]);
      const present = players.map(player => player && isPresent(users[player.id], ONLINE_WINDOW_MS));
      const hostPresent = !!(room.hostId && isPresent(users[room.hostId.id], ROOM_OWNER_GRACE_MS));

      const spectators = room.spectators || {};
      const spectatorCount = Object.keys(spectators).filter(uid => {
        const s = spectators[uid] || {};
        // Spectators use ONLINE_WINDOW_MS (20s) like other participants
        return isPresent(users[uid], ONLINE_WINDOW_MS) || (now - (s.lastSeen || 0) < ONLINE_WINDOW_MS);
      }).length;

      const createdRecently = now - (room.lastInteraction || 0) < ROOM_CREATE_GRACE_MS;
      const roomStale = now - (room.lastInteraction || 0) > ROOM_STALE_MS;

      const roomEmpty = !players.some(Boolean) && Object.keys(spectators).length === 0;
      const nobodyPresent = !present.some(Boolean) && !hostPresent && spectatorCount === 0;
      if (!createdRecently && (roomEmpty || (nobodyPresent && roomStale))) {
        remove(ref(getDb(), `${paths.rooms}/${roomId}`)).catch(err => {
          console.error('Delete empty room failed:', err);
          if (err.code === 'PERMISSION_DENIED') {
            console.warn('Room deletion blocked by Firebase Rules - insufficient permissions');
          }
        });
        return;
      }

      visibleRooms++;

      const playerText = players.map((player, i) =>
        `${displayNames[i]}：${present[i] ? player.name : '等待加入'}`).join(' | ');
      const statusText = room.status === 'playing' && players.every(Boolean) ? statusLabels.playing : statusLabels.waiting;

      const item = document.createElement('div');
      item.className = 'room-item';
      const rawName = room.roomName;
      const displayName = (rawName && rawName !== 'undefined') ? rawName : `${roomDisplayPrefix} #${roomId.slice(-6)}`;
            // Build DOM elements safely to prevent XSS
      const div = document.createElement('div');
      
      const strong = document.createElement('strong');
      strong.textContent = displayName;
      div.appendChild(strong);
      
      const detailDiv = document.createElement('div');
      detailDiv.style.fontSize = '0.85rem';
      detailDiv.style.color = '#ccc';
      detailDiv.textContent = `${playerText} | 狀態：${statusText} | 旁觀：${spectatorCount}`;
      div.appendChild(detailDiv);

      item.appendChild(div);

      const button = document.createElement('button');
      button.className = 'btn-primary';
      button.setAttribute('data-room-id', roomId);
      button.textContent = '進入對局桌';
      button.addEventListener('click', () => enterRoomFn(roomId));
      item.appendChild(button);
      container.appendChild(item);
    });

    if (visibleRooms === 0) {
      container.innerHTML = '<div style="text-align:center; padding:10px; color:#aaa;">目前沒有對局桌，請自行建立！</div>';
    }
  }

  async function createNewRoom() {
    const session = getSession();
    let newRoomRef;
    try {
      // Atomically allocate the next table number using a Firebase transaction.
      // This prevents race conditions where two clients simultaneously read the
      // same maxTableNum and create rooms with duplicate table number suffixes.
      const counterRef = ref(getDb(), `${paths.rooms}/_tableCounter`);
      const counterResult = await runTransaction(counterRef, (current) => {
        return (current || 0) + 1;
      });
      const nextTableNum = counterResult.snapshot.val();
      const tableNumberStr = String(nextTableNum).padStart(3, '0');

      const roomsRef = ref(getDb(), paths.rooms);
      const newRoomRef = push(roomsRef);
      session.roomId = newRoomRef.key;

      await set(newRoomRef, {
        roomName: `${roomDisplayPrefix} #${tableNumberStr}`,
        game: gamePrefix,
        hostId: session.userId,
        [seatLabels.PLAYER_1]: null,
        [seatLabels.PLAYER_2]: null,
        ...(seatLabels.PLAYER_3 ? { [seatLabels.PLAYER_3]: null } : {}),
        spectators: {},
        status: 'waiting',
        lastInteraction: Date.now()
      });

      enterRoomFn(session.roomId);
    } catch (err) {
      session.roomId = null;
      console.error('Create room failed:', err);
      // Show specific error message for permission denied
      if (err.code === 'PERMISSION_DENIED') {
        alert('權限不足：無法建立對局桌，請確認 Firebase 安全規則允許寫入。');
      } else {
        alert('建立對局桌失敗，請稍後再試。');
      }
    }
  }

  function resetLobbyListeners() {
    if (lobbyRoomsUnsub) {
      lobbyRoomsUnsub();
      lobbyRoomsUnsub = null;
    }
    if (lobbyUsersUnsub) {
      lobbyUsersUnsub();
      lobbyUsersUnsub = null;
    }
    // Clear any pending debounced render
    if (renderDebounceTimer) {
      clearTimeout(renderDebounceTimer);
      renderDebounceTimer = null;
    }
    lobbyListenersAttached = false;
  }

  return { initLobbyListeners, createNewRoom, resetLobbyListeners };
}
// #endregion
