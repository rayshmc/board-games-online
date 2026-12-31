// #region CELL 1: 五子棋規則與初始化
import { getRuleFlag } from '../shared/rule-flags.js';
// 可配置大小的盤面，黑先白後，五子連珠獲勝
// 支援 Renju 規則：黑方禁止長連、雙活三、雙活四
// 支援 Swap2 開局規則：第一步由黑方放置 2 黑 1 白，白方選擇繼續或交換

export const BOARD_SIZE = 15;
export const BLACK = 'b';
export const WHITE = 'w';
export const EMPTY = null;

// Swap2 開局階段枚舉
export const SWAP2_PHASE = {
  NONE: 'none',           // 未啟用 swap2
  PLACE_3: 'place3',      // 黑方放置 2 黑 1 白
  CHOOSE_SIDE: 'choose',  // 白方選擇繼續/交換/再放2子
  PLACE_2: 'place2',      // 白方放置 1 黑 1 白（若選擇第三項）
  CHOOSE_COLOR: 'color',  // 黑方選擇顏色（若白方選擇第三項）
  NORMAL: 'normal'        // 正常對弈階段
};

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

// 檢查落子是否為禁手（Renju 規則：黑方禁止長連、雙活三、雙活四）
export function isForbiddenMove(board, r, c, color, size = BOARD_SIZE) {
  if (color !== 'b') return false; // 只有黑方有禁手
  
  // 檢查長連（超過5子連線）
  const directions = [
    [0, 1],   // 橫向
    [1, 0],   // 縱向
    [1, 1],   // 右下對角線
    [1, -1],  // 左下對角線
  ];
  
  for (const [dr, dc] of directions) {
    const count = countConsecutive(board, r, c, dr, dc, color, size);
    if (count > 5) return true; // 長連：超過5子連線
  }
  
  // 檢查雙活三和雙活四
  let openThreeCount = 0;
  let openFourCount = 0;
  
  for (const [dr, dc] of directions) {
    const count = countConsecutive(board, r, c, dr, dc, color, size);
    
    // 檢查是否為活四：兩端都是空位且有4子連線
    if (count === 4) {
      // 檢查兩端是否為空
      const beforeR = r - dr;
      const beforeC = c - dc;
      const afterR = r + 4 * dr;
      const afterC = c + 4 * dc;
      
      const beforeEmpty = isInside(beforeR, beforeC, size) && board[beforeR][beforeC] === null;
      const afterEmpty = isInside(afterR, afterC, size) && board[afterR][afterC] === null;
      
      if (beforeEmpty && afterEmpty) {
        openFourCount++;
      }
    }
    
    // 檢查是否為活三：兩端都是空位且有3子連線
    if (count === 3) {
      // 檢查兩端是否為空
      const beforeR = r - dr;
      const beforeC = c - dc;
      const afterR = r + 3 * dr;
      const afterC = c + 3 * dc;
      
      const beforeEmpty = isInside(beforeR, beforeC, size) && board[beforeR][beforeC] === null;
      const afterEmpty = isInside(afterR, afterC, size) && board[afterR][afterC] === null;
      
      if (beforeEmpty && afterEmpty) {
        openThreeCount++;
      }
    }
  }
  
  // 雙活三：同時有兩個或以上的活三
  if (openThreeCount >= 2) return true;
  
  // 雙活四：同時有兩個或以上的活四
  if (openFourCount >= 2) return true;
  
  return false;
}

// 檢查在 (r,c) 落子後是否獲勝（五子連珠）
export function checkWin(board, r, c, color, size = 15) {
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
export function isBoardFull(board, size = 15) {
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (board[r][c] === null) return false;
    }
  }
  return true;
}

// 基本落子（不含 Swap2 邏輯）
export function makeMove(board, r, c, color, size = 15, forbiddenMoves = getRuleFlag('gomoku', 'forbiddenMoves')) {
  if (!isInside(r, c, size)) return { success: false };
  if (board[r][c] !== null) return { success: false };

  // 檢查禁手（僅黑方；可由規則變體關閉，例如自由五子棋）
  if (color === 'b' && forbiddenMoves && isForbiddenMove(board, r, c, color)) {
    return { success: false, forbidden: true };
  }

  board[r][c] = color;
  const win = checkWin(board, r, c, color, size);
  const draw = !win && isBoardFull(board, size);
  return { success: true, win, draw };
}

// 撤銷一步（將格子恢復空白）
export function undoMove(board, r, c, size = 15) {
  if (isInside(r, c, size)) {
    board[r][c] = null;
  }
}

// Swap2 開局輔助函數
export function initSwap2State(board) {
  return {
    phase: SWAP2_PHASE.PLACE_3,
    blackPlaced: 0,   // 黑方已放置的黑子數
    whitePlaced: 0,   // 黑方階段已放置的白子數
    stones: [],       // 已放置的棋子位置 [{r, c, color}]
    pendingChoice: null // 白方選擇的結果
  };
}

export function isSwap2Enabled(state) {
  return state && state.phase !== SWAP2_PHASE.NONE && state.phase !== SWAP2_PHASE.NORMAL;
}

export function makeMoveWithSwap2(board, r, c, color, swap2State, size = BOARD_SIZE) {
  // 如果未啟用 swap2，直接使用普通規則
  if (!isSwap2Enabled(swap2State)) {
    return makeMove(board, r, c, color, size);
  }

  const phase = swap2State.phase;

  // 階段 1：黑方放置 2 黑 1 白
  if (phase === SWAP2_PHASE.PLACE_3) {
    const isBlackTurn = swap2State.blackPlaced < 2;
    const expectedColor = isBlackTurn ? BLACK : WHITE;
    
    if (color !== expectedColor) {
      return { success: false, error: `Expected ${expectedColor} stone` };
    }

    const result = makeMove(board, r, c, color, size);
    if (!result.success) return result;

    swap2State.stones.push({ r, c, color });
    if (isBlackTurn) swap2State.blackPlaced++;
    else swap2State.whitePlaced++;

    // 檢查是否完成 2 黑 1 白
    if (swap2State.blackPlaced === 2 && swap2State.whitePlaced === 1) {
      swap2State.phase = SWAP2_PHASE.CHOOSE_SIDE;
    }

    return {
      success: true,
      swap2Phase: swap2State.phase,
      currentTurn: getSwap2CurrentTurn(swap2State)
    };
  }

  // 階段 2：白方選擇
  if (phase === SWAP2_PHASE.CHOOSE_SIDE) {
    return { success: false, error: 'Must call handleSwap2Choice for this phase' };
  }

  // 階段 3：白方放置 1 黑 1 白
  if (phase === SWAP2_PHASE.PLACE_2) {
    const expectedColor = swap2State.whitePlaced === 0 ? BLACK : WHITE;
    
    if (color !== expectedColor) {
      return { success: false, error: `Expected ${expectedColor} stone` };
    }

    const result = makeMove(board, r, c, color, size);
    if (!result.success) return result;

    swap2State.stones.push({ r, c, color });
    swap2State.whitePlaced++;

    if (swap2State.whitePlaced === 2) {
      swap2State.phase = SWAP2_PHASE.CHOOSE_COLOR;
    }

    return {
      success: true,
      swap2Phase: swap2State.phase,
      currentTurn: getSwap2CurrentTurn(swap2State)
    };
  }

  // 階段 4：黑方選擇顏色
  if (phase === SWAP2_PHASE.CHOOSE_COLOR) {
    return { success: false, error: 'Must call handleSwap2ColorChoice for this phase' };
  }

  // 正常階段
  return makeMove(board, r, c, color, size);
}

export function handleSwap2Choice(board, choice, swap2State, size = BOARD_SIZE) {
  if (swap2State.phase !== SWAP2_PHASE.CHOOSE_SIDE) {
    return { success: false, error: 'Invalid phase for choice' };
  }

  // choice: 'continue' (白方繼續執白), 'swap' (交換顏色), 'place2' (放置1黑1白)
  if (choice === 'continue') {
    swap2State.phase = SWAP2_PHASE.NORMAL;
    return { success: true, currentTurn: WHITE, swap2Phase: SWAP2_PHASE.NORMAL };
  }
  
  if (choice === 'swap') {
    // 白方選擇交換顏色：棋盤上的棋子不變，改由原黑方執白下一步。
    swap2State.phase = SWAP2_PHASE.NORMAL;
    return { success: true, currentTurn: WHITE, swap2Phase: SWAP2_PHASE.NORMAL };
  }
  
  if (choice === 'place2') {
    swap2State.phase = SWAP2_PHASE.PLACE_2;
    swap2State.whitePlaced = 0;
    return {
      success: true,
      swap2Phase: SWAP2_PHASE.PLACE_2,
      expectedColor: BLACK,
      currentTurn: getSwap2CurrentTurn(swap2State)
    };
  }

  return { success: false, error: 'Invalid choice' };
}

export function handleSwap2ColorChoice(board, color, swap2State, size = BOARD_SIZE) {
  if (swap2State.phase !== SWAP2_PHASE.CHOOSE_COLOR) {
    return { success: false, error: 'Invalid phase for color choice' };
  }

  if (color !== BLACK && color !== WHITE) {
    return { success: false, error: 'Invalid color' };
  }

  // 顏色選擇只決定雙方執子，棋盤上已有 3 黑 2 白，接下來固定由白方落子。
  swap2State.phase = SWAP2_PHASE.NORMAL;
  return { success: true, currentTurn: WHITE, swap2Phase: SWAP2_PHASE.NORMAL };
}

export function getSwap2CurrentTurn(swap2State) {
  const phase = swap2State.phase;
  
  if (phase === SWAP2_PHASE.PLACE_3) {
    return swap2State.blackPlaced < 2 ? BLACK : WHITE;
  }
  if (phase === SWAP2_PHASE.PLACE_2) {
    return swap2State.whitePlaced === 0 ? BLACK : WHITE;
  }
  // CHOOSE_SIDE, CHOOSE_COLOR 階段不由特定玩家落子
  return null;
}

export function undoSwap2Move(board, swap2State, size = BOARD_SIZE) {
  if (!isSwap2Enabled(swap2State)) return { success: false };

  const lastStone = swap2State.stones.pop();
  if (!lastStone) return { success: false };

  board[lastStone.r][lastStone.c] = EMPTY;

  const remaining = swap2State.stones;

  // 若正在選擇階段，或 PLACE_2 尚未放置額外棋子，退回 2 黑 1 白階段。
  if (
    swap2State.phase === SWAP2_PHASE.CHOOSE_SIDE ||
    (swap2State.phase === SWAP2_PHASE.PLACE_2 && remaining.length < 3)
  ) {
    swap2State.phase = SWAP2_PHASE.PLACE_3;
    swap2State.blackPlaced = remaining.filter(s => s.color === BLACK).length;
    swap2State.whitePlaced = remaining.filter(s => s.color === WHITE).length;
    return {
      success: true,
      swap2Phase: swap2State.phase,
      currentTurn: getSwap2CurrentTurn(swap2State)
    };
  }

  // CHOOSE_COLOR 或 PLACE_2：只計算前 3 子之後的額外落子。
  if (
    swap2State.phase === SWAP2_PHASE.CHOOSE_COLOR ||
    swap2State.phase === SWAP2_PHASE.PLACE_2
  ) {
    swap2State.phase = SWAP2_PHASE.PLACE_2;
    swap2State.whitePlaced = Math.max(0, remaining.length - 3);
    return {
      success: true,
      swap2Phase: swap2State.phase,
      currentTurn: getSwap2CurrentTurn(swap2State)
    };
  }

  // PLACE_3 階段：重新計算黑/白子數。
  swap2State.blackPlaced = remaining.filter(s => s.color === BLACK).length;
  swap2State.whitePlaced = remaining.filter(s => s.color === WHITE).length;
  return {
    success: true,
    swap2Phase: swap2State.phase,
    currentTurn: getSwap2CurrentTurn(swap2State)
  };
}

// 將座標轉換為顯示用的棋譜記號（例如：H8）
// 動態生成列標籤以支援任意棋盤大小
function getColLabel(c) {
  const base = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (c < base.length) return base[c];
  // For boards larger than 26, use AA, AB, etc.
  return getColLabel(Math.floor(c / base.length) - 1) + base[c % base.length];
}

export function moveToNotation(r, c, size = 15) {
  return getColLabel(c) + (size - r);
}

// Removed setBoardSize - BOARD_SIZE is now a constant
// If configurable size is needed, pass size parameter to functions above
// #endregion
