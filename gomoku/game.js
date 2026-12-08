// #region Gomoku public entry points
// This file is a thin barrel so callers can keep importing from './game.js'.
// The local (hotseat) and online controllers now live in their own
// modules to keep each file small and focused.
export { GomokuGame, initGomokuGame, showToast } from './game-controller.js';
export { initOnlineGomokuGame } from './online-game-controller.js';
export { initOnlineLobby } from './online.js';
// #endregion