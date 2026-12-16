// #region Gomoku Online lobby entry (thin wrapper using shared lobby module)
import { ONLINE_CONFIG } from './online-config.js';
import { createLobbyModule } from '../online-shared/online-lobby.js';
import { showToast } from './game.js';

const { initOnlineLobby } = createLobbyModule(ONLINE_CONFIG, {
  getSessionKey: () => 'gomoku_session',
  getToastFn: () => showToast
});

export { initOnlineLobby };
// #endregion