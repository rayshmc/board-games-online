// #region Room view, seating, spectator/chat widgets and match lifecycle (parameterized)
import {
  ref, get, set, update, remove, onValue, onDisconnect
} from 'firebase/database';
import { getDb, getSession, getConfig, ROOM_STALE_MS } from './online-context.js';
import { createChatWidgets } from './chat.js';
import { createNavigationModule } from './online-navigation.js';

export function createRoomsModule(config) {
  const { 
    paths, 
    seatLabels, 
    statusLabels, 
    roleShort,
    launchOnlineGameFn,
    onOnlineGameEndedHook,
    teardownOnlineGameHook,
    initialBoardFn,
    initialTurn,
    bodyClassOnline
  } = config;

  const { ChatPanel, SpectatorList } = createChatWidgets(config);

  // Create navigation module from config hooks
  const { goToRoomView, goToOnlineLobby } = createNavigationModule(config);

  // Derive role strings from seatLabels (e.g., 'redPlayer' -> 'red', 'blackPlayer' -> 'black')
  const roleFromSeatLabel = (label) => label.replace(/Player$/i, '').toLowerCase();
  const role1 = roleFromSeatLabel(seatLabels.PLAYER_1);
  const role2 = roleFromSeatLabel(seatLabels.PLAYER_2);

  // Display names for seat labels
  const displayName1 = roleShort ? roleShort(role1) : role1;
  const displayName2 = roleShort ? roleShort(role2) : role2;

  // Keep a single room listener so we can unsubscribe when leaving/re-entering.
  function attachRoomListener(roomId) {
    const session = getSession();
    if (session.roomUnsubscribe) {
      session.roomUnsubscribe();
      session.roomUnsubscribe = null;
    }
    const roomRef = ref(getDb(), `${paths.rooms}/${roomId}`);
    session.roomUnsubscribe = onValue(roomRef, (snap) => {
      if (!snap.exists()) {
        const wasCurrent = session.roomId;
        handleLeaveRoom(true);
        if (wasCurrent) goToOnlineLobby();
        return;
      }
      renderRoomView(roomId, snap.val());
    }, (err) => {
      console.error('Read room failed:', err);
    });
  }

  function renderRoomView(roomId, room) {
    const session = getSession();
    const titleEl = document.getElementById('room-title-display');
    const player1NameEl = document.getElementById('host-name-display');
    const player2NameEl = document.getElementById('guest-name-display');
    const player1StatusEl = document.getElementById('host-status');
    const player2StatusEl = document.getElementById('guest-status');
    const tipEl = document.getElementById('room-status-tip');
    // Use seat-btn elements by position (first = player 1, second = player 2)
    const seatBtns = document.querySelectorAll('.seat-btn');
    const btnPlayer1 = seatBtns[0];
    const btnPlayer2 = seatBtns[1];

    // Also update the seat labels (h4 elements) and button text dynamically
    const playerSlots = document.querySelectorAll('.player-slot');
    if (playerSlots.length >= 2 && btnPlayer1 && btnPlayer2) {
      const h4_1 = playerSlots[0].querySelector('h4');
      const h4_2 = playerSlots[1].querySelector('h4');
      if (h4_1) h4_1.textContent = displayName1 + '方';
      if (h4_2) h4_2.textContent = displayName2 + '方';
      btnPlayer1.textContent = '選擇' + displayName1 + '方';
      btnPlayer2.textContent = '選擇' + displayName2 + '方';
    }

    if (titleEl) {
      const rawName = room.roomName;
      titleEl.textContent = (rawName && rawName !== 'undefined') ? rawName : '對局桌';
    }

    const player1 = room[seatLabels.PLAYER_1];
    const player2 = room[seatLabels.PLAYER_2];

    if (player1NameEl) player1NameEl.textContent = player1 ? player1.name : '等待加入';
    if (player2NameEl) player2NameEl.textContent = player2 ? player2.name : '等待加入';
    if (player1StatusEl) {
      player1StatusEl.textContent = player1 ? '已入座' : '空位';
      player1StatusEl.className = 'opponent-status ' + (player1 ? 'online' : 'offline');
    }
    if (player2StatusEl) {
      player2StatusEl.textContent = player2 ? '已入座' : '空位';
      player2StatusEl.className = 'opponent-status ' + (player2 ? 'online' : 'offline');
    }

    if (btnPlayer1) btnPlayer1.disabled = !!(player1 && player1.id !== session.userId);
    if (btnPlayer2) btnPlayer2.disabled = !!(player2 && player2.id !== session.userId);

    const bothSeated = !!(player1 && player2 && player1.id !== player2.id);
    const matchLive = bothSeated && room.status === 'playing';

    const iAmSeated = !!(player1 && player1.id === session.userId) || !!(player2 && player2.id === session.userId);
    const canChooseSeat = !!(player1 && player1.id === session.userId)
      || !!(player2 && player2.id === session.userId)
      || !player1
      || !player2;
    const isSpectating = !iAmSeated && !canChooseSeat;
    setSpectatorEntry(roomId, isSpectating);
    renderSpectatorNotice(iAmSeated, isSpectating, matchLive);

    const myChatRole = (player1 && player1.id === session.userId)
      ? role1
      : (player2 && player2.id === session.userId ? role2 : (isSpectating ? 'spectator' : 'unseated'));
    if (matchLive) {
      destroyRoomChat();
    } else {
      ensureRoomChat(roomId, myChatRole, session.username);
    }

    if (tipEl) {
      if (bothSeated) {
        tipEl.textContent = iAmSeated
          ? '雙方已就座，開始對局！'
          : (matchLive ? '對局進行中，您正在旁觀此局。' : '座位已滿，您正在旁觀此桌。');
      } else {
        tipEl.textContent = iAmSeated ? '您已入座，等待對手加入...' : '請選擇您的陣營以開始對局...';
      }
    }

    if (matchLive) {
      const myRole = player1.id === session.userId ? role1 : (player2.id === session.userId ? role2 : 'spectator');
      startOnlineMatch(roomId, room, myRole);
    } else {
      document.body.classList.remove(bodyClassOnline);
      if (window.__onlineMatchStarted) {
        window.__onlineMatchStarted = null;
        if (typeof window[teardownOnlineGameHook] === 'function') window[teardownOnlineGameHook]();
        if (typeof window.__showRoomRoute === 'function') window.__showRoomRoute();
      }
    }
  }

  function setSpectatorEntry(roomId, active) {
    const session = getSession();
    if (!roomId || !session.username) return;
    if (active) {
      if (session.spectatorEntryActive) return;
      session.spectatorEntryActive = true;
      const specRef = ref(getDb(), `${paths.rooms}/${roomId}/spectators/${session.userId}`);
      set(specRef, {
        name: session.username,
        joinedAt: session.spectatorJoinedAt || Date.now(),
        lastSeen: Date.now()
      }).catch(err => console.error('Register spectator failed:', err));
      onDisconnect(specRef).remove();
    } else {
      if (!session.spectatorEntryActive) return;
      session.spectatorEntryActive = false;
      remove(ref(getDb(), `${paths.rooms}/${roomId}/spectators/${session.userId}`)).catch(() => {});
    }
  }

  function renderSpectatorNotice(iAmSeated, isSpectating, matchLive) {
    const noticeEl = document.getElementById('spectator-notice');
    if (!noticeEl) return;

    if (iAmSeated || !isSpectating) {
      noticeEl.classList.add('hidden');
    } else {
      noticeEl.classList.remove('hidden');
      noticeEl.textContent = matchLive
        ? '您正在旁觀此局（未入座），無法走棋。'
        : '此桌座位已滿，您正在旁觀。';
    }
  }

  let roomSpectatorList = null;

  function mountRoomSpectatorList(roomId) {
    if (!roomId) return;
    if (!roomSpectatorList) {
      roomSpectatorList = new SpectatorList({ roomId, userId: getSession().userId, staleMs: ROOM_STALE_MS });
    }
    roomSpectatorList.mount({
      listEl: document.getElementById('spectator-list'),
      countEl: document.getElementById('spectator-count'),
      emptyText: '目前沒有旁觀者',
      roomId
    });
  }

  function destroyRoomSpectatorList() {
    if (roomSpectatorList) {
      roomSpectatorList.destroy();
      roomSpectatorList = null;
    }
  }

  let roomChatPanel = null;
  let roomChatRole = null;

  function ensureRoomChat(roomId, role, username) {
    if (!roomId) return;
    const mountEl = document.getElementById('room-chat-mount');
    if (!mountEl) return;

    if (!roomChatPanel) {
      roomChatPanel = new ChatPanel({ roomId, userId: getSession().userId, username, role });
      roomChatPanel.mount(mountEl, roomId);
      roomChatRole = role;
      return;
    }
    if (roomChatPanel.roomId !== roomId) {
      roomChatPanel.mount(mountEl, roomId);
      roomChatRole = role;
      return;
    }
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
    if (window.__onlineMatchStarted === roomId + ':' + role) return;
    window.__onlineMatchStarted = roomId + ':' + role;

    document.body.classList.add(bodyClassOnline);

    try {
      const session = getSession();
      const payload = { roomId, username: session.username, ...room };
      if (typeof window[launchOnlineGameFn] === 'function') {
        await window[launchOnlineGameFn](payload, session.userId, role);
      } else {
        const { [launchOnlineGameFn]: fn } = await import('../main.js');
        await fn(payload, session.userId, role);
      }
    } catch (err) {
      console.error('Launch online game failed:', err);
      window.__onlineMatchStarted = null;
      document.body.classList.remove(bodyClassOnline);
    }
  }

  function setupRoomActionButtons() {
    const seatBtns = document.querySelectorAll('.seat-btn');
    const btnPlayer1 = seatBtns[0];
    const btnPlayer2 = seatBtns[1];
    const btnLeave = document.getElementById('btn-leave-room');

    // Pass role strings ('red'/'black' or 'black'/'white') to joinSeat
    if (btnPlayer1) btnPlayer1.onclick = () => joinSeat(role1);
    if (btnPlayer2) btnPlayer2.onclick = () => joinSeat(role2);
    if (btnLeave) btnLeave.onclick = () => handleLeaveRoom();
  }

  function resetRoomAfterGame(roomId) {
    if (!roomId) return;
    document.body.classList.remove(bodyClassOnline);
    const roomRef = ref(getDb(), `${paths.rooms}/${roomId}`);
    update(roomRef, {
      [seatLabels.PLAYER_1]: null,
      [seatLabels.PLAYER_2]: null,
      status: 'waiting',
      lastInteraction: Date.now()
    }).catch(err => console.error('Reset room failed:', err));

    const fresh = initialBoardFn();
    set(ref(getDb(), `${paths.rooms}/${roomId}/gameState`), {
      board: fresh,
      turn: initialTurn,
      lastMove: null,
      moveCount: 0,
      history: [],
      moves: []
    }).catch(err => console.error('Reset board failed:', err));

    remove(ref(getDb(), `${paths.rooms}/${roomId}/request`)).catch(() => {});
  }

  window[onOnlineGameEndedHook] = (roomId) => {
    resetRoomAfterGame(roomId);
  };

  function joinSeat(role) {
    const session = getSession();
    if (!session.roomId) return;
    // Map role string to Firebase key: 'red' -> seatLabels.PLAYER_1, 'black' -> seatLabels.PLAYER_1 or PLAYER_2 depending on game
    const seatKey = role === role1 ? seatLabels.PLAYER_1 : seatLabels.PLAYER_2;
    const otherSeatKey = role === role1 ? seatLabels.PLAYER_2 : seatLabels.PLAYER_1;
    const roomRef = ref(getDb(), `${paths.rooms}/${session.roomId}`);

    get(roomRef).then(snap => {
      if (!snap.exists()) {
        alert('此對局桌已不存在。');
        handleLeaveRoom();
        return;
      }
      const room = snap.val();
      const targetSeat = room[seatKey];
      const otherSeat = room[otherSeatKey];

      if (targetSeat && targetSeat.id === session.userId) return;
      if (targetSeat && targetSeat.id !== session.userId) {
        alert('該座位已被其他玩家佔用。');
        return;
      }
      if (otherSeat && otherSeat.id !== session.userId && otherSeat.name === session.username) {
        alert('此房間已有相同名稱的玩家，請更換名稱後再加入。');
        return;
      }

      const updates = {
        [seatKey]: { id: session.userId, name: session.username },
        lastInteraction: Date.now()
      };
      if (otherSeat && otherSeat.id === session.userId) {
        updates[otherSeatKey] = null;
      }

      const opponentPresent = !!(otherSeat && otherSeat.id !== session.userId);
      updates.status = opponentPresent ? 'playing' : 'waiting';

      session.role = role;
      setSpectatorEntry(session.roomId, false);
      update(roomRef, updates).catch(err => {
        console.error('Join seat failed:', err);
        alert('入座失敗，請確認 Firebase 允許寫入 rooms。');
      });
    }).catch(err => {
      console.error('Join seat failed:', err);
      alert('入座失敗，請稍後再試。');
    });
  }

  function handleLeaveRoom(skipNavigation = false) {
    const session = getSession();
    stopRoomHeartbeat();
    document.body.classList.remove(bodyClassOnline);
    if (session.roomUnsubscribe) {
      session.roomUnsubscribe();
      session.roomUnsubscribe = null;
    }
    window.__onlineMatchStarted = null;

    const roomId = session.roomId;
    session.roomId = null;
    session.role = null;

    if (roomId && session.spectatorEntryActive) {
      remove(ref(getDb(), `${paths.rooms}/${roomId}/spectators/${session.userId}`)).catch(() => {});
    }
    session.spectatorEntryActive = false;

    destroyRoomChat();
    destroyRoomSpectatorList();

    if (roomId) {
      const roomRef = ref(getDb(), `${paths.rooms}/${roomId}`);
      get(roomRef).then(snap => {
        if (!snap.exists()) return;
        const room = snap.val();
        const updates = {};
        if (room[seatLabels.PLAYER_1] && room[seatLabels.PLAYER_1].id === session.userId) updates[seatLabels.PLAYER_1] = null;
        if (room[seatLabels.PLAYER_2] && room[seatLabels.PLAYER_2].id === session.userId) updates[seatLabels.PLAYER_2] = null;

        if (updates[seatLabels.PLAYER_1] === null || updates[seatLabels.PLAYER_2] === null) {
          updates.status = 'waiting';
        }

        const otherSpectators = Object.keys(room.spectators || {}).filter(uid => uid !== session.userId);
        const remaining1 = room[seatLabels.PLAYER_1] && room[seatLabels.PLAYER_1].id !== session.userId ? room[seatLabels.PLAYER_1] : null;
        const remaining2 = room[seatLabels.PLAYER_2] && room[seatLabels.PLAYER_2].id !== session.userId ? room[seatLabels.PLAYER_2] : null;
        const willBeEmpty = !remaining1 && !remaining2 && otherSpectators.length === 0;

        if (willBeEmpty) {
          return remove(roomRef);
        }
        updates.lastInteraction = Date.now();
        return update(roomRef, updates);
      }).catch(err => console.error('Leave room failed:', err));
    }

    if (!skipNavigation) {
      goToOnlineLobby();
    }
  }

  function enterRoom(roomId) {
    const session = getSession();
    session.roomId = roomId;
    session.role = null;
    session.spectatorEntryActive = false;
    session.spectatorJoinedAt = Date.now();
    window.__onlineMatchStarted = null;
    goToRoomView();
    attachRoomListener(roomId);
    startRoomHeartbeat(roomId);

    mountRoomSpectatorList(roomId);
    ensureRoomChat(roomId, 'unseated', session.username);
  }

  let roomHeartbeat = null;

  function touchCurrentRoom(roomId) {
    const session = getSession();
    if (!roomId || session.roomId !== roomId) return;
    update(ref(getDb(), `${paths.rooms}/${roomId}`), { lastInteraction: Date.now() }).catch(() => {});
    if (session.username && session.spectatorEntryActive) {
      update(ref(getDb(), `${paths.rooms}/${roomId}/spectators/${session.userId}`), {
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

  window.joinRoom = (roomId) => enterRoom(roomId);

  window[teardownOnlineGameHook] = () => {
    if (getSession().roomId) handleLeaveRoom(true);
  };

  window.__leaveOnlineRoom = (skipNavigation = false) => handleLeaveRoom(skipNavigation);

  return { 
    attachRoomListener, 
    renderRoomView, 
    joinSeat, 
    handleLeaveRoom, 
    enterRoom, 
    touchCurrentRoom, 
    stopRoomHeartbeat,
    setupRoomActionButtons,
    mountRoomSpectatorList,
    ensureRoomChat,
    destroyRoomChat,
    destroyRoomSpectatorList,
    startOnlineMatch,
    resetRoomAfterGame
  };
}
// #endregion