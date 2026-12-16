// #region Chinese Chess Online Game Controller (thin wrapper using shared base)
import { createOnlineGameBase } from '../online-shared/online-game-base.js';
import { GameController } from './game-controller.js';
import { ONLINE_CONFIG } from './online-config.js';

// Create the parameterized base class with Chinese Chess config
const OnlineChessBase = createOnlineGameBase(ONLINE_CONFIG);

export function initOnlineChessGame(roomData, userId, role) {
  return new OnlineChessBase(GameController, roomData, userId, role);
}
// #endregion