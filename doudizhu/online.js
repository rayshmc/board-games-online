// #region Dou Dizhu Online Lobby (Phase 2)
import { createLobbyModule } from '../online-shared/online-lobby.js';
import { ONLINE_CONFIG } from './online-config.js';
import { showToast } from './toast.js';

let _lobbyModulePromise = null;

export async function initOnlineLobby() {
  if (!_lobbyModulePromise) {
    _lobbyModulePromise = createLobbyModule(ONLINE_CONFIG, {
      getToastFn: () => showToast,
      getSessionKey: () => ONLINE_CONFIG.sessionKey
    });
  }
  const lobbyModule = await _lobbyModulePromise;
  return lobbyModule.initOnlineLobby();
}
// #endregion