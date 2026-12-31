// #region Chinese Chess Online lobby entry (thin wrapper using shared lobby module)
import { ONLINE_CONFIG } from './online-config.js';
import { createLobbyModule } from '../online-shared/online-lobby.js';

let _lobbyModulePromise = null;

export async function initOnlineLobby() {
  if (!_lobbyModulePromise) {
    _lobbyModulePromise = createLobbyModule(ONLINE_CONFIG, {
      getSessionKey: () => ONLINE_CONFIG.sessionKey
    });
  }
  const lobbyModule = await _lobbyModulePromise;
  return lobbyModule.initOnlineLobby();
}
// #endregion