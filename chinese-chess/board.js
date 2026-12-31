// #region CELL 1: 字體對應與棋盤字符
const CHAR_MAP = {
  'r_k': '帥', 'r_a': '仕', 'r_b': '相', 'r_n': '傌', 'r_r': '俥', 'r_c': '砲', 'r_p': '兵',
  'b_k': '將', 'b_a': '士', 'b_b': '象', 'b_n': '馬', 'b_r': '車', 'b_c': '炮', 'b_p': '卒'
};

// River band text (Traditional Chinese). Extracted to a constant so it can be
// localized or modified without touching the renderer logic (ISSUES.md #436).
const RIVER_TEXTS = { left: '楚 河', right: '漢 界' };

import { BaseBoardRenderer } from '../shared/board-renderer.js';

export class BoardRenderer extends BaseBoardRenderer {
  getAspectRatio() {
    return 10 / 9; // Chess board is 9:10 (w:h)
  }

  getPaddingRatio() {
    return 0.08; // 8% of shorter dimension
  }

  getGridDivisor() {
    return 8; // 9 lines = 8 cells
  }

  // 支援根據當前執子方自動旋轉棋盤座標
  getCoords(row, col, isFlipped = false) {
    const actualRow = isFlipped ? 9 - row : row;
    const actualCol = isFlipped ? 8 - col : col;
    return {
      x: this.padding + actualCol * this.cellSize,
      y: this.padding + actualRow * this.cellSize
    };
  }

  getCellFromPoint(x, y, isFlipped = false) {
    const col = Math.round((x - this.padding) / this.cellSize);
    const row = Math.round((y - this.padding) / this.cellSize);
    if (row >= 0 && row < 10 && col >= 0 && col < 9) {
      return {
        row: isFlipped ? 9 - row : row,
        col: isFlipped ? 8 - col : col
      };
    }
    return null;
  }

  // Draw a palace line between two intersections
  drawLine(r1, c1, r2, c2, isFlipped) {
    const p1 = this.getCoords(r1, c1, isFlipped);
    const p2 = this.getCoords(r2, c2, isFlipped);
    this.ctx.beginPath();
    this.ctx.moveTo(p1.x, p1.y);
    this.ctx.lineTo(p2.x, p2.y);
    this.ctx.stroke();
  }

  drawGrid(isFlipped = false) {
    const ctx = this.ctx;
    ctx.strokeStyle = '#5c4033';
    ctx.lineWidth = 2;

    for (let r = 0; r < 10; r++) {
      const p1 = this.getCoords(r, 0, isFlipped);
      const p2 = this.getCoords(r, 8, isFlipped);
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
    }
    for (let c = 0; c < 9; c++) {
      const p1 = this.getCoords(0, c, isFlipped);
      const p2 = this.getCoords(4, c, isFlipped);
      const p3 = this.getCoords(5, c, isFlipped);
      const p4 = this.getCoords(9, c, isFlipped);
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p3.x, p3.y); ctx.lineTo(p4.x, p4.y); ctx.stroke();
    }

    this.drawLine(0, 3, 2, 5, isFlipped);
    this.drawLine(0, 5, 2, 3, isFlipped);
    this.drawLine(7, 3, 9, 5, isFlipped);
    this.drawLine(7, 5, 9, 3, isFlipped);

    ctx.font = `bold ${this.cellSize * 0.45}px sans-serif`;
    ctx.fillStyle = '#5c4033';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // The river band sits between logical rows 4 and 5. In screen space it is
    // always centered at row 4.5 regardless of board orientation, so compute
    // the Y directly (creating fragile flip-dependent offsets caused the text
    // to be drawn outside the river on the flipped/black board).
    const riverCenterY = this.padding + 4.5 * this.cellSize;
    const leftCol = this.getCoords(0, 2, isFlipped);   // x honours horizontal flip
    const rightCol = this.getCoords(0, 6, isFlipped);
    ctx.fillText(RIVER_TEXTS.left, leftCol.x, riverCenterY);
    ctx.fillText(RIVER_TEXTS.right, rightCol.x, riverCenterY);
  }

  drawPieces(board, isFlipped = false) {
    const radius = this.cellSize * 0.4;
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 9; c++) {
        const piece = board[r][c];
        if (!piece) continue;

        const { x, y } = this.getCoords(r, c, isFlipped);
        const isRed = piece.startsWith('r');

        this.ctx.beginPath();
        this.ctx.arc(x, y, radius, 0, Math.PI * 2);
        this.ctx.fillStyle = '#fbe9e7';
        this.ctx.fill();
        this.ctx.lineWidth = 3;
        this.ctx.strokeStyle = isRed ? '#d32f2f' : '#212121';
        this.ctx.stroke();

        this.ctx.beginPath();
        this.ctx.arc(x, y, radius * 0.82, 0, Math.PI * 2);
        this.ctx.lineWidth = 1;
        this.ctx.stroke();

        this.ctx.font = `bold ${radius * 1.1}px "Noto Sans SC", "Kaiti SC", "KaiTi", sans-serif`;
        this.ctx.fillStyle = isRed ? '#d32f2f' : '#212121';
        this.ctx.textAlign = 'center';
        this.ctx.textBaseline = 'middle';
        this.ctx.fillText(CHAR_MAP[piece], x, y);
      }
    }
  }

  drawLastMove(lastMove, isFlipped = false, board) {
    // Move coordinates are logical, just like pieces; apply the same screen rotation.
    // Origin square of the last move: blue highlight with dark outline
    this.highlightCell(
      lastMove.from,
      'rgba(41, 182, 246, 0.5)',
      isFlipped,
      'rgba(13, 71, 161, 0.9)'
    );
    // Destination square: yellow highlight
    this.highlightCell(lastMove.to, 'rgba(255, 235, 59, 0.5)', isFlipped);
    // Add a glow effect on the moved piece at its new position (destination)
    const destPiece = board[lastMove.to.row][lastMove.to.col];
    if (destPiece) {
      this.drawPieceGlow(lastMove.to, isFlipped);
    }
  }

  // Main draw entry point – adapts chess positional args to base class opts object
  draw(board, selected, lastMove, checkingKingPos = null, overlayText = null, overlayAlpha = 0, isGameOver = false, isFlipped = false) {
    super.draw(board, selected, lastMove, {
      checkingKingPos,
      isGameOver,
      overlayText,
      overlayAlpha,
      isFlipped
    });
  }
}
// #endregion
