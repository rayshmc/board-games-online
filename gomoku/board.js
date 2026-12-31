// #region CELL 1: 五子棋棋盤渲染器
// 15x15 方格棋盤，黑白棋子，支援最後一步高亮與獲獎線高亮
import { BOARD_SIZE } from './configurable-rules.js';
import { BaseBoardRenderer } from '../shared/board-renderer.js';

export class BoardRenderer extends BaseBoardRenderer {
  getAspectRatio() {
    return 1; // Gomoku is square
  }

  getPaddingRatio() {
    return 0.06; // 6% of shorter dimension
  }

  getGridDivisor() {
    return BOARD_SIZE - 1; // 15 lines = 14 cells
  }

  getCoords(row, col) {
    return {
      x: this.padding + col * this.cellSize,
      y: this.padding + row * this.cellSize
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

  drawLastMove(lastMove, isFlipped = false) {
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

  // Main draw entry point – adapts gomoku positional args to base class opts object
  draw(board, selected, lastMove, winCells = null, isGameOver = false, overlayText = null, overlayAlpha = 0, isFlipped = false, previewMove = null) {
    super.draw(board, selected, lastMove, {
      winCells,
      isGameOver,
      overlayText,
      overlayAlpha,
      isFlipped,
      previewMove
    });
  }

  drawGameOverBanner() {
    this.drawOnBoardOverlay(
      this.canvas.width / (window.devicePixelRatio || 1),
      this.canvas.height / (window.devicePixelRatio || 1),
      { title: '五子連珠！', subtitle: '遊戲結束' },
      1,
      true
    );
  }
}
// #endregion
