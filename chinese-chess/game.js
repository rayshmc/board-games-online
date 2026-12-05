// #region Chinese Chess public entry points
// This file is a thin barrel so callers can keep importing from './game.js'.
// The local (hotseat / PvE) and online controllers now live in their own
// modules to keep each file small and focused.
export { GameController, initChessGame } from './game-controller.js';
export { initOnlineChessGame } from './online-game-controller.js';
export { showToast } from './toast.js';
// #endregion
