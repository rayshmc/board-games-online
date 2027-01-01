// #region CELL 1: 路由管理與畫面切換控制
// Firebase initializes lazily when the first online module is imported.
import './shared/firebase-shim.js';
import { initAvailability, allowed, checkMode, verifyAdmin, setOwnerCredential } from './shared/game-availability.js';
import { GameRegistry } from './shared/game-registry.js';
import { withGameErrorBoundary, installGlobalErrorHandlers } from './shared/error-boundary.js';
import {
  ensureOwnerSeeded,
  listAdmins,
  isAdmin,
  addAdmin,
  removeAdmin,
  listAllRooms,
  deleteRoom,
  listOnlineUsers,
  kickUser,
  ADMIN_OWNER_EMAIL
} from './online-shared/online-admin.js';
import { initOnlineContext, getSession } from './online-shared/online-context.js';
// CODE GUARD: GameRegistry and error boundary must exist as source files, not
// just bundled artifacts. See ISSUES.md "Missing Source Files: GameRegistry and
// ErrorBoundary imported but not in source tree". If these imports ever fail,
// the module will not load — this guard documents the requirement and catches
// any future regression where these are replaced with non-callable values.
if (typeof GameRegistry !== 'function') {
  throw new Error('GameRegistry import failed: shared/game-registry.js is missing or invalid');
}
if (typeof withGameErrorBoundary !== 'function') {
  throw new Error('withGameErrorBoundary import failed: shared/error-boundary.js is missing or invalid');
}
if (typeof installGlobalErrorHandlers !== 'function') {
  throw new Error('installGlobalErrorHandlers import failed: shared/error-boundary.js is missing or invalid');
}

/**
 * Centralized error logging utility.
 * Replaces silent catch blocks with proper error reporting.
 * @param {Error|any} error - The caught error
 * @param {string} context - Human-readable context for debugging
 */
function logError(error, context) {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack : undefined;
  console.error(`[${new Date().toISOString()}] ${context}:`, message, stack ? `
Stack: ${stack}` : '');
  // Could be extended to send to error tracking service (Sentry, etc.)
}

let adminPopup = null;
function clearAdmin() {
  adminPopup = null;
  currentAdminEmail = null;
  setOwnerCredential(null);
}

/**
 * Safe async execution with error logging.
 * @param {Function} fn - Async function to execute
 * @param {string} context - Context for error logging
 * @returns {Promise<any>} Result or undefined on error
 */
async function safeAsync(fn, context) {
  try {
    return await fn();
  } catch (e) {
    logError(e, context);
  }
}

// Centralized error boundary for all game modules and uncaught runtime errors.
installGlobalErrorHandlers({
  onError: (error, context) => logError(error, context)
});

const gameRegistry = new GameRegistry({
  onError: (error, context) => logError(error, context)
});

/**
 * Register a controller and clear its online teardown hook when disposed.
 * @param {string} gameType
 * @param {any} controller
 * @param {string|null} [onlineTeardownHook]
 */
function registerGameController(gameType, controller, onlineTeardownHook = null) {
  return gameRegistry.register(controller, {
    gameType,
    mode: controller?.roomId ? 'online' : 'local',
    onTeardown: onlineTeardownHook
      ? () => { /** @type {any} */ (window)[onlineTeardownHook] = null; }
      : undefined
  });
}

// Which game's online lobby/room the shared online views belong to. The online
// lobby and room views are shared between Chinese Chess, Gomoku, and Dou Dizhu, so the
// back button needs this to return to the correct game's mode menu.
let currentOnlineGame = null;
// Currently logged-in admin email (set after successful admin login).
let currentAdminEmail = null;
// Game ids don't always match their folder name (chess lives in chinese-chess/).
const ONLINE_CONFIG_MODULE_PATHS = {
  chess: './chinese-chess/online-config.js',
  gomoku: './gomoku/online-config.js',
  doudizhu: './doudizhu/online-config.js'
};
// Store the lobby module's reset function for cleanup
let currentLobbyModule = null;
// CODE GUARD: only the latest navigation may finish an asynchronous game launch.
let navigationId = 0;

const menuSection = document.getElementById('main-content');
const modeMenuSection = document.getElementById('chess-mode-menu');
const gomokuModeMenuSection = document.getElementById('gomoku-mode-menu');
const doudizhuModeMenuSection = document.getElementById('doudizhu-mode-menu');
const onlineLobbySection = document.getElementById('view-online-lobby');
const chessSection = document.getElementById('view-chinese-chess');
const roomSection = document.getElementById('view-room-room');
const gomokuSection = document.getElementById('view-gomoku');
const doudizhuSection = document.getElementById('view-doudizhu');
const btnBackMenu = document.getElementById('btn-back-menu');

// 管理後台元素
const adminPanelEl = document.getElementById('view-admin-panel');
const adminLoginModal = document.getElementById('admin-login-modal');
const btnAdminEntry = document.getElementById('btn-admin-entry');
const btnAdminBack = document.getElementById('btn-admin-back');
const btnAdminLogout = document.getElementById('btn-admin-logout');
const adminLoginError = document.getElementById('admin-login-error');
const btnAdminLogin = document.getElementById('btn-admin-login');
const btnAdminCancel = document.getElementById('btn-admin-cancel');

function hideAllViews() {
  [menuSection, modeMenuSection, gomokuModeMenuSection, doudizhuModeMenuSection, onlineLobbySection, chessSection, roomSection, gomokuSection, doudizhuSection, document.getElementById('view-admin-panel')].forEach(sec => {
    if (sec) sec.classList.add('hidden');
  });
}

/**
 * Clear ALL game-specific UI elements across every game.
 * This prevents cross-game UI contamination: UI elements from Chess, Gomoku,
 * Dou Dizhu, and online modes are all hidden here, so switching games never
 * leaves stale UI visible from another game.
 */
function clearAllGameUI() {
  // Chess UI elements
  const chessTurnIndicator = document.getElementById('turn-indicator');
  const chessFlipToggle = document.getElementById('btn-flip-toggle');
  const chessNameBar = document.getElementById('player-name-bar');
  const chessSpecBanner = document.getElementById('spectator-banner');
  const chessSideColumn = document.getElementById('online-side-column');
  if (chessTurnIndicator) chessTurnIndicator.classList.add('hidden');
  if (chessFlipToggle) chessFlipToggle.classList.add('hidden');
  if (chessNameBar) chessNameBar.classList.add('hidden');
  if (chessSpecBanner) chessSpecBanner.classList.add('hidden');
  if (chessSideColumn) chessSideColumn.classList.add('hidden');

  // Defensive cleanup for the shared repetition dialog (controller teardown
  // also hides it; this covers any path without an attached controller).
  const repetitionModal = document.getElementById('repetition-modal');
  if (repetitionModal) repetitionModal.classList.add('hidden');
  ['btn-repetition-draw', 'btn-repetition-resign', 'btn-repetition-ok'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.onclick = null;
  });

  // Dou Dizhu UI elements
  const ddNameBar = document.getElementById('doudizhu-player-name-bar');
  const ddSpecBanner = document.getElementById('doudizhu-spectator-banner');
  const ddSideColumn = document.getElementById('online-side-column-doudizhu');
  if (ddNameBar) ddNameBar.classList.add('hidden');
  if (ddSpecBanner) ddSpecBanner.classList.add('hidden');
  if (ddSideColumn) ddSideColumn.classList.add('hidden');

  // Gomoku UI elements
  const gomokuNameBar = document.getElementById('player-name-bar-gomoku');
  const gomokuSpecBanner = document.getElementById('spectator-banner-gomoku');
  const gomokuSideColumn = document.getElementById('online-side-column-gomoku');
  if (gomokuNameBar) gomokuNameBar.classList.add('hidden');
  if (gomokuSpecBanner) gomokuSpecBanner.classList.add('hidden');
  if (gomokuSideColumn) gomokuSideColumn.classList.add('hidden');

  // Generic online UI elements (any game)
  const genericNameBar = document.getElementById('player-name-bar');
  const genericSpecBanner = document.getElementById('spectator-banner');
  const genericSideColumn = document.getElementById('online-side-column');
  if (genericNameBar) genericNameBar.classList.add('hidden');
  if (genericSpecBanner) genericSpecBanner.classList.add('hidden');
  if (genericSideColumn) genericSideColumn.classList.add('hidden');

  // Clear any leftover button handlers / disabled state so local play
  // isn't blocked or double-triggered after an online session.
  ['btn-restart', 'btn-undo', 'btn-surrender', 'btn-draw', 'btn-flip-toggle',
   'btn-doudizhu-restart', 'btn-doudizhu-undo', 'btn-doudizhu-surrender',
   'btn-doudizhu-bid1', 'btn-doudizhu-bid2', 'btn-doudizhu-bid3',
   'btn-doudizhu-pass-bid', 'btn-doudizhu-play', 'btn-doudizhu-pass',
   'btn-gomoku-restart', 'btn-gomoku-undo', 'btn-surrender-gomoku', 'btn-draw-gomoku'].forEach(id => {
    const el = /** @type {HTMLButtonElement | null} */ (document.getElementById(id));
    if (el) { el.onclick = null; el.disabled = false; }
  });

  // 認輸 / 和棋 are online-only
  ['btn-surrender', 'btn-draw', 'btn-doudizhu-surrender', 'btn-surrender-gomoku', 'btn-draw-gomoku'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
}


function showMainLobby() {
  hideAllViews();
  menuSection.classList.remove('hidden');
  btnBackMenu.classList.add('hidden');
  document.body.classList.remove('online-chess', 'online-gomoku', 'online-doudizhu');
  if (btnAdminEntry) btnAdminEntry.classList.remove('hidden');
  clearAdmin();
}

function showChessModeMenu() {
  hideAllViews();
  modeMenuSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
  document.body.classList.remove('online-chess', 'online-gomoku', 'online-doudizhu');
}

function showGomokuModeMenu() {
  hideAllViews();
  document.getElementById('gomoku-mode-menu').classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
  document.body.classList.remove('online-chess', 'online-gomoku', 'online-doudizhu');
}

function showDouDizhuModeMenu() {
  hideAllViews();
  document.getElementById('doudizhu-mode-menu').classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
  document.body.classList.remove('online-chess', 'online-gomoku', 'online-doudizhu');
}

function showOnlineLobby() {
  hideAllViews();
  onlineLobbySection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
  // Add body class for online mode visual framing
  document.body.classList.remove('online-chess', 'online-gomoku', 'online-doudizhu');
  if (currentOnlineGame === 'chess') {
    document.body.classList.add('online-chess');
  } else if (currentOnlineGame === 'gomoku') {
    document.body.classList.add('online-gomoku');
  } else if (currentOnlineGame === 'doudizhu') {
    document.body.classList.add('online-doudizhu');
  }
}

function showRoomView() {
  hideAllViews();
  if (roomSection) roomSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
}
// #endregion

// #region CELL 2.5: 管理後台（僅限管理員存取）

// 顯示管理後台登入視窗（重設登入狀態）。
async function showAdminPanel() {
  // 確保系統擁有者已寫入 /admins 節點（首次建立後台時自動種子）。
  try {
    await initOnlineContext({
      gamePrefix: 'admin',
      sessionKey: 'admin_session',
      paths: {
        onlineUsers: 'online_users',
        takenNames: 'taken_names',
        rooms: 'rooms'
      },
      seatLabels: {},
      roleNames: () => 'admin',
      roleShort: () => 'a',
      roleClass: () => 'admin',
      initialBoardFn: () => ({}),
      initialTurn: 0,
      validateMoveFn: () => true,
      checkGameStateFn: () => {},
      getWinCellsFn: () => null,
      launchOnlineGameFn: '',
      onOnlineGameEndedHook: '',
      teardownOnlineGameHook: '',
      showRoomRouteHook: '',
      returnToOnlineLobbyHook: '',
      showOnlineLobbyHook: '',
      showModeMenuHook: '',
      bodyClassOnline: 'admin-view',
      colorCodes: {},
      makeMoveAdapter: (from, to) => [from, to],
      handleClickFn: null,
      domIds: { sideColumn: '', spectatorList: '', spectatorCount: '', chatMount: '' }
    });
    await ensureOwnerSeeded();
  } catch (err) {
    console.error('Seed admin owner failed:', err);
  }
  hideAllViews();
  if (btnAdminEntry) btnAdminEntry.classList.add('hidden');
  // Admin panel stays hidden until successful login (shown in showAdminDashboard)
  btnBackMenu.classList.add('hidden');
  clearAdmin();
  if (adminLoginModal) adminLoginModal.classList.remove('hidden');
  if (adminLoginError) adminLoginError.classList.add('hidden');
}

// 以目前登入的管理員身分顯示管理後台儀表板。
let adminTabListenersAttached = false;

function showAdminDashboard() {
  console.log('[main.js] showAdminDashboard called');
  if (!adminPanelEl) return;
  adminPanelEl.classList.remove('hidden');
  if (adminLoginModal) adminLoginModal.classList.add('hidden');
  // �Ȩt�ξ֦��̥i�s�W/�����޲z��
  const viewerIsOwner = (currentAdminEmail || '').toLowerCase() === ADMIN_OWNER_EMAIL.toLowerCase();
  const addSection = document.getElementById('admin-add-section');
  if (addSection) addSection.classList.toggle('hidden', !viewerIsOwner);
  renderAdminTab('admins');
  if (!adminTabListenersAttached) {
    document.querySelectorAll('#view-admin-panel .admin-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = /** @type {HTMLElement} */ (btn).dataset.tab;
        if (tab) renderAdminTab(tab);
      });
    });
    adminTabListenersAttached = true;
  }
}

// 切換管理後台分頁並載入對應資料。
async function renderAdminTab(tab) {
  // 切換分頁按鈕狀態
  document.querySelectorAll('#view-admin-panel .admin-tab').forEach(btn => {
    btn.classList.toggle('active', /** @type {HTMLElement} */ (btn).dataset.tab === tab);
  });
  // 切換分頁面板
  document.querySelectorAll('#view-admin-panel .admin-tab-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `admin-panel-${tab}`);
  });

  if (tab === 'admins') {
    await renderAdminsList();
  } else if (tab === 'rooms') {
    await renderRoomsList();
  } else if (tab === 'users') {
    await renderUsersList();
  }
}

// ----- 管理員名單 -----
async function renderAdminsList() {
  const container = document.getElementById('admin-admins-list');
  if (!container) return;
  container.innerHTML = '載入中…';
  try {
    const admins = await listAdmins();
    if (admins.length === 0) {
      container.innerHTML = '<div style="text-align:center;color:#aaa;padding:1rem;">目前沒有管理員。</div>';
      return;
    }
    container.innerHTML = '';
    const viewerIsOwner = (currentAdminEmail || '').toLowerCase() === ADMIN_OWNER_EMAIL.toLowerCase();
    admins.forEach(admin => {
      const isOwner = admin.email.toLowerCase() === ADMIN_OWNER_EMAIL.toLowerCase();
      const item = document.createElement('div');
      item.className = 'admin-list-item';
      item.innerHTML = `
        <div class="item-info">
          <div><strong>${escapeHtml(admin.name && admin.name !== admin.email ? admin.name : admin.email)}</strong></div>
          <div class="item-meta">${admin.email} ${isOwner ? '（系統擁有者）' : ''} ${admin.addedBy ? '·新增者：' + escapeHtml(admin.addedBy) : ''}</div>
        </div>
        <div class="admin-actions">
          ${(viewerIsOwner && !isOwner) ? `<button class="btn-sm btn-danger" data-email="${escapeHtmlAttr(admin.email)}" title="移除管理員">移除</button>` : ''}
        </div>
      `;
      const removeBtn = item.querySelector('.btn-danger');
      if (removeBtn) {
        removeBtn.addEventListener('click', async () => {
          if (!confirm(`確定要移除管理員「${admin.email}` + `」嗎？`)) return;
          try {
            await removeAdmin(admin.email);
            await renderAdminsList();
          } catch (err) {
            alert('移除失敗：' + err.message);
          }
        });
      }
      container.appendChild(item);
    });
  } catch (err) {
    container.innerHTML = '<div style="color:#ff8a80;">載入管理員失敗。</div>';
    console.error('Load admins failed:', err);
  }
}

// ----- 房間名單 -----
async function renderRoomsList() {
  const container = document.getElementById('admin-rooms-list');
  if (!container) return;
  container.innerHTML = '載入中…';
  try {
    const rooms = await listAllRooms();
    if (rooms.length === 0) {
      container.innerHTML = '<div style="text-align:center;color:#aaa;padding:1rem;">目前沒有對局房間。</div>';
      return;
    }
    container.innerHTML = '';
    rooms.forEach(room => {
      const item = document.createElement('div');
      item.className = 'admin-list-item';
      const playerNames = room.players.map(p => p.name).join('、') || '無';
      item.innerHTML = `
        <div class="item-info">
          <div><strong>${escapeHtml(room.roomName)}</strong></div>
          <div class="item-meta">遊戲：${room.game} · 狀態：${room.status} · 玩家：${playerNames} · 旁觀：${room.spectatorCount}</div>
        </div>
        <div class="admin-actions">
          <button class="btn-sm btn-danger" data-room-id="${escapeHtmlAttr(room.id)}" title="刪除房間">刪除</button>
        </div>
      `;
      const removeBtn = item.querySelector('.btn-danger');
      if (removeBtn) {
        removeBtn.addEventListener('click', async () => {
          if (!confirm(`確定要刪除房間「${room.roomName}` + `」嗎？`)) return;
          try {
            await deleteRoom(room.id);
            await renderRoomsList();
          } catch (err) {
            alert('刪除失敗：' + err.message);
          }
        });
      }
      container.appendChild(item);
    });
  } catch (err) {
    container.innerHTML = '<div style="color:#ff8a80;">載入房間失敗。</div>';
    console.error('Load rooms failed:', err);
  }
}

// ----- 線上使用者名單 -----
async function renderUsersList() {
  const container = document.getElementById('admin-users-list');
  if (!container) return;
  container.innerHTML = '載入中…';
  try {
    const users = await listOnlineUsers();
    if (users.length === 0) {
      container.innerHTML = '<div style="text-align:center;color:#aaa;padding:1rem;">目前沒有線上使用者。</div>';
      return;
    }
    container.innerHTML = '';
    users.forEach(user => {
      const item = document.createElement('div');
      item.className = 'admin-list-item';
      const lastSeen = user.lastSeen ? new Date(user.lastSeen).toLocaleString() : '未知';
      item.innerHTML = `
        <div class="item-info">
          <div><strong>${escapeHtml(user.username)}</strong></div>
          <div class="item-meta">狀態：${user.status} · 最後活動：${lastSeen}</div>
        </div>
        <div class="admin-actions">
          <button class="btn-sm btn-danger" data-user-id="${escapeHtmlAttr(user.id)}" title="強制登出">踢出</button>
        </div>
      `;
      const kickBtn = item.querySelector('.btn-danger');
      if (kickBtn) {
        kickBtn.addEventListener('click', async () => {
          if (!confirm(`確定要強制登出使用者「${user.username}` + `」嗎？`)) return;
          try {
            const kickedName = await kickUser(user.id);
            alert(`已將「${kickedName || user.username}` + `」強制登出。`);
            await renderUsersList();
          } catch (err) {
            alert('登出失敗：' + err.message);
          }
        });
      }
      container.appendChild(item);
    });
  } catch (err) {
    container.innerHTML = '<div style="color:#ff8a80;">載入使用者失敗。</div>';
    console.error('Load users failed:', err);
  }
}

// 簡單 HTML 轉義，避免插入資料時產生 XSS。
function escapeHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
function escapeHtmlAttr(text) {
  return escapeHtml(String(text ?? ''));
}
// #endregion


// #region CELL 2: 啟動象棋本機雙人、人機對戰與線上大廳初始化
// Shared preparation for every LOCAL board (hotseat + human-vs-AI):
// switch to the board view, hide online-only widgets, drop stale handlers and
// dispose whatever controller is currently attached to the shared canvas.
async function prepareLocalChessBoard() {
  // Tear down every game controller (local or online) before starting a new one.
  gameRegistry.teardownAll();

  clearAllGameUI();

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
    const el = /** @type {HTMLButtonElement | null} */ (document.getElementById(id));
    if (el) { el.onclick = null; el.disabled = false; }
  });

  // 認輸 / 和棋 are online-only.
  ['btn-surrender', 'btn-draw'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
}

async function launchChineseChessLocalPvPInner() {
  const navigation = navigationId;
  await prepareLocalChessBoard();

  // Hotseat uses the auto-flip toggle; online / PvE hide it.
  const flipBtn = document.getElementById('btn-flip-toggle');
  if (flipBtn) flipBtn.classList.remove('hidden');

  const { initChessGame } = await import('./chinese-chess/game.js');
  if (navigation !== navigationId) return;
  const game = initChessGame();
  game.configureHotseat();
  registerGameController('chess', game);
  // Debug hook (same pattern as __debugDouDizhuGame) so DevTools can inspect
  // the live controller (overlay/turn state) during support triage.
  window.__debugChessGame = game;
}
const launchChineseChessLocalPvP = withGameErrorBoundary('chess', launchChineseChessLocalPvPInner, {
  onError: logError,
  context: 'chess:launchLocalPvP'
});

async function launchChineseChessLocalPvEInner(difficulty = 'medium') {
  const navigation = navigationId;
  await prepareLocalChessBoard();

  // In PvE the human always keeps their own side at the bottom of the board,
  // so the turn-based auto flip is meaningless here.
  const flipBtn = document.getElementById('btn-flip-toggle');
  if (flipBtn) flipBtn.classList.add('hidden');

  const { initChessGame } = await import('./chinese-chess/game.js');
  if (navigation !== navigationId) return;
  const game = initChessGame();
  registerGameController('chess', game);

  // Human = red (moves first), AI = black.
  game.configureAI({ aiColor: 'b', humanColor: 'r', difficulty });
  // Debug hook (same pattern as __debugDouDizhuGame).
  window.__debugChessGame = game;
}
const launchChineseChessLocalPvE = withGameErrorBoundary('chess', launchChineseChessLocalPvEInner, {
  onError: logError,
  context: 'chess:launchLocalPvE'
});

// ---------------------------------------------------------------------------
// Clean up the current online game's session (presence, lobby listeners, room)
// ---------------------------------------------------------------------------
async function cleanupCurrentOnlineGame() {
  const lobbyToDestroy = currentLobbyModule;
  const gameToClear = currentOnlineGame;
  let sessionToClear;
  try { sessionToClear = getSession(); } catch { /* No online context yet. */ }
  currentLobbyModule = null;
  currentOnlineGame = null;
  // CODE GUARD: detach the room before the first await; cleanup must not navigate.
  if (typeof window.__leaveOnlineRoom === 'function') {
    try { window.__leaveOnlineRoom(true); } catch (e) { logError(e, "cleanupCurrentOnlineGame: leaveOnlineRoom"); }
  }
  // Stop presence heartbeat and release username claim
  try {
    const onlineIdentity = await import('./online-shared/online-identity.js');
    onlineIdentity.stopPresenceHeartbeat();
  } catch (e) {
    logError(e, "cleanupCurrentOnlineGame: stopPresenceHeartbeat");
  }
  // Reset lobby listeners (room list, online users) to prevent cross-game contamination
  if (lobbyToDestroy && typeof lobbyToDestroy.resetLobbyListeners === 'function') {
    try { lobbyToDestroy.resetLobbyListeners(); } catch (e) { logError(e, "cleanupCurrentOnlineGame: resetLobbyListeners"); }
  }
  // Remove all modal button / shared listeners from the lobby module so they
  // do not accumulate across game switches (memory leak + wrong-game handlers).
  if (lobbyToDestroy && typeof lobbyToDestroy.destroy === 'function') {
    try { lobbyToDestroy.destroy(); } catch (e) { logError(e, "cleanupCurrentOnlineGame: destroyLobby"); }
  }
  // Clear game-specific localStorage session
  if (gameToClear) {
    try {
      const configPath = ONLINE_CONFIG_MODULE_PATHS[gameToClear];
      if (configPath) {
        const config = await import(configPath);
        if (config.ONLINE_CONFIG?.sessionKey) {
          localStorage.removeItem(config.ONLINE_CONFIG.sessionKey);
        }
      }
    } catch (e) { logError(e, "cleanupCurrentOnlineGame: clear session localStorage"); }
  }
  // Clear online session (shared between chess, gomoku, and doudizhu via online-shared context)
  // Only clear if online context was initialized (i.e., user was in an online game)
  try {
    const { getSession } = await import('./online-shared/online-context.js');
    // getSession throws if context not initialized - catch silently since this is expected
    // when switching to local mode without ever entering online mode
    try {
      const session = getSession();
      if (session !== sessionToClear) return;
      session.username = '';
      session.roomId = null;
      session.role = null;
      session.spectatorEntryActive = false;
      if (session.roomUnsubscribe) session.roomUnsubscribe();
      session.roomUnsubscribe = null;
    } catch (e) {
      // Context not initialized - this is normal when entering local mode directly
      if (!e.message.includes('not initialized')) {
        logError(e, "cleanupCurrentOnlineGame: clear online session");
      }
    }
  } catch (e) { logError(e, "cleanupCurrentOnlineGame: import online-context"); }
}

async function openOnlineLobby(game, loadLobby, navigation) {
  await cleanupCurrentOnlineGame();
  if (navigation !== navigationId) return;
  currentOnlineGame = game;
  showOnlineLobby();
  const module = await loadLobby();
  if (navigation !== navigationId) return;
  const lobby = await module.initOnlineLobby();
  if (navigation !== navigationId) {
    lobby.destroy();
    return;
  }
  currentLobbyModule = lobby;
}

// ---------------------------------------------------------------------------
// Dou Dizhu teardown
// ---------------------------------------------------------------------------
function teardownDouDizhu() {
  gameRegistry.teardown('doudizhu');
}

// ---------------------------------------------------------------------------
// Local Gomoku (hotseat) match
// ---------------------------------------------------------------------------
function teardownGomoku() {
  gameRegistry.teardown('gomoku');
}

// ---------------------------------------------------------------------------
// Local Dou Dizhu (hotseat + PvE) match
// ---------------------------------------------------------------------------
async function prepareLocalDouDizhuBoard() {
  // Tear down every game controller (local or online) before starting a new one.
  gameRegistry.teardownAll();

  clearAllGameUI();

  hideAllViews();
  
  doudizhuSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
  document.body.classList.remove('online-chess', 'online-gomoku', 'online-doudizhu');

  // Hide Chinese Chess UI elements that might leak
  const chessTurnIndicator = document.getElementById('turn-indicator');
  const chessFlipToggle = document.getElementById('btn-flip-toggle');
  const chessNameBar = document.getElementById('player-name-bar');
  const chessSpecBanner = document.getElementById('spectator-banner');
  const chessSideColumn = document.getElementById('online-side-column');
  if (chessTurnIndicator) chessTurnIndicator.classList.add('hidden');
  if (chessFlipToggle) chessFlipToggle.classList.add('hidden');
  if (chessNameBar) chessNameBar.classList.add('hidden');
  if (chessSpecBanner) chessSpecBanner.classList.add('hidden');
  if (chessSideColumn) chessSideColumn.classList.add('hidden');

  // Hide online-only UI
  const nameBar = document.getElementById('doudizhu-player-name-bar');
  const specBanner = document.getElementById('doudizhu-spectator-banner');
  const sideColumn = document.getElementById('online-side-column-doudizhu');
  if (nameBar) nameBar.classList.add('hidden');
  if (specBanner) specBanner.classList.add('hidden');
  if (sideColumn) sideColumn.classList.add('hidden');

  // Clear any leftover online button handlers / disabled state
  ['btn-doudizhu-restart', 'btn-doudizhu-undo', 'btn-doudizhu-surrender', 'btn-doudizhu-bid1', 'btn-doudizhu-bid2', 'btn-doudizhu-bid3', 'btn-doudizhu-pass-bid', 'btn-doudizhu-play', 'btn-doudizhu-pass'].forEach(id => {
    const el = /** @type {HTMLButtonElement | null} */ (document.getElementById(id));
    if (el) { el.onclick = null; el.disabled = false; }
  });

  // 認輸 is online-only
  const surrenderBtn = document.getElementById('btn-doudizhu-surrender');
  if (surrenderBtn) surrenderBtn.classList.add('hidden');
}

async function launchDouDizhuLocalPvPInner() {
  const navigation = navigationId;
  await prepareLocalDouDizhuBoard();

  const { initDouDizhuGame } = await import('./doudizhu/game.js');
  if (navigation !== navigationId) return;
  const game = initDouDizhuGame();
  game.configureHotseat();
  registerGameController('doudizhu', game);

  // Debug: expose game for browser debugging
  window.__debugDouDizhuGame = game;

  // Bind button handlers
  bindDouDizhuLocalButtons();
}
const launchDouDizhuLocalPvP = withGameErrorBoundary('doudizhu', launchDouDizhuLocalPvPInner, {
  onError: logError,
  context: 'doudizhu:launchLocalPvP'
});

async function launchDouDizhuLocalPvEInner(difficulty = 'medium') {
  const navigation = navigationId;
  await prepareLocalDouDizhuBoard();

  const { initDouDizhuGame } = await import('./doudizhu/game.js');
  if (navigation !== navigationId) return;
  const game = initDouDizhuGame();

  // AI takes one of the farmer seats (index 1 or 2)
  // For simplicity, AI is player 1 (first farmer), human is player 0
  game.configureAI({ aiIndex: 1, humanIndex: 0, difficulty });
  registerGameController('doudizhu', game);

  // Debug: expose game for browser debugging
  window.__debugDouDizhuGame = game;

  // Bind button handlers
  bindDouDizhuLocalButtons();
}
const launchDouDizhuLocalPvE = withGameErrorBoundary('doudizhu', launchDouDizhuLocalPvEInner, {
  onError: logError,
  context: 'doudizhu:launchLocalPvE'
});

function bindDouDizhuLocalButtons() {
  const game = gameRegistry.get('doudizhu');
  if (!game) return;

  // Bid buttons
  const bid1Btn = document.getElementById('btn-doudizhu-bid1');
  const bid2Btn = document.getElementById('btn-doudizhu-bid2');
  const bid3Btn = document.getElementById('btn-doudizhu-bid3');
  const passBidBtn = document.getElementById('btn-doudizhu-pass-bid');
  if (bid1Btn) bid1Btn.onclick = () => game.onBid1();
  if (bid2Btn) bid2Btn.onclick = () => game.onBid2();
  if (bid3Btn) bid3Btn.onclick = () => game.onBid3();
  if (passBidBtn) passBidBtn.onclick = () => game.onPassBid();

  // Play/Pass buttons
  const playBtn = document.getElementById('btn-doudizhu-play');
  const passBtn = document.getElementById('btn-doudizhu-pass');
  if (playBtn) playBtn.onclick = () => game.onPlay();
  if (passBtn) passBtn.onclick = () => game.onPass();

  // Restart/Undo
  const restartBtn = document.getElementById('btn-doudizhu-restart');
  const undoBtn = document.getElementById('btn-doudizhu-undo');
  restartBtn?.classList.toggle('hidden', !!game.roomId);
  undoBtn?.classList.toggle('hidden', !!game.roomId);
  if (restartBtn) restartBtn.onclick = game.roomId ? null : () => game.onRestart();
  if (undoBtn) undoBtn.onclick = game.roomId ? null : () => game.undo();
}

// ---------------------------------------------------------------------------
// Local Gomoku (hotseat) match
// ---------------------------------------------------------------------------
async function launchGomokuLocalPvPInner() {
  const navigation = navigationId;
  // Tear down every game controller (local or online) before starting a new one.
  gameRegistry.teardownAll();

  clearAllGameUI();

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
    const el = /** @type {HTMLButtonElement | null} */ (document.getElementById(id));
    if (el) { el.onclick = null; el.disabled = false; }
  });
  // 認輸 / 和棋 are online-only, hide them in local mode
  ['btn-surrender-gomoku', 'btn-draw-gomoku'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });

  const { initGomokuGame } = await import('./gomoku/game.js');
  if (navigation !== navigationId) return;
  registerGameController('gomoku', initGomokuGame());
}
const launchGomokuLocalPvP = withGameErrorBoundary('gomoku', launchGomokuLocalPvPInner, {
  onError: logError,
  context: 'gomoku:launchLocalPvP'
});


// #endregion
// #region CELL 3: 事件綁定與路由監聽
initAvailability();
// A restart begins another match even when the player stays on the board.
for (const [game, button] of [['chess', 'btn-restart'], ['gomoku', 'btn-gomoku-restart'], ['doudizhu', 'btn-doudizhu-restart']]) {
  document.getElementById(button)?.addEventListener('click', async event => {
    const controller = gameRegistry.get(game);
    if (!controller || controller.roomId || !/** @type {any} */ (window).google?.script?.run) return;
    event.stopImmediatePropagation();
    const mode = (game === 'chess' ? '' : `${game}-`) + (controller.isPvE?.() ? 'local-pve' : 'local-pvp');
    if (await checkMode(mode) && gameRegistry.get(game) === controller) controller.restart();
  }, true);
}
document.querySelectorAll('.game-card').forEach(cardEl => {
  const card = /** @type {HTMLElement} */ (cardEl);
  card.addEventListener('click', () => {
    if (card.classList.contains('disabled')) return;
    navigationId++;
    if (card.dataset.game === 'chinese-chess') {
      showChessModeMenu();
    } else if (card.dataset.game === 'doudizhu') {
      showDouDizhuModeMenu();
    } else if (card.dataset.game === 'gomoku') {
      showGomokuModeMenu();
    }
  });
});

document.querySelectorAll('.mode-card').forEach(cardEl => {
  const card = /** @type {HTMLElement} */ (cardEl);
  card.addEventListener('click', async () => {
    if (card.classList.contains('disabled')) return;
    const navigation = ++navigationId;
    const modeType = card.dataset.mode;
    if (!await checkMode(modeType) || card.closest('.hidden') || navigation !== navigationId) return;
    if (modeType === 'local-pvp') {
      await cleanupCurrentOnlineGame();
      if (navigation !== navigationId) return;
      launchChineseChessLocalPvP();
    } else if (modeType === 'online-pvp') {
      await openOnlineLobby('chess', () => import('./chinese-chess/online.js'), navigation);
    } else if (modeType === 'local-pve') {
      await cleanupCurrentOnlineGame();
      if (navigation !== navigationId) return;
      showAiDifficultyModal(false);
    } else if (modeType === 'gomoku-local-pvp') {
      await cleanupCurrentOnlineGame();
      if (navigation !== navigationId) return;
      launchGomokuLocalPvP();
    } else if (modeType === 'gomoku-online-pvp') {
      await openOnlineLobby('gomoku', () => import('./gomoku/online.js'), navigation);
    } else if (modeType === 'doudizhu-local-pvp') {
      await cleanupCurrentOnlineGame();
      if (navigation !== navigationId) return;
      launchDouDizhuLocalPvP();
    } else if (modeType === 'doudizhu-local-pve') {
      await cleanupCurrentOnlineGame();
      if (navigation !== navigationId) return;
      // Store the game type before opening the modal so the fallback/no-modal
      // path and the modal copy see the correct game.
      showAiDifficultyModal(true);
    } else if (modeType === 'doudizhu-online-pvp') {
      await openOnlineLobby('doudizhu', () => import('./doudizhu/online.js'), navigation);
    }
  });
});

btnBackMenu.addEventListener('click', async () => {
  const navigation = ++navigationId;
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
    if (navigation !== navigationId) return;
    if (gameToReturn === 'gomoku') {
      showGomokuModeMenu();
    } else if (gameToReturn === 'doudizhu') {
      showDouDizhuModeMenu();
    } else {
      showChessModeMenu();
    }
  } else if (!chessSection.classList.contains('hidden')) {
    // An ONLINE board: "返回" goes back to the room browser (lobby list)
    // instead of the mode menu. Leaving mid-game releases the seat and marks
    // the room waiting again, exactly like the in-room 返回 button does.
    const activeChessGame = gameRegistry.get('chess');
    if (activeChessGame && activeChessGame.roomId) {
      gameRegistry.teardown('chess');
      const hook = window.__leaveOnlineRoom;
      if (typeof hook === 'function') hook();
      showOnlineLobby();
    } else {
      // Local board (hotseat or PvE): stop a queued AI reply and tear down
      // listeners before leaving so no canvas/resize/button handlers leak.
      if (activeChessGame) {
        if (typeof activeChessGame.cancelPendingAI === 'function') {
          activeChessGame.cancelPendingAI();
        }
        gameRegistry.teardown('chess');
      }
      showChessModeMenu();
    }
  } else if (!gomokuSection.classList.contains('hidden')) {
    // Gomoku board (local or online): check if online game.
    const activeGomokuGame = gameRegistry.get('gomoku');
    if (activeGomokuGame && activeGomokuGame.roomId) {
      gameRegistry.teardown('gomoku');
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
  } else if (!doudizhuSection.classList.contains('hidden')) {
    // Dou Dizhu board (local or online): check if online game.
    const activeDouDizhuGame = gameRegistry.get('doudizhu');
    if (activeDouDizhuGame && activeDouDizhuGame.roomId) {
      gameRegistry.teardown('doudizhu');
      const hook = window.__leaveOnlineRoom;
      if (typeof hook === 'function') hook();
      showOnlineLobby();
    } else {
      // Local Dou Dizhu board: stop the game and return to its mode menu.
      teardownDouDizhu();
      showDouDizhuModeMenu();
    }
  } else {
    showMainLobby();
  }
});

document.getElementById('btn-home').addEventListener('click', async () => {
  const navigation = ++navigationId;
  const activeChessGame = gameRegistry.get('chess');
  if (activeChessGame && typeof activeChessGame.cancelPendingAI === 'function') {
    activeChessGame.cancelPendingAI();
  }
  const activeGomokuGame = gameRegistry.get('gomoku');
  if (activeGomokuGame && activeGomokuGame.roomId) {
    document.body.classList.remove('online-gomoku');
    gomokuSection.classList.remove('body-online-gomoku');
  }
  if (roomSection && !roomSection.classList.contains('hidden')) {
    const hook = window.__leaveOnlineRoom;
    if (typeof hook === 'function') hook();
  }
  // Clean up any online session (presence, lobby listeners) from either game
  await cleanupCurrentOnlineGame();
  if (navigation !== navigationId) return;
  gameRegistry.teardownAll();
  showMainLobby();
});

// ===== 管理後台事件綁定 =====
// 開啟管理後台登入視窗
if (btnAdminEntry) {
  btnAdminEntry.addEventListener('click', () => {
    showAdminPanel();
  });
}

// 管理後台「返回」：回主選單
if (btnAdminBack) {
  btnAdminBack.addEventListener('click', () => {
    if (adminPanelEl) adminPanelEl.classList.add('hidden');
    showMainLobby();
  });
}

// 管理後台「登出」：重回登入視窗
if (btnAdminLogout) {
  btnAdminLogout.addEventListener('click', () => {
    clearAdmin();
    if (adminPanelEl) adminPanelEl.classList.add('hidden');
    if (adminLoginModal) adminLoginModal.classList.remove('hidden');
    if (adminLoginError) adminLoginError.classList.add('hidden');
  });
}

// 登入彈窗：取消 → 回主選單
if (btnAdminCancel) {
  btnAdminCancel.addEventListener('click', () => {
    if (adminLoginModal) adminLoginModal.classList.add('hidden');
    showMainLobby();
  });
}

// 登入彈窗：點擊 backdrop 關閉
if (adminLoginModal) {
  adminLoginModal.addEventListener('click', (e) => {
    if (e.target === adminLoginModal) {
      adminLoginModal.classList.add('hidden');
      showMainLobby();
    }
  });
}

// 登入彈窗：以 Google 帳號驗證管理員
const ADMIN_SIGNIN_POPUP_URL = 'https://board-games-online-65a0c.web.app/signin.html?v=1.2.4';

window.addEventListener('message', async event => {
  if (!adminPopup || event.source !== adminPopup || event.origin !== new URL(ADMIN_SIGNIN_POPUP_URL).origin ||
      event.data?.type !== 'admin-credential') return;
  const credential = event.data.credential;
  adminPopup.postMessage({type:'admin-received'}, event.origin);
  adminLoginError.textContent = '正在驗證管理員身分…';
  adminLoginError.classList.remove('hidden');
  try {
    const {email: googleEmail, canEdit, error} = await verifyAdmin(credential);
    if (adminPopup !== event.source) return;
    if (error) {
      adminLoginError.textContent = error === 'GAS_AUTH_REQUIRED'
        ? '伺服器尚未取得 Google 授權，請通知擁有者在 Apps Script 完成授權。'
        : 'Google 帳號驗證失敗，請稍後再試。';
      return;
    }
    if (!googleEmail) throw new Error('Google verification failed');
    const ok = await isAdmin(googleEmail);
    if (adminPopup !== event.source) return;
    if (!ok) {
      if (adminLoginError) {
        adminLoginError.textContent = '這個 Google 帳號不是管理員，請向系統擁有者申請加入。';
        adminLoginError.classList.remove('hidden');
      }
      return;
    }
    currentAdminEmail = googleEmail;
    adminPopup = null;
    setOwnerCredential(canEdit && googleEmail === ADMIN_OWNER_EMAIL ? credential : null);
    if (adminLoginError) adminLoginError.classList.add('hidden');
    showAdminDashboard();
  } catch (err) {
    console.error('Admin login check failed:', err);
    if (adminLoginError) {
      adminLoginError.textContent = '檢查管理員資格失敗，請稍後再試。';
      adminLoginError.classList.remove('hidden');
    }
  }
});

if (btnAdminLogin) {
  btnAdminLogin.addEventListener('click', () => {
    adminPopup = window.open(`${ADMIN_SIGNIN_POPUP_URL}#admin=${location.origin}`, '_blank', 'width=500,height=700');
    if (!adminPopup) {
      adminLoginError.textContent = '請允許彈出式視窗後再試。';
      adminLoginError.classList.remove('hidden');
    }
  });
}
// 新增管理員
const btnAdminAdd = document.getElementById('btn-admin-add');
const adminNewEmail = /** @type {HTMLInputElement | null} */ (document.getElementById('admin-new-email'));
const adminAddMsg = /** @type {HTMLElement | null} */ (document.getElementById('admin-add-msg'));
if (btnAdminAdd) {
  btnAdminAdd.addEventListener('click', async () => {
    const email = (adminNewEmail ? adminNewEmail.value : '').trim();
    if (!email) {
      if (adminAddMsg) {
        adminAddMsg.textContent = '請輸入信箱。';
        adminAddMsg.classList.remove('hidden');
        adminAddMsg.style.color = '#ff8a80';
      }
      return;
    }
    try {
      await addAdmin(email, email, currentAdminEmail || '');
      if (adminNewEmail) adminNewEmail.value = '';
      if (adminAddMsg) {
        adminAddMsg.textContent = `已新增管理員 ${email}`;
        adminAddMsg.classList.remove('hidden');
        adminAddMsg.style.color = '#a5d6a7';
        adminAddMsg.style.color = '#a5d6a7';
      }
      await renderAdminsList();
    } catch (err) {
      console.error('Add admin failed:', err);
      if (adminAddMsg) {
        adminAddMsg.textContent = '新增失敗：' + err.message;
        adminAddMsg.classList.remove('hidden');
        adminAddMsg.style.color = '#ff8a80';
      }
    }
  });
}

// ---- 人機對戰：難度選擇彈窗 ---------------------------------------------
const aiDifficultyModal = document.getElementById('ai-difficulty-modal');

function showAiDifficultyModal(pendingDouDizhuPvE = false) {
  // Always reset the pending-game flag for the current opening so a stale
  // Doudizhu choice can never leak into a later Chinese Chess PvE launch.
  window.__pendingDouDizhuPvE = !!pendingDouDizhuPvE;
  const desc = document.getElementById('ai-difficulty-desc');
  if (desc) {
    desc.textContent = pendingDouDizhuPvE
      ? '請選擇 AI 難度（你將對抗兩名 AI 玩家）'
      : '請選擇 AI 難度（你執紅先手）';
  }
  const difficultyDescriptions = pendingDouDizhuPvE
    ? { easy: '隨機出牌，適合初學者', medium: '依牌力叫牌，優先組合出牌', hard: '記牌判斷，配合隊友與阻擋對手' }
    : { easy: '穩健應戰，適合初學者', medium: '會計算數步，攻守兼備', hard: '搜尋更深，攻守凌厲' };
  if (aiDifficultyModal) {
    aiDifficultyModal.querySelectorAll('.difficulty-btn').forEach(btnEl => {
      const btn = /** @type {HTMLElement} */ (btnEl);
      const description = btn.querySelector('span');
      if (description) description.textContent = difficultyDescriptions[btn.dataset.difficulty];
    });
  }
  if (!aiDifficultyModal) {
    // Fallback: no modal markup -> start with the default difficulty.
    const isDouDizhu = !!window.__pendingDouDizhuPvE;
    window.__pendingDouDizhuPvE = false;
    if (isDouDizhu) {
      launchDouDizhuLocalPvE('medium');
    } else {
      launchChineseChessLocalPvE('medium');
    }
    return;
  }
  aiDifficultyModal.classList.remove('hidden');
}

function hideAiDifficultyModal() {
  if (aiDifficultyModal) aiDifficultyModal.classList.add('hidden');
}

function cancelAiDifficultyModal() {
  window.__pendingDouDizhuPvE = false;
  hideAiDifficultyModal();
}

if (aiDifficultyModal) {
  // Picking a level starts the match immediately with that difficulty.
  aiDifficultyModal.querySelectorAll('.difficulty-btn').forEach(btnEl => {
    const btn = /** @type {HTMLElement} */ (btnEl);
    btn.addEventListener('click', async () => {
      const difficulty = btn.dataset.difficulty || 'medium';
      const isDouDizhu = !!window.__pendingDouDizhuPvE;
      window.__pendingDouDizhuPvE = false;
      hideAiDifficultyModal();
      if (!await checkMode(isDouDizhu ? 'doudizhu-local-pve' : 'local-pve') ||
          document.getElementById(isDouDizhu ? 'doudizhu-mode-menu' : 'chess-mode-menu')?.classList.contains('hidden')) return;
      await cleanupCurrentOnlineGame();
      if (isDouDizhu) {
        launchDouDizhuLocalPvE(difficulty);
      } else {
        launchChineseChessLocalPvE(difficulty);
      }
    });
  });

  // 取消 button + clicking the dimmed backdrop both close the dialog.
  const cancelBtn = document.getElementById('btn-ai-cancel');
  if (cancelBtn) cancelBtn.addEventListener('click', cancelAiDifficultyModal);
  aiDifficultyModal.addEventListener('click', (e) => {
    if (e.target === aiDifficultyModal) cancelAiDifficultyModal();
  });
}
// #endregion

// #region CELL 4: 對外路由 API 供線上模組使用
// online.js needs to switch views and start the online game without a full reload.
function showRoomRoute() {
  if (!currentOnlineGame) return;
  showRoomView();
}

async function returnToOnlineLobby() {
  if (!currentOnlineGame) return;
  showOnlineLobby();
  // Reset and re-initialize lobby listeners when returning from a room
  // so the room list refreshes and shows current rooms.
  if (currentLobbyModule) {
    if (typeof currentLobbyModule.resetLobbyListeners === 'function') {
      currentLobbyModule.resetLobbyListeners();
    }
    if (typeof currentLobbyModule.initOnlineLobby === 'function') {
      await currentLobbyModule.initOnlineLobby();
    }
  }
}

// Joining and taking a seat require fresh settings. Once the room has started,
// every participant must receive the board, even with a stale menu snapshot.
function canLaunchRoom(mode, room, userId) {
  let session;
  try { session = getSession(); } catch { return false; }
  // CODE GUARD: availability alone never authorizes a stale room to replace local play.
  return !!room?.roomId && room.roomId === session.roomId && userId === session.userId &&
    (allowed(mode) || room.status === 'playing');
}

async function launchOnlineChessInner(roomData, userId, role) {
  if (!canLaunchRoom('online-pvp', roomData, userId)) return;
  const navigation = navigationId;
  const session = getSession();
  const roomVisit = session.roomUnsubscribe;
  const { initOnlineChessGame } = await import('./chinese-chess/online-game-controller.js');
  if (navigation !== navigationId || session !== getSession() || roomVisit !== session.roomUnsubscribe ||
      !canLaunchRoom('online-pvp', roomData, userId)) return;
  currentOnlineGame = 'chess';
  // Tear down every other game and any previous Chess controller (including a
  // fast rematch) before attaching the new controller's Firebase listeners.
  gameRegistry.switchTo('chess');
  gameRegistry.teardown('chess');

  hideAllViews();
  chessSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');

  // Online mode: add online-chess body class, hide local-only UI (flip toggle)
  document.body.classList.add('online-chess');
  const flipToggle = document.getElementById('btn-flip-toggle');
  if (flipToggle) flipToggle.classList.add('hidden');

  const game = initOnlineChessGame(roomData, userId, role);
  registerGameController('chess', game, '__teardownOnlineChess');
  return game;
}
const launchOnlineChess = withGameErrorBoundary('chess', launchOnlineChessInner, {
  onError: logError,
  context: 'chess:launchOnline'
});

// ---- Online Gomoku ---------------------------------------------------------
async function launchOnlineGomokuInner(roomData, userId, role) {
  if (!canLaunchRoom('gomoku-online-pvp', roomData, userId)) return;
  const navigation = navigationId;
  const session = getSession();
  const roomVisit = session.roomUnsubscribe;
  const { initOnlineGomokuGame } = await import('./gomoku/online-game-controller.js');
  if (navigation !== navigationId || session !== getSession() || roomVisit !== session.roomUnsubscribe ||
      !canLaunchRoom('gomoku-online-pvp', roomData, userId)) return;
  currentOnlineGame = 'gomoku';
  gameRegistry.switchTo('gomoku');
  gameRegistry.teardown('gomoku');

  hideAllViews();
  gomokuSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');

  // Online mode: add online-gomoku class to both body and view section for CSS specificity
  document.body.classList.add('online-gomoku');
  gomokuSection.classList.add('body-online-gomoku');

  const game = initOnlineGomokuGame(roomData, userId, role);
  registerGameController('gomoku', game, '__teardownOnlineGomoku');
  return game;
}
const launchOnlineGomoku = withGameErrorBoundary('gomoku', launchOnlineGomokuInner, {
  onError: logError,
  context: 'gomoku:launchOnline'
});

// ---- Online Dou Dizhu --------------------------------------------------------
async function launchOnlineDouDizhuInner(roomData, userId, role) {
  if (!canLaunchRoom('doudizhu-online-pvp', roomData, userId)) return;
  const navigation = navigationId;
  const session = getSession();
  const roomVisit = session.roomUnsubscribe;
  const { initOnlineDouDizhuGame } = await import('./doudizhu/online-game-controller.js');
  if (navigation !== navigationId || session !== getSession() || roomVisit !== session.roomUnsubscribe ||
      !canLaunchRoom('doudizhu-online-pvp', roomData, userId)) return;
  currentOnlineGame = 'doudizhu';
  gameRegistry.switchTo('doudizhu');
  gameRegistry.teardown('doudizhu');

  hideAllViews();
  doudizhuSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');

  // Online mode: add online-doudizhu body class
  document.body.classList.add('online-doudizhu');

  const game = initOnlineDouDizhuGame(roomData, userId, role);
  registerGameController('doudizhu', game, '__teardownOnlineDouDizhu');

  // Bind local play/pass buttons for online mode as well (canvas buttons
  // also work via handleClickFn, but HTML buttons should be functional too)
  bindDouDizhuLocalButtons();

  return game;
}
const launchOnlineDouDizhu = withGameErrorBoundary('doudizhu', launchOnlineDouDizhuInner, {
  onError: logError,
  context: 'doudizhu:launchOnline'
});

// Expose navigation on window so online.js can switch views synchronously and
// reliably (avoids depending on dynamic re-import of this entry module, which
// can fail silently in some dev-server setups). online.js calls these directly.
window.__showRoomRoute = showRoomRoute;
window.__returnToOnlineLobby = returnToOnlineLobby;
window.__showOnlineLobby = showOnlineLobby;
window.__showChessModeMenu = showChessModeMenu;
window.__showGomokuModeMenu = showGomokuModeMenu;
window.__showDouDizhuModeMenu = showDouDizhuModeMenu;
window.__showAdminPanel = showAdminPanel;
window.__launchOnlineChess = launchOnlineChess;
window.__launchOnlineGomoku = launchOnlineGomoku;
window.__launchOnlineDouDizhu = launchOnlineDouDizhu;
// #endregion
