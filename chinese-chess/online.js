// #region Chinese Chess Online lobby entry (thin wrapper using shared lobby module)
import { ONLINE_CONFIG } from './online-config.js';
import { createLobbyModule } from '../online-shared/online-lobby.js';

export async function initOnlineLobby() {
  const lobbyModule = await createLobbyModule(ONLINE_CONFIG, {
    getSessionKey: () => ONLINE_CONFIG.sessionKey
  });
  // CODE GUARD: the router owns this lifetime and needs the cleanup handle.
  lobbyModule.initOnlineLobby();
  return lobbyModule;
}
// #endregion
