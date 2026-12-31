// #region Gomoku Online lobby entry (thin wrapper using shared lobby module)
import { ONLINE_CONFIG } from './online-config.js';
import { createLobbyModule } from '../online-shared/online-lobby.js';
import { showToast } from './game-controller.js';

let _lobbyModulePromise = null;

export async function initOnlineLobby() {
  if (!_lobbyModulePromise) {
    _lobbyModulePromise = createLobbyModule(ONLINE_CONFIG, {
      getSessionKey: () => ONLINE_CONFIG.sessionKey,
      getToastFn: () => showToast
    });
  }
  const lobbyModule = await _lobbyModulePromise;
  return lobbyModule.initOnlineLobby();
}
// #endregion