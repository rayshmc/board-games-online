// #region Chinese Chess Online lobby entry (thin wrapper using shared lobby module)
import { ONLINE_CONFIG } from './online-config.js';
import { createLobbyModule } from '../online-shared/online-lobby.js';

const { initOnlineLobby } = createLobbyModule(ONLINE_CONFIG, {
  getSessionKey: () => 'chess_session'
});

export { initOnlineLobby };
// #endregion