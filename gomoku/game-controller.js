// #region CELL 1: 五子棋遊戲控制器 - 讓我們一起玩個愉快的對戰！♟️
import { BoardRenderer } from './board.js';
import { getInitialBoard, makeMove, undoMove, moveToNotation, BLACK, WHITE, BOARD_SIZE, isBoardFull } from './configurable-rules.js';
import { sounds } from './audio.js';
import { STRINGS, formatGomokuString } from './strings.js';

// 友善的小提示框 - 像朋友一樣輕聲告訴你遊戲消息 💬
export function showToast(message, durationMs = 2600) {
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

class GomokuGame {
  constructor() {
    // 遊戲初始化：載入所有必要元件，準備迎接挑戰！🎮
    this.canvas = document.getElementById('gomoku-board');
    this.renderer = new BoardRenderer(this.canvas);
    this.turnIndicator = document.getElementById('gomoku-turn-indicator');

    // 建立初始空棋盤，黑方先手開始
    this.board = getInitialBoard();
    this.turn = BLACK;
    this.selected = null; // 選中的格子（如果有）
    this.lastMove = null; // 最後一步棋的位置
    this.winCells = null; // 獲勝連線的棋子s
    this.history = []; // 遊戲歷史記錄，方便悔棋
    this.moves = []; // 棋譜（文字記法）
    this.isGameOver = false; // 遊戲是否結束

    // 畫面覆蓋層狀態 - 用於顯示獲勝訊息等動畫效果
    this.overlayText = null;
    this.overlayAlpha = 0;
    this.overlayStartTimeout = null;
    this.overlayInterval = null;

    // 預覽中的格子 - 用於懸停顯示
    this.previewMove = null;

    this.init();
  }

  init() {
    // 設定事件監聽器，讓棋盤和按鈕能與玩家互動 🎯
    this._onResize = () => this.render();
    this._onCanvasClick = (e) => this.handleClick(e);
    this._onCanvasMove = (e) => this.handleMove(e);

    window.addEventListener('resize', this._onResize);
    this.canvas.addEventListener('click', this._onCanvasClick);
    this.canvas.addEventListener('mousemove', this._onCanvasMove);

    this.attachLocalActionHandlers();

    // Reset the shared turn indicator so a previous game's "X wins" text does
    // not linger when a new match is started.
    this.updateStatus();

    // 延後第一次渲染到下一個動畫幀，確保 DOM 已完成佈局
    requestAnimationFrame(() => {
      this.renderer.resize();
      this.render();
    });
  }

  attachLocalActionHandlers() {
    // 綁定遊戲控制按鈕的點擊事件
    const btnRestart = document.getElementById('btn-gomoku-restart');
    const btnUndo = document.getElementById('btn-gomoku-undo');
    const btnCopy = document.getElementById('btn-copy-gomoku-moves');

    if (btnRestart) {
      this._onRestartClick = () => this.restart();
      btnRestart.addEventListener('click', this._onRestartClick);
    }
    if (btnUndo) {
      this._onUndoClick = () => this.undo();
      btnUndo.addEventListener('click', this._onUndoClick);
    }
    if (btnCopy) {
      this._onCopyClick = () => this.copyMoves();
      btnCopy.addEventListener('click', this._onCopyClick);
    }
  }

  teardown() {
    // 清理所有資源和事件監聽器，防止記憶體洩漏 🧹
    this.cancelPendingOverlay();
    this.setRestartAttention(false);
    if (this._onResize) window.removeEventListener('resize', this._onResize);
    if (this.canvas && this._onCanvasClick) {
      this.canvas.removeEventListener('click', this._onCanvasClick);
    }
    if (this.canvas && this._onCanvasMove) {
      this.canvas.removeEventListener('mousemove', this._onCanvasMove);
    }
    const btnRestart = document.getElementById('btn-gomoku-restart');
    const btnUndo = document.getElementById('btn-gomoku-undo');
    const btnCopy = document.getElementById('btn-copy-gomoku-moves');
    if (btnRestart && this._onRestartClick) btnRestart.removeEventListener('click', this._onRestartClick);
    if (btnUndo && this._onUndoClick) btnUndo.removeEventListener('click', this._onUndoClick);
    if (btnCopy && this._onCopyClick) btnCopy.removeEventListener('click', this._onCopyClick);
    this._onRestartClick = null;
    this._onUndoClick = null;
    this._onCopyClick = null;
    this._onCanvasClick = null;
    this._onCanvasMove = null;
    if (this.renderer && typeof this.renderer.destroy === 'function') {
      this.renderer.destroy();
    }
    // Null out references to help GC
    this.renderer = null;
    this.canvas = null;
  }

  restart() {
    // 重新開始一局新遊戲，重置所有狀態並清理舊動畫 ✨
    this.cancelPendingOverlay();
    this.setRestartAttention(false);
    this.board = getInitialBoard();
    this.turn = BLACK;
    this.selected = null;
    this.lastMove = null;
    this.winCells = null;
    this.history = [];
    this.moves = [];
    this.isGameOver = false;
    this.previewMove = null; // Reset preview too
    this.clearOverlay();
    this.updateStatus();
    this.render();
    this.renderMoveRecord();
  }

  undo() {
    // 悔棋功能：退回到上一步，讓你有機會重來！💪
    if (this.history.length === 0) return;
    this.cancelPendingOverlay();
    this.setRestartAttention(false);
    const last = this.history.pop();
    undoMove(this.board, last.row, last.col, BOARD_SIZE);
    this.moves.pop();
    this.lastMove = this.history.length > 0 ? { row: this.history[this.history.length - 1].row, col: this.history[this.history.length - 1].col } : null;
    this.winCells = null;
    this.isGameOver = false;
    // After undo, it should be the turn of the player whose move was just undone.
    this.turn = last.color;
    this.selected = null;
    this.previewMove = null; // Reset preview too
    this.clearOverlay();
    this.updateStatus();
    this.render();
    this.renderMoveRecord();
  }

  // -----------------------------------------------------------------------
  // 動畫提示系統 - 讓獲勝瞬間充滿戲劇性！✨
  // -----------------------------------------------------------------------
  cancelPendingOverlay() {
    if (this.overlayStartTimeout) {
      clearTimeout(this.overlayStartTimeout);
      this.overlayStartTimeout = null;
    }
    if (this.overlayInterval) {
      clearInterval(this.overlayInterval);
      this.overlayInterval = null;
    }
  }

  clearOverlay() {
    this.cancelPendingOverlay();
    this.overlayText = null;
    this.overlayAlpha = 0;
  }

  triggerOverlay(title, subtitle = null, options = {}) {
    // 選項說明：
    //   startDelay (ms)  – 文字完全顯示多久後開始淡出
    //   fadeDuration (ms)- 淡出的時間長度
    //   steps (int)      – 淡化步數（越多越順暢）
    //   persist (bool)   – 如果為 true，就不會淡出（例如最終結果）
    this.cancelPendingOverlay();
    this.overlayText = { title, subtitle };
    this.overlayAlpha = 1.0;

    const startDelay = options.startDelay != null ? options.startDelay : 1600;
    const fadeDuration = options.fadeDuration != null ? options.fadeDuration : 900;
    const steps = options.steps != null ? options.steps : 30;
    const persist = !!options.persist;

    // 立即繪製完全不透明的覆蓋層
    this.render();

    if (persist) {
      return;
    }

    const stepMs = Math.max(16, Math.round(fadeDuration / steps));
    const decrement = 1 / steps;

    this.overlayStartTimeout = setTimeout(() => {
      this.overlayInterval = setInterval(() => {
        this.overlayAlpha -= decrement;
        if (this.overlayAlpha <= 0) {
          this.overlayAlpha = 0;
          this.overlayText = null;
          clearInterval(this.overlayInterval);
          this.overlayInterval = null;
        }
        this.render();
      }, stepMs);
    }, startDelay);
  }

  setRestartAttention(on) {
    // 對局結束時讓「重開」按鈕發光脈動，吸引玩家注意
    const btn = document.getElementById('btn-gomoku-restart');
    if (btn) btn.classList.toggle('restart-attention', !!on);
  }

  updateStatus(customMsg = null, type = null) {
    // Keep the name-bar turn marker in sync with every status change (normal
    // turn switch, check, or a finished game).
    this.updatePlayerTurnHighlight();
    if (customMsg) {
      this.turnIndicator.textContent = customMsg;
      this.turnIndicator.className = type === 'winner' ? 'turn winner' : 'turn check';
      return;
    }

    if (this.isGameOver) return;
    this.turnIndicator.textContent = this.turn === BLACK ? STRINGS.turn.black : STRINGS.turn.white;
    this.turnIndicator.className = `turn ${this.turn === BLACK ? 'black' : 'white'}`;
  }

  // Check for win/draw after each move. Used by online sync when receiving moves from Firebase.
  checkGameState() {
    if (this.isGameOver) return;
    
    const lastMove = this.lastMove;
    if (!lastMove) return;

    const color = this.board[lastMove.row][lastMove.col];
    if (!color) return;

    // Check for win (5 in a row) - compute winCells if not already set
    if (this.winCells || this.getWinCells(lastMove.row, lastMove.col, color)) {
      this.winCells = this.winCells || this.getWinCells(lastMove.row, lastMove.col, color);
      this.isGameOver = true;
      const winner = color === BLACK ? '黑方' : '白方';
      this.onTerminal({ winnerColor: color, winner, reason: 'win' });
      return;
    }

    // Check for draw (board full)
    if (isBoardFull(this.board, BOARD_SIZE)) {
      this.isGameOver = true;
      this.onTerminal({ winnerColor: null, winner: '平手', reason: 'draw' });
      return;
    }

    // Normal turn switch - status already updated in handleClick
    this.updateStatus();
  }

  // Default (local / hotseat) terminal handling: just show the result overlay.
  // Online mode overrides this to also write the result to Firebase.
  onTerminal({ winnerColor, winner, reason }) {
    this.setRestartAttention(true);
    
    if (reason === 'draw') {
      this.updateStatus('平手！', 'winner');
      this.triggerOverlay('平手', '棋盤滿了', { persist: true });
    } else {
      const winnerName = winnerColor === BLACK ? '黑方' : '白方';
      this.updateStatus(`${winnerName}五子連珠獲勝！`, 'winner');
      this.triggerOverlay('五子連珠！', `${winnerName}勝出`, { persist: true });
    }
    sounds.playWin();
  }

  // Online mode: render player names in the name bar.
  renderPlayerNames(blackName, whiteName, role) {
    const nameBar = document.getElementById('player-name-bar-gomoku');
    const nameBlack = document.getElementById('name-black-gomoku');
    const nameWhite = document.getElementById('name-white-gomoku');
    
    console.log('[Gomoku] renderPlayerNames called:', { 
      nameBar: !!nameBar, 
      nameBlack: !!nameBlack, 
      nameWhite: !!nameWhite,
      blackName, whiteName, role,
      nameBarClasses: nameBar?.className,
      nameBarStyle: nameBar?.style.cssText
    });
    
    if (!nameBar || !nameBlack || !nameWhite) {
      console.error('[Gomoku] renderPlayerNames: DOM elements not found!');
      return;
    }

    // Use provided names or fallback to generic labels
    nameBlack.textContent = blackName ? `黑 ${blackName}` : '黑方';
    nameWhite.textContent = whiteName ? `白 ${whiteName}` : '白方';

    // Clear previous 'me' and turn-active markers.
    nameBlack.classList.remove('me', 'turn-active');
    nameWhite.classList.remove('me', 'turn-active');

    // Mark the side that corresponds to the current player.
    if (role === 'black') {
      nameBlack.classList.add('me');
    } else if (role === 'white') {
      nameWhite.classList.add('me');
    }
    // Show the name bar in online mode (CSS handles visibility)
    nameBar.classList.remove('hidden');
    
    this.updatePlayerTurnHighlight();
    
    // If names were missing, try to update later when data becomes available
    if (!blackName || !whiteName) {
      console.log('[Gomoku] Names missing, will retry on next render');
    }
  }

  // Make it obvious whose turn it is in the online name bar: the side on move
  // gets a "▶" marker + pulsing glow in its colour. Harmless in local mode
  // (the bar is hidden there, so the class toggle is invisible) and after the
  // game ends (both sides are cleared).
  updatePlayerTurnHighlight() {
    const nameBlack = document.getElementById('name-black-gomoku');
    const nameWhite = document.getElementById('name-white-gomoku');
    if (!nameBlack || !nameWhite) return;
    const active = this.isGameOver ? null : this.turn;
    nameBlack.classList.toggle('turn-active', active === BLACK);
    nameWhite.classList.toggle('turn-active', active === WHITE);
  }

  // Core move logic - can be overridden by online controller
  makeMove(row, col) {
    if (this.isGameOver) return { success: false };
    if (this.board[row][col] !== null) return { success: false };

    const result = makeMove(this.board, row, col, this.turn, BOARD_SIZE);
    if (!result.success) return result;

    // 播放下棋音效，讓動作更生動 🎵
    sounds.playMove();

    this.history.push({ row, col, color: this.turn });
    this.moves.push(moveToNotation(row, col));
    this.lastMove = { row, col };
    this.winCells = result.win ? this.getWinCells(row, col, this.turn) : null;

    if (result.win) {
      this.isGameOver = true;
      this.previewMove = null;
      const winner = this.turn === BLACK ? '黑方' : '白方';
      this.turnIndicator.textContent = `${winner}獲勝！`;
      this.turnIndicator.className = 'turn winner';
      this.setRestartAttention(true);
      sounds.playWin();
      this.triggerOverlay('五子連珠！', `${winner}獲勝`, { persist: true });
      this.renderMoveRecord();
      this.render();
      return result;
    }

    if (result.draw) {
      this.isGameOver = true;
      this.previewMove = null;
      this.turnIndicator.textContent = '平手！';
      this.turnIndicator.className = 'turn winner';
      this.setRestartAttention(true);
      this.triggerOverlay('平手', '棋盤滿了', { persist: true });
      this.renderMoveRecord();
      this.render();
      return result;
    }

    // 切換回合並更新狀態顯示
    this.turn = this.turn === BLACK ? WHITE : BLACK;
    this.selected = null;
    this.updatePlayerTurnHighlight();
    this.renderMoveRecord();
    this.render();
    return result;
  }

  handleClick(e) {
    if (this.isGameOver) return;

    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const cell = this.renderer.getCellFromPoint(x, y);
    if (!cell) return;

    const { row, col } = cell;
    this.makeMove(row, col);
  }

  // 懸停顯示預覽格子 - 僅在空格顯示
  handleMove(e) {
    if (this.isGameOver) return;
    if (!this.board) return; // Guard against null board

    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const cell = this.renderer.getCellFromPoint(x, y);
    // 只在空白格子顯示預覽，避免混淆
    if (cell && this.board[cell.row][cell.col] === null) {
      this.previewMove = cell;
    } else {
      this.previewMove = null;
    }
    this.render();
  }

  getWinCells(r, c, color) {
    const directions = [[0,1],[1,0],[1,1],[1,-1]];
    
    for (const [dr, dc] of directions) {
      // Find the START of the 5-in-a-row sequence
      let startR = r, startC = c;
      
      // Walk backwards to find the first cell of the line
      while (true) {
        const prevR = startR - dr;
        const prevC = startC - dc;
        if (prevR >= 0 && prevR < BOARD_SIZE && prevC >= 0 && prevC < BOARD_SIZE 
            && this.board[prevR][prevC] === color) {
          startR = prevR;
          startC = prevC;
        } else {
          break;
        }
      }
      
      // Now collect 5 consecutive cells from start
      const cells = [];
      let cr = startR, cc = startC;
      for (let i = 0; i < 5; i++) {
        if (cr >= 0 && cr < BOARD_SIZE && cc >= 0 && cc < BOARD_SIZE 
            && this.board[cr][cc] === color) {
          cells.push({ row: cr, col: cc });
          cr += dr; cc += dc;
        } else {
          break;
        }
      }
      
      if (cells.length === 5) {
        return cells; // Return exactly 5 consecutive cells
      }
    }
    
    return null;
  }
  render() {
    // 重新調整畫布尺寸並繪製最新畫面 🎨
    if (!this.board) return; // Guard against null board
    this.renderer.resize();
    const inGameOver = this.isGameOver;
    this.renderer.draw(
      this.board,
      this.selected,
      this.lastMove,
      this.winCells,
      inGameOver,
      this.overlayText,
      this.overlayAlpha,
      false,           // isFlipped (Gomoku doesn't flip)
      this.previewMove // previewMove (9th parameter)
    );
  }

  renderMoveRecord() {
    // 更新棋譜顯示，讓每步棋都有條有理 📝
    const list = document.getElementById('gomoku-move-record-list');
    if (!list) return;
    const moves = Array.isArray(this.moves) ? this.moves : [];
    let html = '';
    for (let i = 0; i < moves.length; i += 2) {
      const no = (i / 2) + 1;
      const blackMv = moves[i] || '';
      const whiteMv = moves[i + 1] || '';
      html += `<div class="mv-row"><span class="mv-no">${no}.</span>`
        + `<span class="mv-black">${blackMv}</span>`
        + `<span class="mv-white">${whiteMv}</span></div>`;
    }
    list.innerHTML = html;
    list.scrollTop = list.scrollHeight;
  }

  copyMoves() {
    if (!this.moves || this.moves.length === 0) {
      showToast('目前沒有棋譜可複製。');
      return;
    }
    // 格式化棋譜：每行一回合，包含手號
    let text = '';
    for (let i = 0; i < this.moves.length; i += 2) {
      const moveNum = (i / 2) + 1;
      const black = this.moves[i] || '';
      const white = this.moves[i + 1] ? ` ${this.moves[i + 1]}` : '';
      text += `${moveNum}. ${black}${white}\n`;
    }
    // 嘗試使用現代瀏覽器 API 複製 📋
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(() => {
        showToast('棋譜已複製到剪貼簿。');
      }).catch(() => this._copyFallback(text));
    } else {
      // 回退方案：使用舊的 execCommand API
      this._copyFallback(text);
    }
  }

  _copyFallback(text) {
    // 創建一個隱藏的輸入框來處理複製操作 🔧
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'absolute';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      // 執行剪貼板操作
      document.execCommand('copy');
      showToast('棋譜已複製到剪貼簿。');
    } catch (err) {
      showToast('複製失敗，請手動選取棋譜文字。');
    }
    document.body.removeChild(textarea);
  }
}

export function initGomokuGame() {
  return new GomokuGame();
}

export { GomokuGame };
// #endregion