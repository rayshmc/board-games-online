// #region CELL 1: 路由管理與畫面切換控制
// Initialize Firebase first (bundled via npm, not CDN)
import './shared/firebase-init.js';

let activeChessGame = null;
// Separate handle for the local (hotseat) controller so it can be torn down
// even after `activeChessGame` has been taken over by an online controller.
let localChessGame = null;
// Gomoku controller handles (hoisted so every navigation path can tear them down).
let localGomokuGame = null;
let activeGomokuGame = null;
// Which game's online lobby/room the shared online views belong to. The online
// lobby and room views are shared between Chinese Chess and Gomoku, so the
// back button needs this to return to the correct game's mode menu.
let currentOnlineGame = null;

const menuSection = document.getElementById('main-content');
const modeMenuSection = document.getElementById('chess-mode-menu');
const gomokuModeMenuSection = document.getElementById('gomoku-mode-menu');
const onlineLobbySection = document.getElementById('view-online-lobby');
const chessSection = document.getElementById('view-chinese-chess');
const roomSection = document.getElementById('view-room-room');
const gomokuSection = document.getElementById('view-gomoku');
const btnBackMenu = document.getElementById('btn-back-menu');

function hideAllViews() {
  [menuSection, modeMenuSection, gomokuModeMenuSection, onlineLobbySection, chessSection, roomSection, gomokuSection].forEach(sec => {
    if (sec) sec.classList.add('hidden');
  });
}

function showMainLobby() {
  hideAllViews();
  menuSection.classList.remove('hidden');
  btnBackMenu.classList.add('hidden');
  document.body.classList.remove('online-chess');
}

function showChessModeMenu() {
  hideAllViews();
  modeMenuSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
  document.body.classList.remove('online-chess');
}

function showGomokuModeMenu() {
  hideAllViews();
  document.getElementById('gomoku-mode-menu').classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
  document.body.classList.remove('online-chess');
}

function showOnlineLobby() {
  hideAllViews();
  onlineLobbySection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
  // Add body class for online mode visual framing
  document.body.classList.remove('online-chess', 'online-gomoku');
  if (currentOnlineGame === 'chess') {
    document.body.classList.add('online-chess');
  } else if (currentOnlineGame === 'gomoku') {
    document.body.classList.add('online-gomoku');
  }
}

function showRoomView() {
  hideAllViews();
  if (roomSection) roomSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
}
// #endregion

// #region CELL 2: 啟動象棋本機雙人、人機對戰與線上大廳初始化
// Shared preparation for every LOCAL board (hotseat + human-vs-AI):
// switch to the board view, hide online-only widgets, drop stale handlers and
// dispose whatever controller is currently attached to the shared canvas.
async function prepareLocalChessBoard() {
  // Clean up any Gomoku controller to avoid cross-contamination
  teardownGomoku();

  hideAllViews();
  chessSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
  document.body.classList.remove('online-chess');

  // Hide online-only UI (player names, spectator list, chat).
  // The move record panel is now shown in ALL modes (local + online)
  // so players can review and copy their moves in every mode.
  const nameBar = document.getElementById('player-name-bar');
  const specBanner = document.getElementById('spectator-banner');
  const sideColumn = document.getElementById('online-side-column');
  if (nameBar) nameBar.classList.add('hidden');
  if (specBanner) specBanner.classList.add('hidden');
  if (sideColumn) sideColumn.classList.add('hidden');

  // Clear any leftover online button handlers / disabled state so local play
  // isn't blocked or double-triggered after an online session.
  ['btn-restart', 'btn-undo', 'btn-surrender', 'btn-draw', 'btn-flip-toggle'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.onclick = null; el.disabled = false; }
  });

  // 認輸 / 和棋 are online-only.
  ['btn-surrender', 'btn-draw'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });

  // If the previous game was an ONLINE controller, tear it down first (it
  // locks input to a single colour and keeps Firebase listeners alive).
  if (activeChessGame && activeChessGame.roomId) {
    if (typeof window.__teardownOnlineChess === 'function') {
      try { window.__teardownOnlineChess(); } catch (e) { /* ignore */ }
    }
    window.__teardownOnlineChess = null;
    activeChessGame = null;
  }

  // Dispose the previous LOCAL controller too: it listens on the same canvas,
  // so leaving it alive would make every click move a piece twice.
  if (localChessGame) {
    try { localChessGame.teardown(); } catch (e) { /* ignore */ }
    localChessGame = null;
  }
  activeChessGame = null;
}

async function launchChineseChessLocalPvP() {
  await prepareLocalChessBoard();

  // Hotseat uses the auto-flip toggle; online / PvE hide it.
  const flipBtn = document.getElementById('btn-flip-toggle');
  if (flipBtn) flipBtn.classList.remove('hidden');

  const { initChessGame } = await import('./chinese-chess/game.js');
  localChessGame = initChessGame();
  localChessGame.configureHotseat();
  activeChessGame = localChessGame;
}

async function launchChineseChessLocalPvE(difficulty = 'medium') {
  await prepareLocalChessBoard();

  // In PvE the human always keeps their own side at the bottom of the board,
  // so the turn-based auto flip is meaningless here.
  const flipBtn = document.getElementById('btn-flip-toggle');
  if (flipBtn) flipBtn.classList.add('hidden');

  const { initChessGame } = await import('./chinese-chess/game.js');
  localChessGame = initChessGame();
  activeChessGame = localChessGame;

  // Human = red (moves first), AI = black.
  localChessGame.configureAI({ aiColor: 'b', humanColor: 'r', difficulty });
}

// ---------------------------------------------------------------------------
// Clean up the current online game's session (presence, lobby listeners, room)
// ---------------------------------------------------------------------------
async function cleanupCurrentOnlineGame() {
  // Stop presence heartbeat and release username claim
  if (typeof window.__leaveOnlineRoom === 'function') {
    try { window.__leaveOnlineRoom(); } catch (e) { /* ignore */ }
  }
  // Clear online session (shared between chess and gomoku via online-shared context)
  try {
    const { getSession } = await import('./online-shared/online-context.js');
    const session = getSession();
    session.username = '';
    session.roomId = null;
    session.role = null;
    session.spectatorEntryActive = false;
    session.roomUnsubscribe = null;
  } catch (e) { /* ignore */ }
  currentOnlineGame = null;
}

// ---------------------------------------------------------------------------
// Local Gomoku (hotseat) match
// ---------------------------------------------------------------------------
function teardownGomoku() {
  // Clean up online Gomoku if active
  if (activeGomokuGame && activeGomokuGame.roomId) {
    if (typeof window.__teardownOnlineGomoku === 'function') {
      try { window.__teardownOnlineGomoku(); } catch (e) { /* ignore */ }
    }
    window.__teardownOnlineGomoku = null;
    activeGomokuGame = null;
  }
  const game = activeGomokuGame || localGomokuGame;
  if (game && typeof game.teardown === 'function') {
    try { game.teardown(); } catch (e) { /* ignore */ }
  }
  activeGomokuGame = null;
  localGomokuGame = null;
}

async function launchGomokuLocalPvP() {
  teardownGomoku();
  // Explicitly clear Chinese Chess controller to avoid cross-contamination
  if (activeChessGame) {
    try { activeChessGame.teardown(); } catch (e) { /* ignore */ }
    activeChessGame = null;
  }
  if (localChessGame) {
    try { localChessGame.teardown(); } catch (e) { /* ignore */ }
    localChessGame = null;
  }
  hideAllViews();
  gomokuSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
  document.body.classList.remove('online-chess');

  // Hide online-only UI
  const nameBar = document.getElementById('player-name-bar-gomoku');
  const specBanner = document.getElementById('spectator-banner-gomoku');
  const sideColumn = document.getElementById('online-side-column-gomoku');
  if (nameBar) nameBar.classList.add('hidden');
  if (specBanner) specBanner.classList.add('hidden');
  if (sideColumn) sideColumn.classList.add('hidden');

  // Clear leftover handlers
  ['btn-gomoku-restart', 'btn-gomoku-undo', 'btn-surrender-gomoku', 'btn-draw-gomoku'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.onclick = null; el.disabled = false; }
  });
  // 認輸 / 和棋 are online-only, hide them in local mode
  ['btn-surrender-gomoku', 'btn-draw-gomoku'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });

  const { initGomokuGame } = await import('./gomoku/game.js');
  localGomokuGame = initGomokuGame();
  activeGomokuGame = localGomokuGame;
}


// #endregion
// #region CELL 3: 事件綁定與路由監聽
document.querySelectorAll('.game-card').forEach(card => {
  card.addEventListener('click', () => {
    if (card.dataset.game === 'chinese-chess') {
      showChessModeMenu();
    } else if (card.dataset.game === 'gomoku') {
      showGomokuModeMenu();
    }
  });
});

document.querySelectorAll('.mode-card').forEach(card => {
  card.addEventListener('click', async () => {
    if (card.classList.contains('disabled')) return;
    const modeType = card.dataset.mode;
    if (modeType === 'local-pvp') {
      await cleanupCurrentOnlineGame();
      launchChineseChessLocalPvP();
    } else if (modeType === 'online-pvp') {
      // If switching from Gomoku online, clean up first
      if (currentOnlineGame === 'gomoku') {
        await cleanupCurrentOnlineGame();
      }
      currentOnlineGame = 'chess';
      showOnlineLobby();
      import('./chinese-chess/online.js').then(module => module.initOnlineLobby());
    } else if (modeType === 'local-pve') {
      await cleanupCurrentOnlineGame();
      showAiDifficultyModal();
    } else if (modeType === 'gomoku-local-pvp') {
      await cleanupCurrentOnlineGame();
      launchGomokuLocalPvP();
    } else if (modeType === 'gomoku-online-pvp') {
      // If switching from Chess online, clean up first
      if (currentOnlineGame === 'chess') {
        await cleanupCurrentOnlineGame();
      }
      currentOnlineGame = 'gomoku';
      showOnlineLobby();
      import('./gomoku/online.js').then(module => module.initOnlineLobby());
    }
  });
});

btnBackMenu.addEventListener('click', async () => {
  if (roomSection && !roomSection.classList.contains('hidden')) {
    // Leaving an online room view: release seat / delete empty room, then lobby.
    const hook = window.__leaveOnlineRoom;
    if (typeof hook === 'function') hook();
    showOnlineLobby();
  } else if (!onlineLobbySection.classList.contains('hidden')) {
    // The lobby is shared by both games, so go back to the mode menu of the
    // game whose online lobby was opened (not always Chinese Chess).
    // Clean up the online session (presence, listeners) when leaving the lobby.
    const gameToReturn = currentOnlineGame; // Save before cleanup clears it
    await cleanupCurrentOnlineGame();
    if (gameToReturn === 'gomoku') {
      showGomokuModeMenu();
    } else {
      showChessModeMenu();
    }
  } else if (!chessSection.classList.contains('hidden')) {
    // An ONLINE board: "返回" goes back to the room browser (lobby list)
    // instead of the mode menu. Leaving mid-game releases the seat and marks
    // the room waiting again, exactly like the in-room 返回 button does.
    if (activeChessGame && activeChessGame.roomId) {
      if (typeof window.__teardownOnlineChess === 'function') {
        try { window.__teardownOnlineChess(); } catch (e) { /* ignore */ }
      }
      window.__teardownOnlineChess = null;
      activeChessGame = null;
      const hook = window.__leaveOnlineRoom;
      if (typeof hook === 'function') hook();
      showOnlineLobby();
    } else {
      // Local board (hotseat or PvE): stop a queued AI reply before leaving.
      if (activeChessGame && typeof activeChessGame.cancelPendingAI === 'function') {
        activeChessGame.cancelPendingAI();
      }
      showChessModeMenu();
    }
  } else if (!gomokuSection.classList.contains('hidden')) {
    // Gomoku board (local or online): check if online game.
    if (activeGomokuGame && activeGomokuGame.roomId) {
      if (typeof window.__teardownOnlineGomoku === 'function') {
        try { window.__teardownOnlineGomoku(); } catch (e) { /* ignore */ }
      }
      window.__teardownOnlineGomoku = null;
      activeGomokuGame = null;
      const hook = window.__leaveOnlineRoom;
      if (typeof hook === 'function') hook();
      // Remove online mode classes
      document.body.classList.remove('online-gomoku');
      gomokuSection.classList.remove('body-online-gomoku');
      showOnlineLobby();
    } else {
      // Local Gomoku board: stop the game and return to the main lobby.
      teardownGomoku();
      showMainLobby();
    }
  } else {
    showMainLobby();
  }
});

document.getElementById('btn-home').addEventListener('click', async () => {
  if (activeChessGame && typeof activeChessGame.cancelPendingAI === 'function') {
    activeChessGame.cancelPendingAI();
  }
  // Clean up online Gomoku if active
  if (activeGomokuGame && activeGomokuGame.roomId) {
    if (typeof window.__teardownOnlineGomoku === 'function') {
      try { window.__teardownOnlineGomoku(); } catch (e) { /* ignore */ }
    }
    window.__teardownOnlineGomoku = null;
    activeGomokuGame = null;
    // Remove online mode classes
    document.body.classList.remove('online-gomoku');
    gomokuSection.classList.remove('body-online-gomoku');
  }
  if (roomSection && !roomSection.classList.contains('hidden')) {
    const hook = window.__leaveOnlineRoom;
    if (typeof hook === 'function') hook();
  }
  // Clean up any online session (presence, lobby listeners) from either game
  await cleanupCurrentOnlineGame();
  teardownGomoku();
  showMainLobby();
});

// ---- 人機對戰：難度選擇彈窗 ---------------------------------------------
const aiDifficultyModal = document.getElementById('ai-difficulty-modal');

function showAiDifficultyModal() {
  if (!aiDifficultyModal) {
    // Fallback: no modal markup -> start with the default difficulty.
    launchChineseChessLocalPvE('medium');
    return;
  }
  aiDifficultyModal.classList.remove('hidden');
}

function hideAiDifficultyModal() {
  if (aiDifficultyModal) aiDifficultyModal.classList.add('hidden');
}

if (aiDifficultyModal) {
  // Picking a level starts the match immediately with that difficulty.
  aiDifficultyModal.querySelectorAll('.difficulty-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const difficulty = btn.dataset.difficulty || 'medium';
      hideAiDifficultyModal();
      await cleanupCurrentOnlineGame();
      launchChineseChessLocalPvE(difficulty);
    });
  });

  // 取消 button + clicking the dimmed backdrop both close the dialog.
  const cancelBtn = document.getElementById('btn-ai-cancel');
  if (cancelBtn) cancelBtn.addEventListener('click', hideAiDifficultyModal);
  aiDifficultyModal.addEventListener('click', (e) => {
    if (e.target === aiDifficultyModal) hideAiDifficultyModal();
  });
}
// #endregion

// #region CELL 4: 對外路由 API 供線上模組使用
// online.js needs to switch views and start the online game without a full reload.
export function showRoomRoute() {
  showRoomView();
}

export function returnToOnlineLobby() {
  showOnlineLobby();
}

export async function launchOnlineChess(roomData, userId, role) {
  currentOnlineGame = 'chess';
  // If a previous online game controller is still alive (e.g. a rematch started
  // very quickly after the last game ended), tear it down first so we don't
  // stack duplicate Firebase listeners on the same room.
  if (typeof window.__teardownOnlineChess === 'function') {
    try { window.__teardownOnlineChess(); } catch (e) { /* ignore */ }
    window.__teardownOnlineChess = null;
  }

  // Explicitly clear Gomoku controller to avoid cross-contamination
  teardownGomoku();

  // The local hotseat controller shares the same canvas / buttons, so dispose
  // it before the online controller attaches its own listeners.
  if (localChessGame) {
    try { localChessGame.teardown(); } catch (e) { /* ignore */ }
    localChessGame = null;
  }

  hideAllViews();
  chessSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');

  // Online mode: add online-chess body class, hide local-only UI (flip toggle)
  document.body.classList.add('online-chess');
  const flipToggle = document.getElementById('btn-flip-toggle');
  if (flipToggle) flipToggle.classList.add('hidden');

  const { initOnlineChessGame } = await import('./chinese-chess/game.js');
  activeChessGame = initOnlineChessGame(roomData, userId, role);
  return activeChessGame;
}

// ---- Online Gomoku ---------------------------------------------------------
export async function launchOnlineGomoku(roomData, userId, role) {
  currentOnlineGame = 'gomoku';
  if (typeof window.__teardownOnlineGomoku === 'function') {
    try { window.__teardownOnlineGomoku(); } catch (e) { /* ignore */ }
    window.__teardownOnlineGomoku = null;
  }

  // Explicitly clear Chinese Chess controller to avoid cross-contamination
  if (activeChessGame) {
    try { activeChessGame.teardown(); } catch (e) { /* ignore */ }
    activeChessGame = null;
  }
  if (localChessGame) {
    try { localChessGame.teardown(); } catch (e) { /* ignore */ }
    localChessGame = null;
  }

  if (localGomokuGame) {
    try { localGomokuGame.teardown(); } catch (e) { /* ignore */ }
    localGomokuGame = null;
  }
  activeGomokuGame = null;

  hideAllViews();
  gomokuSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');

  // Online mode: add online-gomoku class to both body and view section for CSS specificity
  document.body.classList.add('online-gomoku');
  gomokuSection.classList.add('body-online-gomoku');

  const { initOnlineGomokuGame } = await import('./gomoku/game.js');
  activeGomokuGame = initOnlineGomokuGame(roomData, userId, role);
  return activeGomokuGame;
}

// Expose navigation on window so online.js can switch views synchronously and
// reliably (avoids depending on dynamic re-import of this entry module, which
// can fail silently in some dev-server setups). online.js calls these directly.
window.__showRoomRoute = showRoomRoute;
window.__returnToOnlineLobby = returnToOnlineLobby;
window.__showOnlineLobby = showOnlineLobby;
window.__showChessModeMenu = showChessModeMenu;
window.__launchOnlineChess = launchOnlineChess;
window.__launchOnlineGomoku = launchOnlineGomoku;
// #endregion

