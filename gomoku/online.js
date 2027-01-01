// #region Gomoku Online lobby entry (thin wrapper using shared lobby module)
import { ONLINE_CONFIG } from './online-config.js';
import { createLobbyModule } from '../online-shared/online-lobby.js';
import { showToast } from './game-controller.js';

export async function initOnlineLobby() {
  const lobbyModule = await createLobbyModule(ONLINE_CONFIG, {
    getSessionKey: () => ONLINE_CONFIG.sessionKey,
    getToastFn: () => showToast
  });
  // CODE GUARD: the router owns this lifetime and needs the cleanup handle.
  lobbyModule.initOnlineLobby();
  return lobbyModule;
}
// #endregion
