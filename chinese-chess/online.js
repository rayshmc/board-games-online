// #region Online lobby entry: identity/session modals + view wiring
// This module is the public entry point (initOnlineLobby). The heavier pieces
// live in dedicated modules: identity/presence (online-identity.js), the room
// list (online-room-list.js) and the room/match lifecycle (online-rooms.js).
import { session } from './online-context.js';
import {
  claimUsername, releaseUsername, isUsernameTakenOnline,
  registerOnlinePresence, updatePresenceStatus
} from './online-identity.js';
import { initLobbyListeners, createNewRoom } from './online-room-list.js';
import { setupRoomActionButtons, touchCurrentRoom } from './online-rooms.js';

document.addEventListener('visibilitychange', () => {
  session.tabActive = !document.hidden;
  updatePresenceStatus();
  // Coming back to the tab must also refresh the room we are in, so a brief
  // absence never lets the room look idle to the stale-room cleanup.
  if (session.tabActive && session.roomId) touchCurrentRoom(session.roomId);
});

export function initOnlineLobby() {
  const sessionModal = document.getElementById('session-modal');
  const usernameModal = document.getElementById('username-modal');
  const input = document.getElementById('username-input');
  const errorMsg = document.getElementById('username-error');
  const submitBtn = document.getElementById('btn-submit-username');
  const sessionTipText = document.getElementById('session-tip-text');

  // Already identified during this page load (came back to the lobby from a
  // room): skip the identity modals and just (re)attach the lobby listeners.
  if (session.username) {
    document.getElementById('current-username-display').textContent = session.username;
    registerOnlinePresence();
    initLobbyListeners();
    setupRoomActionButtons();
    return;
  }

  const savedSession = localStorage.getItem('chess_session');

  // The saved name is no longer ours: explain why and let the user pick a new
  // one instead of dropping them into a blank name prompt with no explanation.
  const warnRestoredNameUnavailable = (name) => {
    session.username = '';
    localStorage.removeItem('chess_session');
    sessionModal.classList.add('hidden');
    input.value = '';
    input.placeholder = '請輸入新的暱稱...';
    errorMsg.textContent = `上次使用的名稱「${name}」目前已有其他線上玩家使用，請建立新的名稱。`;
    errorMsg.classList.remove('hidden');
    usernameModal.classList.remove('hidden');
    input.focus();
  };

  if (savedSession) {
    const sessionData = JSON.parse(savedSession);
    sessionTipText.textContent = `是否要恢復上次的身分「${sessionData.username}」？`;
    sessionModal.classList.remove('hidden');

    const yesBtn = document.getElementById('btn-session-yes');
    yesBtn.onclick = async () => {
      // Ignore extra taps while the availability check is in flight.
      if (yesBtn.disabled) return;
      const savedName = sessionData.username;
      session.username = savedName;
      // NOTE: do NOT adopt sessionData.userId here. Each tab keeps its own
      // sessionStorage-scoped id; reusing the stored id across tabs would make
      // two tabs collide as the same online user. Identity is the username.

      // Warn the user if another player is live with this name right now, then
      // re-claim the name atomically as a second line of defence (it may still
      // be reserved by a stale claim). Either way they must pick a new name.
      const originalLabel = yesBtn.textContent;
      yesBtn.disabled = true;
      yesBtn.textContent = '檢查名稱中...';

      const takenByLivePlayer = await isUsernameTakenOnline(savedName);
      let ok = false;
      if (!takenByLivePlayer) {
        ok = await claimUsername(savedName);
        if (!ok) {
          // Nobody live is using the name, so the claim is probably only still
          // reserved by our own previous session (the server-side onDisconnect
          // cleanup can land a beat late after a reload). Retry once before
          // telling the user the name is gone.
          await new Promise(resolve => setTimeout(resolve, 800));
          ok = !(await isUsernameTakenOnline(savedName)) && await claimUsername(savedName);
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
      document.getElementById('current-username-display').textContent = session.username;
      registerOnlinePresence();
      initLobbyListeners();
    };

    document.getElementById('btn-session-no').onclick = () => {
      localStorage.removeItem('chess_session');
      sessionModal.classList.add('hidden');
      errorMsg.classList.add('hidden');
      usernameModal.classList.remove('hidden');
    };
  } else {
    usernameModal.classList.remove('hidden');
  }

  submitBtn.onclick = async () => {
    const name = input.value.trim();
    if (!name) return;

    // Atomically claim the name. This blocks two players from using the same
    // username even if they submit at nearly the same time.
    const ok = await claimUsername(name);
    if (!ok) {
      errorMsg.textContent = "此名稱已被線上其他人使用，請更換名稱";
      errorMsg.classList.remove('hidden');
      return;
    }

    session.username = name;
    localStorage.setItem('chess_session', JSON.stringify({ username: session.username, userId: session.userId }));

    errorMsg.classList.add('hidden');
    input.placeholder = '輸入暱稱...';
    usernameModal.classList.add('hidden');
    document.getElementById('current-username-display').textContent = session.username;

    registerOnlinePresence();
    initLobbyListeners();
  };

  document.getElementById('btn-change-username').onclick = async () => {
    const oldName = session.username;
    localStorage.removeItem('chess_session');
    session.username = '';
    input.value = '';
    input.placeholder = '輸入暱稱...';
    errorMsg.classList.add('hidden');
    usernameModal.classList.remove('hidden');
    // Free up the old name so it can be reused.
    await releaseUsername(oldName);
  };

  // Once the player starts typing a different name, drop the "name is taken"
  // warning so the form does not look like it is still rejecting them.
  if (!input.dataset.warningBound) {
    input.dataset.warningBound = '1';
    input.addEventListener('input', () => errorMsg.classList.add('hidden'));
  }

  document.getElementById('btn-create-room').onclick = () => {
    createNewRoom();
  };

  // Wire up the in-room action buttons (join red/black, leave). Anyone who does
  // not take a seat is treated as a spectator automatically.
  setupRoomActionButtons();
}
// #endregion
