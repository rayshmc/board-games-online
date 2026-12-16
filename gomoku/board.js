// #region CELL 1: 五子棋棋盤渲染器
// 15x15 方格棋盤，黑白棋子，支援最後一步高亮與獲獎線高亮
import { BOARD_SIZE } from './configurable-rules.js';

export class BoardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.padding = 0;
    this.cellSize = 0;
    this.lastBoard = null;
    this.lastOpts = null;

    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      this._ro = new ResizeObserver((entries) => {
        // Ignore resize events when parent is hidden (0 size)
        for (const entry of entries) {
          if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
            this._redrawLast();
            break;
          }
        }
      });
      this._ro.observe(canvas.parentElement);
    }
  }

  _redrawLast() {
    if (!this.lastBoard) return;
    this.resize();
    this.draw(
      this.lastBoard,
      this.lastOpts.selected,
      this.lastOpts.lastMove,
      this.lastOpts.winCells,
      this.lastOpts.isGameOver,
      this.lastOpts.overlayText,
      this.lastOpts.overlayAlpha,
      this.lastOpts.isFlipped,
      this.lastOpts.previewMove
    );
  }

  destroy() {
    if (this._ro) {
      this._ro.disconnect();
      this._ro = null;
    }
    this.lastBoard = null;
    this.lastOpts = null;
  }

  resize() {
    // Use the canvas's own bounding rect as the authoritative size.
    // This MUST match the click handler's `canvas.getBoundingClientRect()`
    // to ensure click coordinates align with the renderer's coordinate system.
    // Use BOTH width and height from the rect to avoid aspect-ratio rounding mismatches.
    const rect = this.canvas.getBoundingClientRect();
    let width = rect.width || 0;
    let height = rect.height || 0;

    // Fallbacks only if the canvas has no layout yet (e.g., hidden view).
    if (!width) {
      width = this.canvas.clientWidth || 0;
    }
    if (!height) {
      height = this.canvas.clientHeight || 0;
    }
    const parent = this.canvas.parentElement;
    if (!width && parent) {
      width = parent.getBoundingClientRect().width || 0;
    }
    if (!height && parent) {
      height = parent.getBoundingClientRect().height || 0;
    }
    // Last resort fallback so the board is never blank.
    if (!width) {
      width = 360;
    }
    if (!height) {
      height = width; // Gomoku is square
    }

    const dpr = window.devicePixelRatio || 1;

    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.scale(dpr, dpr);

    this.cssWidth = width;
    this.cssHeight = height;
    // Padding is 6% of the SHORTER dimension to keep grid centered on non-square layouts
    const refSize = Math.min(width, height);
    this.padding = refSize * 0.06;
    // Cell size based on the shorter dimension to fit the grid
    this.cellSize = (refSize - this.padding * 2) / (BOARD_SIZE - 1);
    return true;
  }

  getCoords(row, col) {
    return {
      x: this.padding + col * this.cellSize,
      y: this.padding + row * this.cellSize,
    };
  }

  getCellFromPoint(x, y) {
    const col = Math.round((x - this.padding) / this.cellSize);
    const row = Math.round((y - this.padding) / this.cellSize);
    if (row >= 0 && row < BOARD_SIZE && col >= 0 && col < BOARD_SIZE) {
      return { row, col };
    }
    return null;
  }
  // 繪製主入口
  draw(board, selected, lastMove, winCells = null, isGameOver = false, overlayText = null, overlayAlpha = 0, isFlipped = false, previewMove = null) {
    this.lastBoard = board;
    this.lastOpts = { selected, lastMove, winCells, isGameOver, overlayText, overlayAlpha, isFlipped, previewMove };

    const dpr = window.devicePixelRatio || 1;
    const width = this.canvas.width / dpr;
    const height = this.canvas.height / dpr;
    if (!width || !height) return;

    this.ctx.clearRect(0, 0, width, height);
    this.drawGrid();
    this.drawLastMove(lastMove);
    this.drawWinLine(winCells);
    this.drawPieces(board);
    if (selected) {
      this.drawSelectionRing(selected);
    }
    if (overlayText && overlayAlpha > 0) {
      this.drawOnBoardOverlay(width, height, overlayText, overlayAlpha, isGameOver);
    } else if (isGameOver && winCells) {
      this.drawGameOverBanner();
    }
    // 繪製懸停預覽格子（對局結束後不再顯示，避免蓋在結束提示上）
    if (previewMove && !isGameOver) {
      this.drawPreviewMove(previewMove);
    }
  }

  drawGrid() {
    const ctx = this.ctx;
    ctx.strokeStyle = '#5c4033';
    ctx.lineWidth = 2;
    ctx.beginPath();

    for (let i = 0; i < BOARD_SIZE; i++) {
      const p1 = this.getCoords(i, 0);
      const p2 = this.getCoords(i, BOARD_SIZE - 1);
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);

      const p3 = this.getCoords(0, i);
      const p4 = this.getCoords(BOARD_SIZE - 1, i);
      ctx.moveTo(p3.x, p3.y);
      ctx.lineTo(p4.x, p4.y);
    }
    ctx.stroke();

    const center = Math.floor(BOARD_SIZE / 2);
    const c = this.getCoords(center, center);
    ctx.fillStyle = '#5c4033';
    ctx.beginPath();
    ctx.arc(c.x, c.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  drawLastMove(lastMove) {
    if (!lastMove) return;
    const { x, y } = this.getCoords(lastMove.row, lastMove.col);
    const radius = this.cellSize * 0.35;
    this.ctx.beginPath();
    this.ctx.arc(x, y, radius, 0, Math.PI * 2);
    this.ctx.fillStyle = 'rgba(255, 235, 59, 0.4)';
    this.ctx.fill();
    this.ctx.strokeStyle = 'rgba(13, 71, 161, 0.9)';
    this.ctx.lineWidth = 2;
    this.ctx.stroke();
  }

  drawWinLine(winCells) {
    if (!winCells || winCells.length === 0) return;
    const ctx = this.ctx;
    ctx.beginPath();
    const start = this.getCoords(winCells[0].row, winCells[0].col);
    const end = this.getCoords(winCells[winCells.length - 1].row, winCells[winCells.length - 1].col);
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.strokeStyle = '#ffd700';
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  drawPieces(board) {
    const radius = this.cellSize * 0.4;
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        const piece = board[r][c];
        if (!piece) continue;
        const { x, y } = this.getCoords(r, c);
        const isBlack = piece === 'b';

        // Draw a subtle board-coloured halo under black stones so they read
        // clearly against the tan background (same colour as the board box).
        if (isBlack) {
          this.ctx.beginPath();
          this.ctx.arc(x, y, radius * 0.95, 0, Math.PI * 2);
          this.ctx.fillStyle = '#e2c08d';
          this.ctx.fill();
        }

        this.ctx.beginPath();
        this.ctx.arc(x, y, radius, 0, Math.PI * 2);
        this.ctx.fillStyle = isBlack ? '#212121' : '#fafafa';
        this.ctx.fill();
        this.ctx.lineWidth = 2;
        this.ctx.strokeStyle = isBlack ? '#000000' : '#cccccc';
        this.ctx.stroke();

        if (!isBlack) {
          this.ctx.beginPath();
          this.ctx.arc(x - radius * 0.25, y - radius * 0.25, radius * 0.25, 0, Math.PI * 2);
          this.ctx.fillStyle = 'rgba(255,255,255,0.6)';
          this.ctx.fill();
        }
      }
    }
  }

  drawSelectionRing(cell) {
    const { x, y } = this.getCoords(cell.row, cell.col);
    this.ctx.beginPath();
    this.ctx.arc(x, y, this.cellSize * 0.42, 0, Math.PI * 2);
    this.ctx.strokeStyle = '#4caf50';
    this.ctx.lineWidth = 3;
    this.ctx.stroke();
  }

  // 繪製懸停預覽格子 - 半透明黃色表示可下的位置
  drawPreviewMove(cell) {
    const { x, y } = this.getCoords(cell.row, cell.col);
    const radius = this.cellSize * 0.4;
    // 總是顯示預覽，讓玩家知道滑鼠所在位置
    this.ctx.beginPath();
    this.ctx.arc(x, y, radius, 0, Math.PI * 2);
    this.ctx.fillStyle = 'rgba(255, 255, 0, 0.3)';
    this.ctx.fill();
    this.ctx.strokeStyle = 'rgba(255, 255, 0, 0.5)';
    this.ctx.lineWidth = 2;
    this.ctx.stroke();
  }

  drawGameOverBanner() {
    const width = this.canvas.width / (window.devicePixelRatio || 1);
    const height = this.canvas.height / (window.devicePixelRatio || 1);
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#ffd700';
    ctx.font = `bold ${this.cellSize * 0.9}px "Kaiti SC", "KaiTi", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('五子連珠！', width / 2, height / 2 - this.cellSize * 0.3);
    ctx.font = `bold ${this.cellSize * 0.5}px "Kaiti SC", "KaiTi", sans-serif`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('遊戲結束', width / 2, height / 2 + this.cellSize * 0.3);
    ctx.restore();
  }

  // 繪製疊加文字（遊戲結束標題 / 副標題），參考象棋的 drawOnBoardOverlay
  drawOnBoardOverlay(width, height, text, alpha, isGameOver = false) {
    const ctx = this.ctx;
    ctx.save();

    if (isGameOver) {
      const boxWidth = width * 0.72;
      const boxHeight = this.cellSize * 2.2;
      const boxX = (width - boxWidth) / 2;
      const boxY = (height - boxHeight) / 2;

      ctx.fillStyle = `rgba(33, 33, 33, ${0.92 * alpha})`;
      ctx.fillRect(boxX, boxY, boxWidth, boxHeight);

      ctx.strokeStyle = `rgba(255, 215, 0, ${alpha})`;
      ctx.lineWidth = 4;
      ctx.strokeRect(boxX, boxY, boxWidth, boxHeight);

      const hasSubtitle = !!(text.subtitle);
      const titleY = hasSubtitle ? height / 2 - this.cellSize * 0.42 : height / 2;

      ctx.font = `bold ${this.cellSize * 0.9}px "Kaiti SC", "KaiTi", sans-serif`;
      ctx.fillStyle = `rgba(255, 215, 0, ${alpha})`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text.title, width / 2, titleY);

      if (hasSubtitle) {
        ctx.font = `bold ${this.cellSize * 0.5}px "Kaiti SC", "KaiTi", sans-serif`;
        ctx.fillStyle = `rgba(255, 255, 255, ${0.9 * alpha})`;
        ctx.fillText(text.subtitle, width / 2, height / 2 + this.cellSize * 0.42);
      }
    } else {
      const bannerHeight = this.cellSize * 1.2;
      const bannerY = (height - bannerHeight) / 2;

      ctx.fillStyle = `rgba(211, 47, 47, ${0.85 * alpha})`;
      ctx.fillRect(0, bannerY, width, bannerHeight);

      ctx.strokeStyle = `rgba(255, 215, 0, ${alpha})`;
      ctx.lineWidth = 3;
      ctx.strokeRect(0, bannerY, width, bannerHeight);

      ctx.font = `bold ${this.cellSize * 0.75}px "Kaiti SC", "KaiTi", sans-serif`;
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text.title, width / 2, height / 2);
    }

    ctx.restore();
  }
}