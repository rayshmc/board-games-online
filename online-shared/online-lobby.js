// TYPE-DEBT: pre-existing checkJs errors (config/{}-typing, DOM casts) - tracked for cleanup; do not add new untyped code here.
// @ts-nocheck
// #region Shared Online Lobby Entry Point (parameterized by game config)
// Consolidates the near-identical lobby initialization from Chinese Chess and Gomoku.
import { initOnlineContext, getSession } from './online-context.js';
import * as onlineIdentity from './online-identity.js';
import { createRoomListModule } from './online-room-list.js';
import { createRoomsModule } from './online-rooms.js';
import { createNavigationModule } from './online-navigation.js';

/**
 * @param {any} config
 * @param {{ getSessionKey?: () => string, getToastFn?: () => (message: string, durationMs?: number) => void }} [options]
 */
export async function createLobbyModule(config, { getSessionKey, getToastFn } = {}) {
  // Initialize shared online context with game-specific config
  const { session } = await initOnlineContext(config);

  // Initialize shared modules that need config at initialization time
  const { initLobbyListeners, createNewRoom, resetLobbyListeners } = createRoomListModule(config);
  const {
    setupRoomActionButtons,
    touchCurrentRoom,
    enterRoom,
    handleLeaveRoom,
    stopRoomHeartbeat,
    destroy: destroyRooms
  } = createRoomsModule(config);
  const { goToRoomView, goToOnlineLobby, goToModeMenu } = createNavigationModule(config);

  // Track whether user is changing name after already entering the room
  let isChangingName = false;
  let destroyed = false;
  const isCurrent = () => !destroyed && session === getSession();

  // Optional toast function (Gomoku uses it, Chess doesn't)
  const showToast = getToastFn ? getToastFn() : () => {};

  // Visibility change handler (shared)
  const _onVisibilityChange = () => {
    session.tabActive = !document.hidden;
    onlineIdentity.updatePresenceStatus();
    if (session.tabActive && session.roomId) touchCurrentRoom(session.roomId);
  };
  document.addEventListener('visibilitychange', _onVisibilityChange);

  // Resolve DOM elements once
  const sessionModal = document.getElementById('session-modal');
  const usernameModal = document.getElementById('username-modal');
  const input = /** @type {HTMLInputElement} */ (document.getElementById('username-input'));
  const errorMsg = document.getElementById('username-error');
  const submitBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-submit-username'));
  const sessionTipText = document.getElementById('session-tip-text');
  const usernameDisplay = document.getElementById('current-username-display');
  const onUsernameInput = () => errorMsg.classList.add('hidden');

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
    if (!isCurrent()) return;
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

      const yesBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-session-yes'));
      yesBtn.onclick = async () => {
        if (yesBtn.disabled) return;
        const savedName = sessionData.username;
        session.username = savedName;

        const originalLabel = yesBtn.textContent;
        yesBtn.disabled = true;
        yesBtn.textContent = '檢查名稱中...';

        // Use claimUsername directly (atomic transaction on takenNames).
        // claimUsername handles internal retries for network errors and fails
        // fast when the name is already taken (transaction abort), so no
        // redundant retry loop is needed here (avoids nested backoff strategies).
        // No need for a separate isUsernameTakenOnline check.
        const ok = await onlineIdentity.claimUsername(savedName);
        if (!isCurrent()) return;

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
      // CODE GUARD: a name claim can finish after Home or a mode switch.
      if (!isCurrent()) return;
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
      input.addEventListener('input', onUsernameInput);
    }

    document.getElementById('btn-create-room').onclick = () => {
      createNewRoom();
    };

    // Re-set the teardown hook each time the lobby is initialized, because
    // main.js clears it after a game ends (onTeardown callback sets
    // window[onlineTeardownHook] = null). The cached lobby module won't
    // re-set it otherwise, leaving subsequent games without proper room
    // cleanup on game end. See: Online Lobby: Teardown hook not re-set
    // after game ends (ISSUES.md).
    window[config.teardownOnlineGameHook] = () => {
      if (session.roomId) handleLeaveRoom(true);
    };

    setupRoomActionButtons();
  }

  // Remove all modal button listeners and shared handlers so they do not
  // accumulate when switching between online games (e.g. Chess -> Gomoku).
  // Call this from cleanupCurrentOnlineGame() in main.js before tearing down
  // the current lobby module.
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    resetLobbyListeners();
    destroyRooms();
    document.removeEventListener('visibilitychange', _onVisibilityChange);
    if (session !== getSession()) return;
    usernameModal.classList.add('hidden');
    sessionModal.classList.add('hidden');
    const yesBtn = document.getElementById('btn-session-yes');
    if (yesBtn) yesBtn.onclick = null;
    const noBtn = document.getElementById('btn-session-no');
    if (noBtn) noBtn.onclick = null;
    if (submitBtn) submitBtn.onclick = null;
    const changeBtn = document.getElementById('btn-change-username');
    if (changeBtn) changeBtn.onclick = null;
    const createBtn = document.getElementById('btn-create-room');
    if (createBtn) createBtn.onclick = null;
    if (input) {
      input.removeEventListener('input', onUsernameInput);
      delete input.dataset.warningBound;
    }
    document.querySelectorAll('.seat-btn, #btn-leave-room, #btn-leave-room-seat')
      .forEach(button => { button.onclick = null; });
  }

  return { initOnlineLobby, resetLobbyListeners, destroy };
}
// #endregion
