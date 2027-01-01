// TYPE-DEBT: pre-existing checkJs errors (config/{}-typing, DOM casts) - tracked for cleanup; do not add new untyped code here.
// @ts-nocheck
// #region Room view, seating, spectator/chat widgets and match lifecycle (parameterized)
// Supports N players (2 for Chess/Gomoku, 3 for Dou Dizhu) based on config.seatLabels
import {
  ref, get, set, update, remove, runTransaction, onValue, onDisconnect
} from 'firebase/database';
import { getDb, getSession, getConfig, ROOM_STALE_MS } from './online-context.js';
import { createChatWidgets } from './chat.js';
import { createNavigationModule } from './online-navigation.js';
import { subscribeConnectionState } from './online-connection.js';
import { getRoomDisplayName } from './online-paths.js';
import { checkMode, onlineMode } from '../shared/game-availability.js';

export function createRoomsModule(config) {
  const ownerSession = getSession();
  let destroyed = false;
  let roomGeneration = 0;
  // CODE GUARD: queued room work belongs to one session and one room visit.
  function isCurrentRoom(roomId, generation = roomGeneration) {
    return !!roomId && !destroyed && ownerSession === getSession() &&
      ownerSession.roomId === roomId && generation === roomGeneration;
  }
  const { 
    paths, 
    seatLabels, 
    statusLabels, 
    roleShort,
    launchOnlineGameFn,
    onOnlineGameEndedHook,
    initialBoardFn,
    initialTurn,
    bodyClassOnline
  } = config;

  const { ChatPanel, SpectatorList } = createChatWidgets(config);

  // Create navigation module from config hooks
  const { goToRoomView, goToOnlineLobby, goToModeMenu } = createNavigationModule(config);

  // Build role mapping from seatLabels
  // seatLabels = { PLAYER_1: 'landlordPlayer', PLAYER_2: 'farmer1Player', PLAYER_3: 'farmer2Player' }
  // role strings = 'landlord', 'farmer1', 'farmer2' (from roleShort)
  const seatKeys = Object.keys(seatLabels).sort((a, b) => {
    const numA = parseInt(a.replace('PLAYER_', ''), 10);
    const numB = parseInt(b.replace('PLAYER_', ''), 10);
    return numA - numB;
  });
  
  const roles = seatKeys.map(key => {
    const label = seatLabels[key];
    return label.replace(/Player$/i, '').toLowerCase();
  });
  
  const displayNames = roles.map((role, i) =>
    config.seatNames?.[i] || `${roleShort ? roleShort(role) : role}方`);

  let seatDisconnect = null;
  function cancelSeatDisconnect() {
    if (!seatDisconnect) return;
    seatDisconnect.cancel().catch(err => console.error('Cancel seat cleanup failed:', err));
    seatDisconnect = null;
  }

  // Keep a single room listener so we can unsubscribe when leaving/re-entering.
  function attachRoomListener(roomId) {
    if (!isCurrentRoom(roomId)) return;
    const generation = ++roomGeneration;
    const session = getSession();
    if (session.roomUnsubscribe) {
      session.roomUnsubscribe();
      session.roomUnsubscribe = null;
    }
    const roomRef = ref(getDb(), `${paths.rooms}/${roomId}`);
    session.roomUnsubscribe = onValue(roomRef, (snap) => {
      if (!isCurrentRoom(roomId, generation)) return;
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
    if (!isCurrentRoom(roomId)) return;
    const session = getSession();
    const titleEl = document.getElementById('room-title-display');
    const tipEl = document.getElementById('room-status-tip');

    // Update title
    if (titleEl) {
      titleEl.textContent = getRoomDisplayName(room, roomId, config.roomDisplayPrefix);
    }

    // Dynamically update player slots based on seatLabels
    const playerSlots = document.querySelectorAll('.player-slot');
    const seatBtns = /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('.seat-btn'));
    
    // Get player data for each seat
    const players = seatKeys.map(key => room[seatLabels[key]]);

    // Update each slot
    players.forEach((player, index) => {
      const slot = playerSlots[index];
      const btn = seatBtns[index];
      if (!slot || !btn) return;

      const h4 = slot.querySelector('h4');
      const nameEl = slot.querySelector('p');
      const statusEl = slot.querySelector('.opponent-status');

      if (h4) h4.textContent = displayNames[index];
      if (nameEl) nameEl.textContent = player ? player.name : '等待加入';
      if (statusEl) {
        statusEl.textContent = player ? '已入座' : '空位';
        statusEl.className = 'opponent-status ' + (player ? 'online' : 'offline');
      }

      // Disable button if seat taken by someone else
      if (btn) {
        btn.disabled = !!(player && (config.seatNames || player.id !== session.userId));
        btn.textContent = config.seatNames
          ? (player ? (player.id === session.userId ? '你已入座' : '已有人入座') : '入座')
          : '選擇' + displayNames[index];
      }
    });

    // Check if all seats filled
    const allSeated = players.every(p => !!p);
    const matchLive = allSeated && room.status === 'playing';

    const iAmSeated = players.some(p => p && p.id === session.userId);
    if (!iAmSeated) cancelSeatDisconnect();
    const canChooseSeat = iAmSeated || players.some(p => !p);
    const isSpectating = !iAmSeated && (!canChooseSeat || session.role === 'spectator');
    setSpectatorEntry(roomId, isSpectating);
    renderSpectatorNotice(iAmSeated, isSpectating, matchLive);

    // Determine my chat role
    let myChatRole = 'unseated';
    if (matchLive) {
      destroyRoomChat();
    } else {
      for (let i = 0; i < players.length; i++) {
        if (players[i] && players[i].id === session.userId) {
          myChatRole = roles[i];
          break;
        }
      }
      if (isSpectating) myChatRole = 'spectator';
      ensureRoomChat(roomId, myChatRole, session.username);
    }

    if (tipEl) {
      if (allSeated) {
        tipEl.textContent = iAmSeated
          ? '所有座位已就座，開始對局！'
          : (matchLive ? '對局進行中，您正在旁觀此局。' : '座位已滿，您正在旁觀此桌。');
      } else {
        tipEl.textContent = config.seatNames
          ? (iAmSeated ? '你已入座，等候其他玩家。三人到齊後開始叫分。' : '請選擇空位入座，三人到齊後叫分決定地主。')
          : (iAmSeated ? '您已入座，等待其他玩家加入...' : '請選擇您的陣營以開始對局...');
      }
    }

    if (matchLive) {
      // Find my role
      let myRole = 'spectator';
      for (let i = 0; i < players.length; i++) {
        if (players[i] && players[i].id === session.userId) {
          myRole = roles[i];
          break;
        }
      }
      startOnlineMatch(roomId, room, myRole);
    } else {
      document.body.classList.remove(bodyClassOnline);
      if (window.__onlineMatchStarted) {
        window.__onlineMatchStarted = null;
        const teardownHook = /** @type {any} */ (window)[config.teardownOnlineGameHook];
        if (typeof teardownHook === 'function') teardownHook();
        if (typeof window.__showRoomRoute === 'function') window.__showRoomRoute();
      }
    }
  }

  function setSpectatorEntry(roomId, active) {
    if (!isCurrentRoom(roomId)) return;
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
        ? '您正在旁觀此局（未入座），無法操作。'
        : '您正在旁觀此桌。';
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
    if (!isCurrentRoom(roomId)) return;
    const generation = roomGeneration;
    if (window.__onlineMatchStarted === roomId + ':' + role) return;
    window.__onlineMatchStarted = roomId + ':' + role;

    document.body.classList.add(bodyClassOnline);

    try {
      const session = getSession();
      const payload = { roomId, username: session.username, ...room };
      const launchHook = /** @type {any} */ (window)[launchOnlineGameFn];
      if (typeof launchHook === 'function') {
        await launchHook(payload, session.userId, role);
      } else {
        const mainModule = /** @type {Record<string, any>} */ (await import('../main.js'));
        if (!isCurrentRoom(roomId, generation)) return;
        const fn = mainModule[launchOnlineGameFn];
        await fn(payload, session.userId, role);
      }
    } catch (err) {
      if (!isCurrentRoom(roomId, generation)) return;
      console.error('Launch online game failed:', err);
      window.__onlineMatchStarted = null;
      document.body.classList.remove(bodyClassOnline);
    }
  }

  function setupRoomActionButtons() {
    if (destroyed || ownerSession !== getSession()) return;
    document.querySelector('.room-players-info')?.classList.toggle('three-player', roles.length === 3);
    const slots = document.querySelectorAll('.room-players-info .player-slot');
    const versus = document.querySelector('.room-players-info .room-vs');
    if (versus) {
      versus.hidden = roles.length === 3;
      versus.classList.toggle('hidden', roles.length === 3);
    }
    if (roles.length === 3 && slots.length === 2) {
      const third = slots[1].cloneNode(true);
      third.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
      slots[1].after(third);
    } else if (roles.length === 2) {
      slots[2]?.remove();
    }
    const seatBtns = /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('.seat-btn'));
    const btnLeave = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-leave-room'));
    const btnLeaveSeat = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-leave-room-seat'));
    const session = getSession();

    // Bind each seat button to joinSeat with its role
    seatBtns.forEach((btn, index) => {
      if (btn && roles[index]) {
        btn.onclick = () => joinSeat(roles[index]);
      }
    });
    if (btnLeave) btnLeave.onclick = () => handleLeaveRoom();
    // "Leave seat but keep watching" — clear the seat but stay as a spectator.
    if (btnLeaveSeat) {
      btnLeaveSeat.onclick = () => handleLeaveRoom(false, true);
      // Only show the "leave seat" button when the user is currently seated
      // (not a spectator, not unseated).
      const isSeated = session.role && session.role !== 'spectator' && session.role !== 'unseated';
      btnLeaveSeat.style.display = isSeated ? 'inline-block' : 'none';
    }
  }

  function resetRoomAfterGame(roomId) {
    if (!roomId || !isCurrentRoom(roomId)) return;
    // The room listener tears down the game and routes every client, including
    // the reset initiator, when it sees the transition back to waiting.
    const roomRef = ref(getDb(), `${paths.rooms}/${roomId}`);
    
    // Clear all player seats
    const seatUpdates = {};
    seatKeys.forEach(key => {
      seatUpdates[seatLabels[key]] = null;
    });
    
    update(roomRef, {
      ...seatUpdates,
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

  /** @type {any} */ (window)[onOnlineGameEndedHook] = (roomId) => {
    resetRoomAfterGame(roomId);
  };

  async function joinSeat(role) {
    const session = getSession();
    const roomId = session.roomId;
    const generation = roomGeneration;
    if (!roomId || !isCurrentRoom(roomId, generation) ||
        !await checkMode(onlineMode(config.gamePrefix)) || !isCurrentRoom(roomId, generation)) return;

    // Find seat key for this role
    const roleIndex = roles.indexOf(role);
    if (roleIndex === -1) return;
    const seatKey = seatLabels[seatKeys[roleIndex]];
    const otherSeatKeys = seatKeys.filter((_, i) => i !== roleIndex).map(k => seatLabels[k]);

    const roomRef = ref(getDb(), `${paths.rooms}/${session.roomId}`);

    // Use a transaction so the seat-availability check and the write are
    // atomic: a concurrent click or another tab cannot move the user into a
    // different seat between the read and the write, and a user cannot end up
    // in two seats at once. The transaction re-runs if the room changes while
    // it is being processed, so the latest state is always used.
    // Tentative room events can remove our spectator entry and cancel this transaction.
    return runTransaction(roomRef, (room) => {
      if (!room || !isCurrentRoom(roomId, generation)) return;

      const targetSeat = room[seatKey];

      // Already in this seat: nothing to do
      if (targetSeat && targetSeat.id === session.userId) return;

      // Seat taken by someone else: abort
      if (targetSeat && targetSeat.id !== session.userId) return;

      // Check for duplicate name in other seats
      for (const k of otherSeatKeys) {
        const otherSeat = room[k];
        if (otherSeat && otherSeat.id !== session.userId && otherSeat.name === session.username) {
          return; // abort: duplicate name
        }
      }

      const newRoom = { ...room };
      newRoom[seatKey] = { id: session.userId, name: session.username };
      newRoom.lastInteraction = Date.now();

      // If user was in another seat, clear it (prevents multi-seat occupancy)
      for (const k of otherSeatKeys) {
        const otherSeat = room[k];
        if (otherSeat && otherSeat.id === session.userId) {
          newRoom[k] = null;
        }
      }

      newRoom.status = otherSeatKeys.every(k => newRoom[k]?.id) ? 'playing' : 'waiting';

      return newRoom;
    }, { applyLocally: false }).then(result => {
      if (!isCurrentRoom(roomId, generation)) return;
      if (result.committed) {
        // CODE GUARD: verify the seat was actually claimed in the committed
        // database state. If the transaction succeeded but the seat doesn't
        // reflect our userId, the room state is inconsistent — roll back local
        // session state and abort instead of leaving the user in a "seated"
        // state that doesn't match the database. See:
        // "Online Rooms: joinSeat transaction success doesn't verify final room
        // state" (ISSUES.md).
        const committedRoom = result.snapshot.val();
        const claimedSeat = committedRoom[seatKey];
        if (!claimedSeat || claimedSeat.id !== session.userId) {
          console.error('Join seat CODE GUARD: seat not claimed in database after transaction committed');
          session.role = null;
          alert('入座失敗，座位狀態異常，請稍後再試。');
          return;
        }

        session.role = role;
        setSpectatorEntry(session.roomId, false);

        // Refresh action buttons so the "leave seat" button shows for
        // the newly seated player.
        setupRoomActionButtons();

        // Register onDisconnect handler to clean up seat on disconnect
        const seatRef = ref(getDb(), `${paths.rooms}/${session.roomId}/${seatKey}`);
        cancelSeatDisconnect();
        seatDisconnect = onDisconnect(seatRef);
        seatDisconnect.remove().catch(err => {
          console.error('Failed to register onDisconnect for seat cleanup:', err);
          alert('入座成功，但斷線清理未註冊。請避免關閉標籤頁。');
        });
      } else {
        // Transaction aborted: seat taken, duplicate name, or room gone.
        // Re-read to show the most relevant alert.
        get(roomRef).then(snap => {
          if (!isCurrentRoom(roomId, generation)) return;
          if (!snap.exists()) {
            alert('此對局桌已不存在。');
            handleLeaveRoom();
            return;
          }
          const room = snap.val();
          const targetSeat = room[seatKey];
          if (targetSeat && targetSeat.id !== session.userId && targetSeat.id !== session.userId) {
            alert('該座位已被其他玩家佔用。');
            return;
          }
          for (const k of otherSeatKeys) {
            const otherSeat = room[k];
            if (otherSeat && otherSeat.id !== session.userId && otherSeat.name === session.username) {
              alert('此房間已有相同名稱的玩家，請更換名稱後再加入。');
              return;
            }
          }
        }).catch(() => {
          if (!isCurrentRoom(roomId, generation)) return;
          alert('入座失敗，請稍後再試。');
        });
      }
    }).catch(err => {
      if (!isCurrentRoom(roomId, generation)) return;
      console.error('Join seat failed:', err);
      alert('入座失敗，請稍後再試。');
    });
  }

  function handleLeaveRoom(skipNavigation = false, becomeSpectator = false) {
    if (destroyed || ownerSession !== getSession()) return;
    const session = getSession();
    const roomId = session.roomId;
    const generation = roomGeneration;

    // If becoming a spectator, keep the user in the room but clear their seat.
    // Otherwise fully release the seat and spectator claims below.
    if (!becomeSpectator) {
      roomGeneration++;
      cancelSeatDisconnect();
      stopRoomHeartbeat();
      document.body.classList.remove(bodyClassOnline);
      if (session.roomUnsubscribe) {
        session.roomUnsubscribe();
        session.roomUnsubscribe = null;
      }
      window.__onlineMatchStarted = null;
      session.roomId = null;
      session.role = null;

      if (roomId && session.spectatorEntryActive) {
        remove(ref(getDb(), `${paths.rooms}/${roomId}/spectators/${session.userId}`)).catch(() => {});
      }
      session.spectatorEntryActive = false;

      destroyRoomChat();
      destroyRoomSpectatorList();
    }

    if (roomId) {
      const roomRef = ref(getDb(), `${paths.rooms}/${roomId}`);
      get(roomRef).then(snap => {
        if (becomeSpectator && !isCurrentRoom(roomId, generation)) return;
        if (!snap.exists()) return;
        const room = snap.val();
        const updates = {};
        
        // Clear user from any seat (unless becoming spectator — seat is cleared below too)
        seatKeys.forEach(key => {
          const seatKey = seatLabels[key];
          if (room[seatKey] && room[seatKey].id === session.userId) {
            updates[seatKey] = null;
            updates.status = 'waiting';
          }
        });

        // If becoming a spectator, register as a spectator instead of fully leaving.
        if (becomeSpectator && roomId && session.username) {
          session.spectatorEntryActive = true;
          session.spectatorJoinedAt = session.spectatorJoinedAt || Date.now();
          session.role = 'spectator';
          updates[`spectators/${session.userId}`] = {
            name: session.username,
            joinedAt: session.spectatorJoinedAt,
            lastSeen: Date.now()
          };
          // Hide the "leave seat" button since the user is now a spectator.
          setupRoomActionButtons();
        }

        // Check if any seat still occupied (other than the leaving user)
        const anySeated = seatKeys.some(key => {
          const seatKey = seatLabels[key];
          const seat = room[seatKey];
          return seat && seat.id !== session.userId;
        });

        // Gather other spectators before deciding whether to delete the room.
        // A room must be preserved if spectators are still watching, even when
        // no seats are occupied (e.g. the last seated player became a spectator).
        const otherSpectators = Object.keys(room.spectators || {}).filter(uid => uid !== session.userId);

        if (!anySeated && otherSpectators.length === 0) {
          // No seated players and no other spectators: delete the room.
          // CODE GUARD: Never delete when the current user is becoming a
          // spectator — they remain in the room as a spectator (registered
          // in updates below), so deleting would remove the room out from
          // under them. See: Online Rooms: Room cleanup on leave has logic
          // errors for multi-seat games (ISSUES.md).
          if (becomeSpectator) {
            // User stays as spectator: preserve the room; fall through to
            // update() which keeps the spectator entry and clears the seat.
          } else {
            return remove(roomRef);
          }
        }

        updates.lastInteraction = Date.now();
        return update(roomRef, updates);
      }).catch(err => console.error('Leave room failed:', err));
    }

    if (!skipNavigation && !becomeSpectator) {
      goToOnlineLobby();
    }
  }

  async function enterRoom(roomId) {
    if (destroyed || ownerSession !== getSession()) return;
    const session = getSession();
    // createNewRoom already checked before writing and assigned this room ID.
    if (!roomId || (session.roomId !== roomId && !await checkMode(onlineMode(config.gamePrefix)))) return;
    if (destroyed || session !== getSession() || !session.username || (session.roomId && session.roomId !== roomId)) return;
    session.roomId = roomId;
    session.role = null;
    session.spectatorEntryActive = false;
    session.spectatorJoinedAt = Date.now();
    window.__onlineMatchStarted = null;
    goToRoomView();
    setupRoomActionButtons();
    attachRoomListener(roomId);
    startRoomHeartbeat(roomId);

    mountRoomSpectatorList(roomId);
    ensureRoomChat(roomId, 'unseated', session.username);
  }

  let roomHeartbeat = null;
  let roomHeartbeatUnloadHandler = null;

  function touchCurrentRoom(roomId) {
    const session = getSession();
    if (!roomId || !isCurrentRoom(roomId)) return;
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
    roomHeartbeat = setInterval(touch, 5000);

    // Set up unload handler to stop heartbeat and leave room on tab close
    if (!roomHeartbeatUnloadHandler) {
      roomHeartbeatUnloadHandler = () => {
        stopRoomHeartbeat();
        // Also leave the room properly on unload
        if (typeof window.__leaveOnlineRoom === 'function') {
          window.__leaveOnlineRoom(true);
        }
      };
      // Use pagehide for better browser support (beforeunload doesn't fire on mobile Safari)
      window.addEventListener('pagehide', roomHeartbeatUnloadHandler);
      window.addEventListener('beforeunload', roomHeartbeatUnloadHandler);
    }
  }
  function stopRoomHeartbeat() {
    if (roomHeartbeat) clearInterval(roomHeartbeat);
    roomHeartbeat = null;
    // Remove unload handlers
    if (roomHeartbeatUnloadHandler) {
      window.removeEventListener('pagehide', roomHeartbeatUnloadHandler);
      window.removeEventListener('beforeunload', roomHeartbeatUnloadHandler);
      roomHeartbeatUnloadHandler = null;
    }
  }

  // When the connection is restored, refresh room activity immediately instead
  // of waiting for the next 5s heartbeat tick.
  const unsubscribeConnection = subscribeConnectionState((isConnected) => {
    if (!isConnected) return;
    try {
      const currentRoomId = getSession().roomId;
      if (currentRoomId) touchCurrentRoom(currentRoomId);
    } catch (err) {
      // Session not initialized yet — nothing to refresh.
    }
  });

  const joinRoom = (roomId) => enterRoom(roomId);
  const leaveOnlineRoom = (skipNavigation = false) => handleLeaveRoom(skipNavigation);
  window.joinRoom = joinRoom;
  window.__leaveOnlineRoom = leaveOnlineRoom;

  function destroy() {
    handleLeaveRoom(true);
    destroyed = true;
    unsubscribeConnection();
    stopRoomHeartbeat();
    cancelSeatDisconnect();
    destroyRoomChat();
    destroyRoomSpectatorList();
    if (window.joinRoom === joinRoom) window.joinRoom = null;
    if (window.__leaveOnlineRoom === leaveOnlineRoom) window.__leaveOnlineRoom = null;
  }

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
    resetRoomAfterGame,
    destroy
  };
}
// #endregion
