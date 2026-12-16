// #region Shared Online Lobby Entry Point (parameterized by game config)
// Consolidates the near-identical lobby initialization from Chinese Chess and Gomoku.
import { initOnlineContext } from './online-context.js';
import * as onlineIdentity from './online-identity.js';
import { createRoomListModule } from './online-room-list.js';
import { createRoomsModule } from './online-rooms.js';
import { createNavigationModule } from './online-navigation.js';

export function createLobbyModule(config, { getSessionKey, getToastFn } = {}) {
  // Initialize shared online context with game-specific config
  const { session } = initOnlineContext(config);

  // Initialize shared modules that need config at initialization time
  const { initLobbyListeners, createNewRoom, resetLobbyListeners } = createRoomListModule(config);
  const {
    setupRoomActionButtons,
    touchCurrentRoom,
    enterRoom,
    handleLeaveRoom,
    stopRoomHeartbeat
  } = createRoomsModule(config);
  const { goToRoomView, goToOnlineLobby, goToModeMenu } = createNavigationModule(config);

  // Track whether user is changing name after already entering the room
  let isChangingName = false;

  // Optional toast function (Gomoku uses it, Chess doesn't)
  const showToast = getToastFn ? getToastFn() : () => {};

  // Visibility change handler (shared)
  document.addEventListener('visibilitychange', () => {
    session.tabActive = !document.hidden;
    onlineIdentity.updatePresenceStatus();
    if (session.tabActive && session.roomId) touchCurrentRoom(session.roomId);
  });

  // Resolve DOM elements once
  const sessionModal = document.getElementById('session-modal');
  const usernameModal = document.getElementById('username-modal');
  const input = document.getElementById('username-input');
  const errorMsg = document.getElementById('username-error');
  const submitBtn = document.getElementById('btn-submit-username');
  const sessionTipText = document.getElementById('session-tip-text');
  const usernameDisplay = document.getElementById('current-username-display');

  const warnRestoredNameUnavailable = (name) => {
    session.username = '';
    const key = getSessionKey ? getSessionKey() : 'session';
    localStorage.removeItem(key);
    sessionModal.classList.add('hidden');
    input.value = '';
    input.placeholder = '請輸入新的暱稱...';
    errorMsg.textContent = `上次使用的名稱「${name}」目前已有其他線上玩家使用，請建立新的名稱。`;
    errorMsg.classList.remove('hidden');
    usernameModal.classList.remove('hidden');
    input.focus();
  };

  function initOnlineLobby() {
    if (session.username) {
      if (usernameDisplay) usernameDisplay.textContent = session.username;
      onlineIdentity.registerOnlinePresence();
      initLobbyListeners();
      setupRoomActionButtons();
      return;
    }

    const key = getSessionKey ? getSessionKey() : 'session';
    const savedSession = localStorage.getItem(key);

    if (savedSession) {
      const sessionData = JSON.parse(savedSession);
      sessionTipText.textContent = `是否要恢復上次的身分「${sessionData.username}」？`;
      sessionModal.classList.remove('hidden');

      const yesBtn = document.getElementById('btn-session-yes');
      yesBtn.onclick = async () => {
        if (yesBtn.disabled) return;
        const savedName = sessionData.username;
        session.username = savedName;

        const originalLabel = yesBtn.textContent;
        yesBtn.disabled = true;
        yesBtn.textContent = '檢查名稱中...';

        const takenByLivePlayer = await onlineIdentity.isUsernameTakenOnline(savedName);
        let ok = false;
        if (!takenByLivePlayer) {
          ok = await onlineIdentity.claimUsername(savedName);
          if (!ok) {
            await new Promise(resolve => setTimeout(resolve, 800));
            ok = !(await onlineIdentity.isUsernameTakenOnline(savedName)) && await onlineIdentity.claimUsername(savedName);
          }
        }

        yesBtn.disabled = false;
        yesBtn.textContent = originalLabel;

        if (!ok) {
          warnRestoredNameUnavailable(savedName);
          return;
        }

        sessionModal.classList.add('hidden');
        errorMsg.classList.add('hidden');
        if (usernameDisplay) usernameDisplay.textContent = session.username;
        onlineIdentity.registerOnlinePresence();
        initLobbyListeners();
      };

      document.getElementById('btn-session-no').onclick = () => {
        localStorage.removeItem(key);
        sessionModal.classList.add('hidden');
        errorMsg.classList.add('hidden');
        isChangingName = false;
        submitBtn.textContent = '確認進入';
        usernameModal.classList.remove('hidden');
      };
    } else {
      isChangingName = false;
      submitBtn.textContent = '確認進入';
      usernameModal.classList.remove('hidden');
    }

    submitBtn.onclick = async () => {
      const name = input.value.trim();
      if (!name) return;

      const ok = await onlineIdentity.claimUsername(name);
      if (!ok) {
        errorMsg.textContent = "此名稱已被線上其他人使用，請更換名稱";
        errorMsg.classList.remove('hidden');
        return;
      }

      session.username = name;
      localStorage.setItem(key, JSON.stringify({ username: session.username, userId: session.userId }));

      errorMsg.classList.add('hidden');
      input.placeholder = '輸入暱稱...';
      usernameModal.classList.add('hidden');
      isChangingName = false;
      submitBtn.textContent = '確認進入';
      if (usernameDisplay) usernameDisplay.textContent = session.username;

      onlineIdentity.registerOnlinePresence();
      initLobbyListeners();
      setupRoomActionButtons();
      showToast('已進入大廳，請建立或加入對局桌');
    };

    document.getElementById('btn-change-username').onclick = async () => {
      const oldName = session.username;
      localStorage.removeItem(key);
      session.username = '';
      input.value = '';
      input.placeholder = '請輸入新的暱稱...';
      errorMsg.classList.add('hidden');
      isChangingName = true;
      submitBtn.textContent = '確認變更';
      usernameModal.classList.remove('hidden');
      await onlineIdentity.releaseUsername(oldName);
    };

    if (!input.dataset.warningBound) {
      input.dataset.warningBound = '1';
      input.addEventListener('input', () => errorMsg.classList.add('hidden'));
    }

    document.getElementById('btn-create-room').onclick = () => {
      createNewRoom();
    };

    setupRoomActionButtons();
  }

  return { initOnlineLobby };
}
// #endregion