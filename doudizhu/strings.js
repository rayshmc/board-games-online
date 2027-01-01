// #region Dou Dizhu UI Strings (Traditional Chinese)
export const STRINGS = {
  // Game title
  gameTitle: '鬥地主',
  
  // Mode menu
  modeMenuTitle: '選擇鬥地主對戰模式',
  localPvP: '本機雙人對戰',
  localPvPDesc: '同機三人輪流叫牌出牌，地主對抗農民',
  localPvE: '人機對戰',
  localPvEDesc: '挑戰AI對手，難度可調',
  onlinePvP: '線上聯機對戰',
  onlinePvPDesc: '建立或加入線上房間，三人即時對戰',
  
  // Player roles
  landlord: '地主',
  farmer: '農民',
  farmer1: '農民1',
  farmer2: '農民2',
  you: '你',
  
  // Bidding
  bidTitle: '叫牌階段',
  bidPrompt: '請叫牌',
  bid1: '1分',
  bid2: '2分',
  bid3: '3分',
  pass: '不叫',
  currentBid: '當前定約：{bid}分',
  noBid: '無人叫牌',
  biddingEnd: '叫牌結束，{player}成為地主，定約{bid}分',
  misdeal: '三人都不叫，荒牌重發',
  
  // Bottom cards
  bottomCards: '底牌',
  bottomCardsRevealed: '底牌：{cards}',
  
  // Playing phase
  playTitle: '出牌階段',
  yourTurn: '輪到你出牌',
  opponentTurn: '等待{player}出牌',
  landlordTurn: '地主出牌',
  farmerTurn: '農民出牌',
  playPrompt: '請選擇要出的牌',
  passPrompt: '不出',
  mustBeat: '必須大過上家：{type}',
  lastPlaySummary: '{player} 打出了',
  lastPassSummary: '{player} 選擇不出',
  
  // Card type names (for display)
  cardTypeNames: {
    single: '單張',
    pair: '一對',
    three: '三張',
    three_with_one: '三帶一',
    three_with_pair: '三帶一對',
    straight: '順子',
    double_straight: '連對',
    triple_straight: '三順',
    triple_straight_with_ones: '三帶單順',
    triple_straight_with_pairs: '三帶對順',
    bomb: '炸彈',
    rocket: '火箭',
    four_with_two_singles: '四帶二單',
    four_with_two_pairs: '四帶二對',
    pass: '不出'
  },
  cardTypeDescriptions: {
    single: '1 張牌',
    pair: '2 張同點數牌',
    three: '3 張同點數牌',
    three_with_one: '3 張同點數牌＋1 張單牌',
    three_with_pair: '3 張同點數牌＋1 對',
    straight: '至少 5 張連續點數的單牌',
    double_straight: '至少 3 組連續點數的對子',
    triple_straight: '至少 2 組連續點數的三張',
    triple_straight_with_ones: '連續點數的三張，每組各帶 1 張單牌',
    triple_straight_with_pairs: '連續點數的三張，每組各帶 1 對',
    bomb: '4 張同點數牌',
    rocket: '大王＋小王',
    four_with_two_singles: '4 張同點數牌＋2 張單牌',
    four_with_two_pairs: '4 張同點數牌＋2 對'
  },
  
  // Game end
  gameOver: '遊戲結束',
  landlordWins: '地主獲勝！',
  farmersWin: '農民獲勝！',
  score: '分數：{score}',
  baseScore: '底分：{bid}分',
  multipliers: '倍數：炸彈×{bombs} 火箭×{rockets} = ×{total}',
  
  // Move record
  moveRecord: '出牌記錄',
  copyMoves: '複製記錄',
  movesCopied: '記錄已複製到剪貼簿',
  noMoves: '暫無出牌記錄',
  
  // Controls
  restart: '重開',
  undo: '悔棋',
  surrender: '認輸',
  flipHand: '整理手牌',
  sortByRank: '按大小排序',
  sortByType: '按牌型排序',
  
  // AI difficulty
  aiDifficultyTitle: '選擇 AI 難度',
  aiDifficultyPrompt: '你將作為地主或農民進行遊戲',
  easy: '簡單',
  easyDesc: '隨機出牌，適合初學者',
  medium: '普通',
  mediumDesc: '會計算基本牌型，攻守兼備',
  hard: '困難',
  hardDesc: '會記牌、配合隊友，思考較久',
  cancel: '取消',
  
  // Toasts
  invalidMove: '不合法的出牌，請重新選擇',
  mustFollowType: '必須出相同牌型且更大的牌',
  bidTooLow: '叫牌必須大於當前定約',
  notYourTurn: '還沒輪到你',
  gameNotStarted: '遊戲尚未開始',
  
  // Online
  onlineLobby: '鬥地主線上大廳',
  createRoom: '建立對局桌',
  joinRoom: '加入對局桌',
  roomTitle: '鬥地主對局桌 {roomId}',
  waitingForPlayers: '等待玩家加入...',
  gameStarting: '遊戲即將開始...',
  seatLandlord: '地主位',
  seatFarmer1: '農民1位',
  seatFarmer2: '農民2位',
  spectator: '旁觀者',
  
  // Chat
  chatPlaceholder: '輸入訊息...',
  chatSend: '發送',
};

/**
 * Format a string with placeholders
 * @param {string} key - String key from STRINGS
 * @param {Object} params - Parameters to replace
 * @returns {string}
 */
export function formatDouDizhuString(key, params = {}) {
  let str = STRINGS[key] || key;
  for (const [k, v] of Object.entries(params)) {
    str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), v);
  }
  return str;
}
// #endregion
