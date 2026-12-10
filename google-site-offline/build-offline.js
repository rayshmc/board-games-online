const fs = require('fs');

// Read all source files
const baseCss = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\css\\base.css', 'utf8');
const gameCss = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\css\\game.css', 'utf8');
const onlineCss = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\css\\online.css', 'utf8');
const chatCss = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\css\\chat.css', 'utf8');
const mobileCss = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\css\\mobile.css', 'utf8');
const recordCss = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\css\\record.css', 'utf8');
const gomokuCss = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\css\\gomoku.css', 'utf8');

// Read JS modules
const chessRules = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\chinese-chess\\rules.js', 'utf8');
const chessNotation = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\chinese-chess\\notation.js', 'utf8');
const chessBoard = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\chinese-chess\\board.js', 'utf8');
const chessAudio = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\chinese-chess\\audio.js', 'utf8');
const chessAi = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\chinese-chess\\ai.js', 'utf8');
const chessGameController = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\chinese-chess\\game-controller.js', 'utf8');

const gomokuConfigurableRules = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\gomoku\\configurable-rules.js', 'utf8');
const gomokuBoard = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\gomoku\\board.js', 'utf8');
const gomokuAudio = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\gomoku\\audio.js', 'utf8');
const gomokuStrings = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\gomoku\\strings.js', 'utf8');
const gomokuGameController = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\gomoku\\game-controller.js', 'utf8');

// Read main.js for router logic
const mainJs = fs.readFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\main.js', 'utf8');

// Helper to strip exports and imports
function stripExportsImports(code) {
  return code
    .replace(/export\s+/g, '')
    .replace(/import\s+.*?from\s+['"][^'"]+['"];?\n/g, '');
}

// Process CSS - remove online-only parts
function processOnlineCss(css) {
  return css
    .replace(/\.online-lobby-wrapper[\s\S]*?body:not\(\.online-chess\) \.board-and-record\{justify-content:center\}/g, '')
    .replace(/body\.online-gomoku[\s\S]*?@media \(min-width:1101px\)\{/g, '')
    .replace(/body\.online-gomoku[\s\S]*?}/g, '')
    .replace(/@media \(min-width:1101px\)\{[\s\S]*?}/g, '');
}

function processChatCss(css) {
  return css
    .replace(/\.chat-mount[\s\S]*?body:not\(\.online-chess\) \.board-and-record\{justify-content:center\}/g, '');
}

function processGomokuCss(css) {
  return css
    .replace(/body\.online-gomoku[\s\S]*?@media \(min-width:1101px\)\{/g, '')
    .replace(/body\.online-gomoku[\s\S]*?}/g, '')
    .replace(/@media \(min-width:1101px\)\{[\s\S]*?}/g, '');
}

// Build the offline HTML
const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="theme-color" content="#2b3a2a">
  <meta name="description" content="棋類離線遊戲：中國象棋與五子棋，支援單機雙人、人機對戰。">
  <title>棋類離線大廳</title>
  <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>♟</text></svg>">
  <style>
/* base.css */
${baseCss}

/* game.css */
${gameCss}

/* online.css - keep only offline relevant parts */
${processOnlineCss(onlineCss)}

/* chat.css - keep only offline relevant parts */
${processChatCss(chatCss)}

/* mobile.css */
${mobileCss}

/* record.css */
${recordCss}

/* gomoku.css - keep only offline relevant parts */
${processGomokuCss(gomokuCss)}

/* HIDDEN ONLINE MODES IN OFFLINE EMBED (override) */
.mode-card[data-mode="online-pvp"]{display:none!important}
.mode-card[data-mode="gomoku-online-pvp"]{display:none!important}
  </style>
</head>
<body>
  <div class="app-container">
    <header class="app-header">
      <div class="logo-area" id="btn-home">
        <h2>棋類離線大廳</h2>
      </div>
      <button id="btn-back-menu" class="btn-secondary hidden">返回</button>
    </header>

    <!-- Main Menu -->
    <main id="game-menu" class="view-section">
      <h2 class="menu-title">請選擇遊戲</h2>
      <div class="game-grid">
        <div class="game-card" data-game="chinese-chess">
          <div class="card-icon">象棋</div>
          <h3>中國象棋</h3>
          <p>傳統對弈，單機雙人 / 人機對戰 / 完整規則與音效</p>
          <button class="btn-primary">進入遊戲</button>
        </div>

        <div class="game-card" data-game="gomoku">
          <div class="card-icon">五子</div>
          <h3>五子棋</h3>
          <p>黑白對弈，五子連珠，單機雙人對戰</p>
          <button class="btn-primary">進入遊戲</button>
        </div>
      </div>
    </main>

    <!-- Chinese Chess Mode Menu -->
    <section id="chess-mode-menu" class="view-section hidden">
      <h2 class="menu-title">選擇中國象棋對戰模式</h2>
      <div class="mode-grid">
        <div class="mode-card" data-mode="local-pvp">
          <h3>本機雙人對弈</h3>
          <p>同機對戰，輪流執子，棋盤自動旋轉翻轉</p>
          <button class="btn-primary">開始對戰</button>
        </div>

        <div class="mode-card" data-mode="local-pve">
          <h3>人機對戰</h3>
          <p>挑戰AI對手，難度可調</p>
          <button class="btn-primary">開始對戰</button>
        </div>
      </div>
    </section>

    <!-- Gomoku Mode Menu -->
    <section id="gomoku-mode-menu" class="view-section hidden">
      <h2 class="menu-title">選擇五子棋對戰模式</h2>
      <div class="mode-grid">
        <div class="mode-card" data-mode="gomoku-local-pvp">
          <h3>本機雙人對弈</h3>
          <p>同機對戰，黑先白後，五子連珠獲勝</p>
          <button class="btn-primary">開始對戰</button>
        </div>
      </div>
    </section>

    <!-- AI Difficulty Modal -->
    <div id="ai-difficulty-modal" class="modal hidden">
      <div class="modal-content">
        <h3>人機對戰</h3>
        <p>請選擇 AI 難度（你執紅先手）</p>
        <div class="difficulty-grid">
          <button class="difficulty-btn" data-difficulty="easy">
            <strong>簡單</strong>
            <span>隨機應戰，適合初學者</span>
          </button>
          <button class="difficulty-btn" data-difficulty="medium">
            <strong>普通</strong>
            <span>會計算數步，攻守兼備</span>
          </button>
          <button class="difficulty-btn" data-difficulty="hard">
            <strong>困難</strong>
            <span>搜尋更深，思考較久</span>
          </button>
        </div>
        <button id="btn-ai-cancel" class="btn-secondary">取消</button>
      </div>
    </div>

    <!-- Chinese Chess Game View -->
    <section id="view-chinese-chess" class="view-section hidden">
      <div class="game-wrapper">
        <div class="game-header">
          <div class="status-bar">
            <span id="turn-indicator" class="turn red">紅方走棋</span>
          </div>
          <div id="player-name-bar" class="player-name-bar hidden">
            <span id="name-red" class="pname red-side">紅方</span>
            <span class="pname vs">VS</span>
            <span id="name-black" class="pname black-side">黑方</span>
          </div>
        </div>

        <div class="board-and-record">
          <div class="board-container">
            <canvas id="chess-board"></canvas>
          </div>

          <div id="move-record-panel" class="move-record-panel">
            <div class="move-record-title">棋譜記錄 <button id="btn-copy-moves" class="btn-copy-moves">複製棋譜</button></div>
            <div id="move-record-list" class="move-record-list"></div>
          </div>
        </div>

        <footer class="controls">
          <button id="btn-restart" class="btn">重開</button>
          <button id="btn-undo" class="btn">悔棋</button>
          <button id="btn-flip-toggle" class="btn" title="切換棋盤自動翻轉">翻轉棋盤: 開</button>
        </footer>
      </div>
    </section>

    <!-- Gomoku Game View -->
    <section id="view-gomoku" class="view-section hidden">
      <div class="game-wrapper gomoku-game-wrapper">
        <div class="gomoku-header">
          <div class="turn-indicator-box black">
            <span id="gomoku-turn-indicator" class="turn">黑方走棋</span>
          </div>
        </div>

        <div id="player-name-bar-gomoku" class="player-name-bar hidden">
          <span id="name-black-gomoku" class="pname black-side">黑方</span>
          <span class="pname vs">VS</span>
          <span id="name-white-gomoku" class="pname white-side">白方</span>
        </div>

        <div class="board-and-record">
          <div class="board-container gomoku-board-container">
            <canvas id="gomoku-board"></canvas>
          </div>

          <div id="gomoku-move-record-panel" class="move-record-panel">
            <div class="move-record-title">棋譜記錄 <button id="btn-copy-gomoku-moves" class="btn-copy-moves">複製棋譜</button></div>
            <div id="gomoku-move-record-list" class="move-record-list"></div>
          </div>
        </div>

        <footer class="controls">
          <button id="btn-gomoku-restart" class="btn">重開</button>
          <button id="btn-gomoku-undo" class="btn">悔棋</button>
        </footer>
      </div>
    </section>
  </div>

  <script>
// ========================================================================
// ALL JAVASCRIPT INLINED - Offline Only
// ========================================================================

// --- Shared Toast ---
function showToast(message, durationMs = 2600) {
  let host = document.getElementById('game-toast');
  if (!host) {
    host = document.createElement('div');
    host.id = 'game-toast';
    host.className = 'game-toast';
    document.body.appendChild(host);
  }
  host.textContent = message;
  host.classList.add('show');
  if (showToast._timer) clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => host.classList.remove('show'), durationMs);
}

// ========================================================================
// CHINESE CHESS - RULES & BOARD LOGIC
// ========================================================================
${stripExportsImports(chessRules)}

// Notation
${stripExportsImports(chessNotation)}

// Board Renderer
${stripExportsImports(chessBoard)}

// Audio
${stripExportsImports(chessAudio)}

// AI
${stripExportsImports(chessAi)}

// ========================================================================
// GOMOKU - RULES & BOARD LOGIC
// ========================================================================
${stripExportsImports(gomokuConfigurableRules)}

// Gomoku Board Renderer
${stripExportsImports(gomokuBoard)}

// Gomoku Audio
${stripExportsImports(gomokuAudio)}

// Gomoku Strings
${stripExportsImports(gomokuStrings)}

// ========================================================================
// CHINESE CHESS - GAME CONTROLLER (Local)
// ========================================================================
${stripExportsImports(chessGameController)}

// ========================================================================
// GOMOKU - GAME CONTROLLER (Local)
// ========================================================================
${stripExportsImports(gomokuGameController)}

// ========================================================================
// ROUTER / MAIN APP LOGIC (Offline Only)
// ========================================================================

let activeChessGame = null;
let localChessGame = null;
let localGomokuGame = null;
let activeGomokuGame = null;

const menuSection = document.getElementById('game-menu');
const modeMenuSection = document.getElementById('chess-mode-menu');
const gomokuModeMenuSection = document.getElementById('gomoku-mode-menu');
const chessSection = document.getElementById('view-chinese-chess');
const gomokuSection = document.getElementById('view-gomoku');
const btnBackMenu = document.getElementById('btn-back-menu');

function hideAllViews() { [menuSection, modeMenuSection, gomokuModeMenuSection, chessSection, gomokuSection].forEach(sec => { if (sec) sec.classList.add('hidden'); }); }
function showMainLobby() { hideAllViews(); menuSection.classList.remove('hidden'); btnBackMenu.classList.add('hidden'); }
function showChessModeMenu() { hideAllViews(); modeMenuSection.classList.remove('hidden'); btnBackMenu.classList.remove('hidden'); }
function showGomokuModeMenu() { hideAllViews(); gomokuModeMenuSection.classList.remove('hidden'); btnBackMenu.classList.remove('hidden'); }

function prepareLocalChessBoard() {
  teardownGomoku();
  hideAllViews();
  chessSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
  const nameBar = document.getElementById('player-name-bar');
  const specBanner = document.getElementById('spectator-banner');
  if (nameBar) nameBar.classList.add('hidden');
  if (specBanner) specBanner.classList.add('hidden');
  ['btn-restart', 'btn-undo', 'btn-flip-toggle'].forEach(id => { const el = document.getElementById(id); if (el) { el.onclick = null; el.disabled = false; } });
  if (localChessGame) { try { localChessGame.teardown(); } catch (e) {} localChessGame = null; }
  activeChessGame = null;
}
async function launchChineseChessLocalPvP() {
  await prepareLocalChessBoard();
  const flipBtn = document.getElementById('btn-flip-toggle');
  if (flipBtn) flipBtn.classList.remove('hidden');
  localChessGame = new GameController();
  localChessGame.configureHotseat();
  activeChessGame = localChessGame;
}
async function launchChineseChessLocalPvE(difficulty = 'medium') {
  await prepareLocalChessBoard();
  const flipBtn = document.getElementById('btn-flip-toggle');
  if (flipBtn) flipBtn.classList.add('hidden');
  localChessGame = new GameController();
  activeChessGame = localChessGame;
  localChessGame.configureAI({ aiColor: 'b', humanColor: 'r', difficulty });
}

function teardownGomoku() {
  const game = activeGomokuGame || localGomokuGame;
  if (game && typeof game.teardown === 'function') { try { game.teardown(); } catch (e) {} }
  activeGomokuGame = null;
  localGomokuGame = null;
}
async function launchGomokuLocalPvP() {
  teardownGomoku();
  if (activeChessGame) { try { activeChessGame.teardown(); } catch (e) {} activeChessGame = null; }
  if (localChessGame) { try { localChessGame.teardown(); } catch (e) {} localChessGame = null; }
  hideAllViews();
  gomokuSection.classList.remove('hidden');
  btnBackMenu.classList.remove('hidden');
  const nameBar = document.getElementById('player-name-bar-gomoku');
  const specBanner = document.getElementById('spectator-banner-gomoku');
  if (nameBar) nameBar.classList.add('hidden');
  if (specBanner) specBanner.classList.add('hidden');
  const gomokuRecPanel = document.getElementById('gomoku-move-record-panel');
  if (gomokuRecPanel) gomokuRecPanel.classList.remove('hidden');
  ['btn-gomoku-restart', 'btn-gomoku-undo'].forEach(id => { const el = document.getElementById(id); if (el) { el.onclick = null; el.disabled = false; } });
  localGomokuGame = new GomokuGame();
  activeGomokuGame = localGomokuGame;
}

// Event Binding
document.querySelectorAll('.game-card').forEach(card => {
  card.addEventListener('click', () => {
    if (card.dataset.game === 'chinese-chess') showChessModeMenu();
    else if (card.dataset.game === 'gomoku') showGomokuModeMenu();
  });
});
document.querySelectorAll('.mode-card').forEach(card => {
  card.addEventListener('click', () => {
    if (card.classList.contains('disabled')) return;
    const modeType = card.dataset.mode;
    if (modeType === 'local-pvp') launchChineseChessLocalPvP();
    else if (modeType === 'local-pve') showAiDifficultyModal();
    else if (modeType === 'gomoku-local-pvp') launchGomokuLocalPvP();
  });
});

btnBackMenu.addEventListener('click', () => {
  if (!chessSection.classList.contains('hidden')) {
    if (activeChessGame && typeof activeChessGame.cancelPendingAI === 'function') activeChessGame.cancelPendingAI();
    showChessModeMenu();
  } else if (!gomokuSection.classList.contains('hidden')) {
    teardownGomoku();
    showMainLobby();
  } else {
    showMainLobby();
  }
});

document.getElementById('btn-home').addEventListener('click', () => {
  if (activeChessGame && typeof activeChessGame.cancelPendingAI === 'function') activeChessGame.cancelPendingAI();
  teardownGomoku();
  showMainLobby();
});

// AI Difficulty Modal
const aiDifficultyModal = document.getElementById('ai-difficulty-modal');
function showAiDifficultyModal() {
  if (!aiDifficultyModal) { launchChineseChessLocalPvE('medium'); return; }
  aiDifficultyModal.classList.remove('hidden');
}
function hideAiDifficultyModal() { if (aiDifficultyModal) aiDifficultyModal.classList.add('hidden'); }
if (aiDifficultyModal) {
  aiDifficultyModal.querySelectorAll('.difficulty-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const difficulty = btn.dataset.difficulty || 'medium';
      hideAiDifficultyModal();
      launchChineseChessLocalPvE(difficulty);
    });
  });
  const cancelBtn = document.getElementById('btn-ai-cancel');
  if (cancelBtn) cancelBtn.addEventListener('click', hideAiDifficultyModal);
  aiDifficultyModal.addEventListener('click', e => { if (e.target === aiDifficultyModal) hideAiDifficultyModal(); });
}

// Initial render
requestAnimationFrame(() => {
  if (document.getElementById('chess-board')) {
    // Force a render cycle if on chess board view
  }
});

  </script>
</body>
</html>`;

// Write the result
fs.writeFileSync('C:\\Users\\User\\Documents\\boardgamesonline\\google-site-offline\\index.html', html, 'utf8');
console.log('Done! Length:', html.length);