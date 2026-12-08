// #region CELL 1: 五子棋規則與初始化
// 可配置大小的盤面，黑先白後，五子連珠獲勝

export const BOARD_SIZE = 15;
export const BLACK = 'b';
export const WHITE = 'w';
export const EMPTY = null;

// 建立空盤面
export function getInitialBoard(size = BOARD_SIZE) {
  const board = [];
  for (let r = 0; r < size; r++) {
    board.push(new Array(size).fill(EMPTY));
  }
  return board;
}

// 檢查座標是否在盤面內
export function isInside(r, c, size = BOARD_SIZE) {
  return r >= 0 && r < size && c >= 0 && c < size;
}

// 檢查從 (r,c) 開始沿著 (dr, dc) 方向是否有連續 count 顆同色棋子
export function countConsecutive(board, r, c, dr, dc, color, size = BOARD_SIZE) {
  let count = 1; // Start with 1 for the current position
  let cr = r + dr, cc = c + dc;
  
  // Count in positive direction (excluding starting cell)
  while (isInside(cr, cc, size) && board[cr][cc] === color) {
    count++;
    cr += dr;
    cc += dc;
  }
  
  // Count in negative direction (excluding starting cell)
  cr = r - dr; 
  cc = c - dc;
  while (isInside(cr, cc, size) && board[cr][cc] === color) {
    count++;
    cr -= dr;
    cc -= dc;
  }
  
  return count;
}

// 檢查在 (r,c) 落子後是否獲勝（五子連珠）
export function checkWin(board, r, c, color, size = BOARD_SIZE) {
  const directions = [
    [0, 1],   // 橫向
    [1, 0],   // 縱向
    [1, 1],   // 右下對角線
    [1, -1],  // 左下對角線
  ];
  
  for (const [dr, dc] of directions) {
    if (countConsecutive(board, r, c, dr, dc, color, size) >= 5) {
      return true;
    }
  }
  return false;
}

// 檢查盤面是否滿了（平手）
export function isBoardFull(board, size = BOARD_SIZE) {
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (board[r][c] === EMPTY) return false;
    }
  }
  return true;
}

// 執行一步合法落子，返回 { success, win, draw }
// 如果位置已被佔用或超出範圍，success 為 false
export function makeMove(board, r, c, color, size = BOARD_SIZE) {
  if (!isInside(r, c, size)) return { success: false };
  if (board[r][c] !== EMPTY) return { success: false };

  board[r][c] = color;
  const win = checkWin(board, r, c, color, size);
  const draw = !win && isBoardFull(board, size);
  return { success: true, win, draw };
}

// 撤銷一步（將格子恢復空白）
export function undoMove(board, r, c, size = BOARD_SIZE) {
  if (isInside(r, c, size)) {
    board[r][c] = EMPTY;
  }
}

// 將座標轉換為顯示用的棋譜記號（例如：H8）
// 動態生成列標籤以支援任意棋盤大小
function getColLabel(c) {
  const base = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (c < base.length) return base[c];
  // For boards larger than 26, use AA, AB, etc.
  return getColLabel(Math.floor(c / base.length) - 1) + base[c % base.length];
}

export function moveToNotation(r, c, size = BOARD_SIZE) {
  return `${getColLabel(c)}${size - r}`;
}

// Removed setBoardSize - BOARD_SIZE is now a constant
// If configurable size is needed, pass size parameter to functions above
// #endregion