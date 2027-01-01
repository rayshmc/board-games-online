// #region Dou Dizhu Online Lobby (Phase 2)
import { createLobbyModule } from '../online-shared/online-lobby.js';
import { ONLINE_CONFIG } from './online-config.js';
import { showToast } from './toast.js';

export async function initOnlineLobby() {
  const lobbyModule = await createLobbyModule(ONLINE_CONFIG, {
    getToastFn: () => showToast,
    getSessionKey: () => ONLINE_CONFIG.sessionKey
  });
  // CODE GUARD: the router owns this lifetime and needs the cleanup handle.
  lobbyModule.initOnlineLobby();
  return lobbyModule;
}
// #endregion
