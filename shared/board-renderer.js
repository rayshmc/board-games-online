// TYPE-DEBT: pre-existing checkJs errors (config/{}-typing, DOM casts) - tracked for cleanup; do not add new untyped code here.
// @ts-nocheck
// #region Shared Board Renderer Base Class
// Base class for canvas board renderers (Chinese Chess, Gomoku).
// Extracts the ~70% duplicate code between chinese-chess/board.js and
// gomoku/board.js into a single shared class with virtual methods for
// game-specific drawing. See ISSUES.md: "Board renderers have significant
// duplicate code".
//
// Subclasses must implement:
//   getAspectRatio()   – fallback width/height ratio when canvas has no size
//   getPaddingRatio()  – padding as fraction of shorter dimension
//   getGridDivisor()   – divisor for cell size (chess: 8, gomoku: BOARD_SIZE-1)
//   getCoords(row, col, isFlipped) – canvas coords for a board cell
//   getCellFromPoint(x, y, isFlipped) – board cell from canvas coords
//   drawGrid(isFlipped) – draw the board grid lines
//   drawPieces(board, isFlipped) – draw all pieces on the board
//
// Optional virtuals (default no-op):
//   drawLastMove(lastMove, isFlipped)
//   drawWinLine(winCells)
//   drawPreviewMove(cell)
export class BaseBoardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.padding = 0;
    this.cellSize = 0;
    this.lastBoard = null;
    this.lastOpts = null;

    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      this._ro = new ResizeObserver((entries) => {
        // Defer to next frame to avoid "ResizeObserver loop completed with
        // undelivered notifications" when the callback triggers layout.
        requestAnimationFrame(() => {
          for (const entry of entries) {
            // Only redraw when the observed element has actual dimensions
            if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
              this._redrawLast();
              break;
            }
          }
        });
      });
      this._ro.observe(canvas.parentElement);
    }
  }

  _redrawLast() {
    if (!this.lastBoard) return;
    // Skip redraw if canvas has no layout size yet (prevents blank board on mobile layout shifts)
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    this.resize();
    const dpr = window.devicePixelRatio || 1;
    const width = this.canvas.width / dpr;
    const height = this.canvas.height / dpr;
    // Cached options already use the base signature; subclass draw adapters
    // take positional arguments and would discard overlays and win state.
    BaseBoardRenderer.prototype.draw.call(this,
      this.lastBoard,
      this.lastOpts.selected,
      this.lastOpts.lastMove,
      this.lastOpts
    );
  }

  // Release the ResizeObserver so a discarded renderer (e.g. the previous
  // controller after switching between local and online play) stops redrawing
  // the shared canvas.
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
    let usedFallback = false;
    if (!width) {
      width = 360;
      usedFallback = true;
    }
    if (!height) {
      height = width * this.getAspectRatio();
      usedFallback = true;
    }

    const dpr = window.devicePixelRatio || 1;

    // Reset any previous transform before applying DPR scale, otherwise
    // repeated resize() calls (invoked every render) compound the scale.
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.scale(dpr, dpr);

    this.cssWidth = width;
    this.cssHeight = height;
    // Padding is a fraction of the SHORTER dimension to keep grid centered on non-square layouts
    const refSize = Math.min(width, height);
    this.padding = refSize * this.getPaddingRatio();
    // Cell size based on the shorter dimension to fit the grid
    this.cellSize = (refSize - this.padding * 2) / this.getGridDivisor();
    return !usedFallback;
  }

  // ============================================================
  // VIRTUAL METHODS – subclasses must implement
  // ============================================================

  // Fallback width/height ratio when canvas has no layout size (chess: 10/9, gomoku: 1)
  getAspectRatio() {
    throw new Error('getAspectRatio() must be implemented by subclass');
  }

  // Padding as fraction of shorter dimension (chess: 0.08, gomoku: 0.06)
  getPaddingRatio() {
    throw new Error('getPaddingRatio() must be implemented by subclass');
  }

  // Divisor for cell size calculation (chess: 8 for 9 lines, gomoku: BOARD_SIZE-1)
  getGridDivisor() {
    throw new Error('getGridDivisor() must be implemented by subclass');
  }

  // Canvas coordinates for a board cell
  getCoords(row, col, isFlipped = false) {
    throw new Error('getCoords() must be implemented by subclass');
  }

  // Board cell from canvas coordinates
  getCellFromPoint(x, y, isFlipped = false) {
    throw new Error('getCellFromPoint() must be implemented by subclass');
  }

  // Draw the board grid lines
  drawGrid(isFlipped = false) {
    throw new Error('drawGrid() must be implemented by subclass');
  }

  // Draw all pieces on the board
  drawPieces(board, isFlipped = false) {
    throw new Error('drawPieces() must be implemented by subclass');
  }

  // ============================================================
  // OPTIONAL VIRTUALS – default no-op implementations
  // ============================================================

  drawLastMove(lastMove, isFlipped = false) {
    // Subclasses may override (e.g. chess highlights origin+destination, gomoku draws a circle)
  }

  drawWinLine(winCells) {
    // Subclasses may override (e.g. gomoku draws a golden win line)
  }

  drawPreviewMove(cell) {
    // Subclasses may override (e.g. gomoku draws a hover preview cell)
  }

  // ============================================================
  // SHARED DRAWING METHODS – used by both chess and gomoku
  // ============================================================

  // Main draw entry point. Subclasses call super.draw() with an opts object
  // mapping their positional arguments to named options.
  draw(board, selected, lastMove, opts = {}) {
    const {
      winCells = null,
      checkingKingPos = null,
      isGameOver = false,
      overlayText = null,
      overlayAlpha = 0,
      isFlipped = false,
      previewMove = null
    } = opts;

    // Remember the latest state so a later ResizeObserver tick can redraw it.
    this.lastBoard = board;
    this.lastOpts = {
      selected,
      lastMove,
      winCells,
      checkingKingPos,
      isGameOver,
      overlayText,
      overlayAlpha,
      isFlipped,
      previewMove
    };

    const dpr = window.devicePixelRatio || 1;
    let width = this.canvas.width / dpr;
    let height = this.canvas.height / dpr;

    // Always paint to a valid backing size. A zero-size canvas (e.g. before the
    // first layout, after a view show/hide, or during an iPad resize/layout
    // shift) previously made draw() bail out here and left the board blank /
    // black. Establish a size via resize() so the board always repaints instead
    // of silently going blank. This guard prevents regressions where future
    // edits re-introduce an early "return" on a zero-size canvas.
    // CODE GUARD: draw() must never silently skip painting on a sized canvas;
    // if this trips, restore the resize()-then-paint path to prevent the
    // blank-board regression (board starts blank / edge-click flash).
    if (!width || !height) {
      this.resize();
      width = this.canvas.width / dpr;
      height = this.canvas.height / dpr;
    }
    if (!width || !height) return; // last resort: nothing to paint to

    this.ctx.clearRect(0, 0, width, height);
    this.drawGrid(isFlipped);

    if (lastMove) {
      this.drawLastMove(lastMove, isFlipped, board);
    }

    if (checkingKingPos) {
      this.highlightCell(checkingKingPos, 'rgba(244, 67, 54, 0.65)', isFlipped);
    }

    if (winCells) {
      this.drawWinLine(winCells);
    }

    if (selected) {
      this.drawSelectionRing(selected, isFlipped);
    }

    this.drawPieces(board, isFlipped);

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

  // Fill one intersection. `strokeColor` is optional and draws a thin (dark by
  // convention) outline around the same circle so it stays visible on tiles of
  // any colour.
  highlightCell(cell, color, isFlipped = false, strokeColor = null) {
    const { x, y } = this.getCoords(cell.row, cell.col, isFlipped);
    const radius = this.cellSize * 0.44;

    this.ctx.beginPath();
    this.ctx.arc(x, y, radius, 0, Math.PI * 2);
    this.ctx.fillStyle = color;
    this.ctx.fill();

    if (strokeColor) {
      this.ctx.beginPath();
      this.ctx.arc(x, y, radius, 0, Math.PI * 2);
      this.ctx.strokeStyle = strokeColor;
      this.ctx.lineWidth = Math.max(1, this.cellSize * 0.03);
      this.ctx.stroke();
    }
  }

  drawSelectionRing(cell, isFlipped = false) {
    const { x, y } = this.getCoords(cell.row, cell.col, isFlipped);
    this.ctx.beginPath();
    this.ctx.arc(x, y, this.cellSize * 0.46, 0, Math.PI * 2);
    this.ctx.strokeStyle = '#4caf50';
    this.ctx.lineWidth = 4;
    this.ctx.stroke();
  }

  // Draw a subtle glow ring around the piece at the given cell (for last move destination)
  drawPieceGlow(cell, isFlipped = false) {
    const { x, y } = this.getCoords(cell.row, cell.col, isFlipped);
    const radius = this.cellSize * 0.4;
    // Outer glow ring
    this.ctx.beginPath();
    this.ctx.arc(x, y, radius * 1.15, 0, Math.PI * 2);
    this.ctx.strokeStyle = 'rgba(255, 215, 0, 0.6)';
    this.ctx.lineWidth = 3;
    this.ctx.stroke();
    // Inner glow ring
    this.ctx.beginPath();
    this.ctx.arc(x, y, radius * 1.05, 0, Math.PI * 2);
    this.ctx.strokeStyle = 'rgba(255, 235, 59, 0.4)';
    this.ctx.lineWidth = 2;
    this.ctx.stroke();
  }

  drawGameOverBanner() {
    // Subclasses may override (e.g. gomoku draws a game-over banner with title)
    // Base implementation is a no-op; chess never calls this path.
  }

  // 繪製疊加文字（遊戲結束標題 / 副標題）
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

      ctx.font = `bold ${this.cellSize * 0.9}px "Noto Sans SC", "Kaiti SC", "KaiTi", sans-serif`;
      ctx.fillStyle = `rgba(255, 215, 0, ${alpha})`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text.title, width / 2, titleY);

      if (hasSubtitle) {
        ctx.font = `bold ${this.cellSize * 0.5}px "Noto Sans SC", "Kaiti SC", "KaiTi", sans-serif`;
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
// #endregion
