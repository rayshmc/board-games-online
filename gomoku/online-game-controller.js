// #region Gomoku Online Game Controller (thin wrapper using shared base)
import { createOnlineGameBase } from '../online-shared/online-game-base.js';
import { GomokuGame } from './game-controller.js';
import { ONLINE_CONFIG } from './online-config.js';

// Create the parameterized base class with Gomoku config
const OnlineGomokuBase = createOnlineGameBase(ONLINE_CONFIG);

export function initOnlineGomokuGame(roomData, userId, role) {
  return new OnlineGomokuBase(GomokuGame, roomData, userId, role);
}
// #endregion