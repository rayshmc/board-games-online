// #region CELL 1: Traditional Chinese UI strings for the Gomoku mode.
// All user-visible text for the Gomoku mode lives here so the rest of the
// code never hardcodes (or mistypes) Chinese copy.

export const STRINGS = {
  turn: {
    black: '黑方先行',
    white: '白方走棋',
  },
  gameOver: {
    winTitle: '五子連珠！',
    winSubtitle: '{side}獲勝',
    drawTitle: '平手',
    drawSubtitle: '棋盤滿了',
    doneText: '遊戲結束',
  },
  toasts: {
    win: '{side}五子連珠，獲勝！',
    draw: '棋盤滿了，平手！',
    emptyRecord: '目前沒有棋譜可複製。',
    copied: '棋譜已複製到剪貼簿。',
    copyFailed: '複製失敗，請手動選取棋譜文字。',
  },
};

export function formatGomokuString(template, values) {
  if (!template) return '';
  return template.replace(/\{([a-zA-Z]+)\}/g, (match, key) => {
    return values && values[key] !== undefined ? values[key] : match;
  });
}
// #endregion
