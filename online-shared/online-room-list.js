// #region Lobby room list: realtime browser, stale-room cleanup and creation (parameterized)
import {
  ref, get, remove, onValue, push, set
} from 'firebase/database';
import { getDb, getSession, getConfig, ONLINE_WINDOW_MS, PRESENCE_RETENTION_MS, ROOM_OWNER_GRACE_MS, ROOM_CREATE_GRACE_MS, ROOM_STALE_MS } from './online-context.js';

export function createRoomListModule(config) {
  const { paths, roomDisplayPrefix, seatLabels, statusLabels, enterRoomFn, roleShort } = config;

  // Derive role strings from seatLabels (e.g., 'redPlayer' -> 'red', 'blackPlayer' -> 'black')
  const roleFromSeatLabel = (label) => label.replace(/Player$/i, '').toLowerCase();
  const role1 = roleFromSeatLabel(seatLabels.PLAYER_1);
  const role2 = roleFromSeatLabel(seatLabels.PLAYER_2);

  // Display names for seat labels
  const displayName1 = roleShort ? roleShort(role1) : role1;
  const displayName2 = roleShort ? roleShort(role2) : role2;

  let lobbyListenersAttached = false;
  let lobbyRoomsUnsub = null;
  let lobbyUsersUnsub = null;

  function initLobbyListeners() {
    const container = document.getElementById('room-list-container');
    const onlineCountBadge = document.getElementById('online-count-badge');

    if (lobbyListenersAttached) return;
    lobbyListenersAttached = true;

    const roomsRef = ref(getDb(), paths.rooms);
    const usersRef = ref(getDb(), paths.onlineUsers);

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

    const isPresent = (user) => !!(user && now - (user.lastSeen || 0) < ROOM_OWNER_GRACE_MS);

    snapshot.forEach(child => {
      const room = child.val();
      const roomId = child.key;

      const player1Present = !!(room[seatLabels.PLAYER_1] && isPresent(users[room[seatLabels.PLAYER_1].id]));
      const player2Present = !!(room[seatLabels.PLAYER_2] && isPresent(users[room[seatLabels.PLAYER_2].id]));
      const hostPresent = !!(room.hostId && isPresent(users[room.hostId.id]));

      const spectators = room.spectators || {};
      const spectatorCount = Object.keys(spectators).filter(uid => {
        const s = spectators[uid] || {};
        return isPresent(users[uid]) || (now - (s.lastSeen || 0) < ROOM_OWNER_GRACE_MS);
      }).length;

      const createdRecently = now - (room.lastInteraction || 0) < ROOM_CREATE_GRACE_MS;
      const roomStale = now - (room.lastInteraction || 0) > ROOM_STALE_MS;

      const roomEmpty = !room[seatLabels.PLAYER_1] && !room[seatLabels.PLAYER_2] && Object.keys(spectators).length === 0;
      const nobodyPresent = !player1Present && !player2Present && !hostPresent && spectatorCount === 0;
      if (!createdRecently && (roomEmpty || (nobodyPresent && roomStale))) {
        remove(ref(getDb(), `${paths.rooms}/${roomId}`)).catch(err => {
          console.error('Delete empty room failed:', err);
        });
        return;
      }

      visibleRooms++;

      const player1Name = player1Present ? room[seatLabels.PLAYER_1].name : '等待加入';
      const player2Name = player2Present ? room[seatLabels.PLAYER_2].name : '等待加入';
      const statusText = room.status === 'waiting' ? statusLabels.waiting : statusLabels.playing;

      const item = document.createElement('div');
      item.className = 'room-item';
      const rawName = room.roomName;
      const displayName = (rawName && rawName !== 'undefined') ? rawName : `${roomDisplayPrefix} #${roomId.slice(-6)}`;
      item.innerHTML = `
        <div>
          <strong>${displayName}</strong>
          <div style="font-size:0.85rem; color:#ccc;">${displayName1}：${player1Name} | ${displayName2}：${player2Name} | 狀態：${statusText} | 旁觀：${spectatorCount}</div>
        </div>
        <button class="btn-primary" data-room-id="${roomId}">進入對局桌</button>
      `;
      item.querySelector('button').addEventListener('click', () => enterRoomFn(roomId));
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
      const roomsRef = ref(getDb(), paths.rooms);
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
        alert('您同時只能建立最多 2 張對局桌！');
        return;
      }

      const nextTableNum = maxTableNum + 1;
      const tableNumberStr = String(nextTableNum).padStart(3, '0');
      newRoomRef = push(roomsRef);
      session.roomId = newRoomRef.key;

      await set(newRoomRef, {
        roomName: `${roomDisplayPrefix} #${tableNumberStr}`,
        hostId: session.userId,
        [seatLabels.PLAYER_1]: null,
        [seatLabels.PLAYER_2]: null,
        spectators: {},
        status: 'waiting',
        lastInteraction: Date.now()
      });

      enterRoomFn(session.roomId);
    } catch (err) {
      session.roomId = null;
      console.error('Create room failed:', err);
      alert('建立對局桌失敗，請稍後再試。');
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
    lobbyListenersAttached = false;
  }

  return { initLobbyListeners, createNewRoom, resetLobbyListeners };
}
// #endregion