// #region Dou Dizhu Online Configuration (Phase 2)
import { 
  RANK_VALUE, 
  getValidBids,
  validatePlay,
  checkBiddingEnd,
  PASS,
  dealCards
} from './rules.js';
import { normalizeDouDizhuState } from '../online-shared/firebase-normalizers.js';

/**
 * Create initial game state for a new room or rematch.
 *
 * In Dou Dizhu every game (including a rematch after resetRoomAfterGame)
 * starts with a fresh shuffled deal, so this deals new cards each time it is
 * called. That is intentional: online reset = new deal, not a continuation of
 * the previous game's hands.
 */
function createInitialGameState() {
  const { players, bottom } = dealCards();
  return {
    phase: 'bidding',
    hands: players,
    bottomCards: bottom,
    landlordIndex: -1,
    currentBid: 0,
    bidHistory: [],
    currentPlayer: 0, // Player 0 starts bidding
    playHistory: [],
    lastPlay: null,
    isGameOver: false,
    winner: null,
    score: 0,
    bombs: 0,
    rockets: 0
  };
}

function resolveAction(game, from, to) {
  if (game.isGameOver || game._pendingTransaction || game.role === 'spectator' ||
      game.humanIndex !== game.currentPlayer) return null;
  if (game.phase === 'bidding') {
    return !to && getValidBids(game.bidHistory).includes(from) ? { action: 'bid' } : null;
  }
  if (game.phase !== 'playing') return null;
  if (from === PASS) return game.lastPlay ? { action: 'pass' } : null;
  const hand = game.hands[game.currentPlayer];
  if (!Array.isArray(from) || !from.length || new Set(from).size !== from.length ||
      !from.every(i => Number.isInteger(i) && hand[i])) return null;
  const cards = from.map(i => hand[i]);
  const validation = validatePlay(cards, game.lastPlay, hand);
  return validation.valid ? { action: 'play', cards, validation } : null;
}

export const ONLINE_CONFIG = {
  gamePrefix: 'doudizhu',
  sessionKey: 'doudizhu_session',
  paths: {
    onlineUsers: 'online_users',
    takenNames: 'taken_names',
    rooms: 'rooms'
  },
  roomDisplayPrefix: '鬥地主桌',
  seatLabels: {
    PLAYER_1: 'landlordPlayer',
    PLAYER_2: 'farmer1Player',
    PLAYER_3: 'farmer2Player'
  },
  seatNames: ['玩家一', '玩家二', '玩家三'],
  statusLabels: {
    waiting: '等待玩家加入',
    playing: '對戰中'
  },
  spectatorLabels: {
    empty: '目前沒有旁觀者'
  },
  roleNames: (role) => {
    if (role === 'landlord') return '地主';
    if (role === 'farmer1') return '農民1';
    if (role === 'farmer2') return '農民2';
    if (role === 'unseated') return '尚未入座的玩家';
    return '旁觀者';
  },
  roleShort: (role) => {
    if (role === 'landlord') return '主';
    if (role === 'farmer1') return '農1';
    if (role === 'farmer2') return '農2';
    if (role === 'unseated') return '未';
    return '觀';
  },
  roleClass: (role) => {
    if (role === 'landlord') return 'landlord';
    if (role === 'farmer1') return 'farmer';
    if (role === 'farmer2') return 'farmer';
    if (role === 'unseated') return 'unseated';
    return 'spectator';
  },
  // Game-specific functions for online sync
  initialBoardFn: createInitialGameState,
  initialTurn: 0, // player 0 starts bidding
  validateMoveFn: (controller, fromCards, toData) => {
    // Validation is handled in controller's makeMove
    return true;
  },
  checkGameStateFn: (controller) => {
    // Check if game ended after a move
    if (controller.isGameOver) return;
    
    // CODE GUARD: Bidding phase end must be detected here so remote clients
    // can transition from bidding to playing when synced state arrives.
    // See ISSUES.md: "Dou Dizhu: Online game doesn't sync bidding phase correctly".
    if (controller.phase === 'bidding') {
      const result = checkBiddingEnd(controller.bidHistory);
      if (result.ended) {
        if (result.winnerIndex === null) {
          // Misdeal - all passed
          controller.phase = 'ended';
          controller.isGameOver = true;
          controller.onTerminal({ winnerColor: null, winner: '廢牌', reason: 'misdeal' });
          return;
        }
        // Someone won the bid
        controller.landlordIndex = result.winnerIndex;
        controller.currentBid = result.bid;
        // Give bottom cards to landlord
        if (controller.hands && controller.bottomCards) {
          controller.hands[controller.landlordIndex].push(...controller.bottomCards);
          controller.hands[controller.landlordIndex].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank]);
        }
        // Landlord leads first
        controller.phase = 'playing';
        controller.currentPlayer = controller.landlordIndex;
        controller.updateRendererState();
        controller.updateStatus();
        controller.render();
        return;
      }
    }
    
    // Check if current player has no cards (win)
    if (controller.hands && controller.hands[controller.currentPlayer] && controller.hands[controller.currentPlayer].length === 0) {
      const landlordWon = controller.currentPlayer === controller.landlordIndex;
      controller.winner = landlordWon ? 'landlord' : 'farmers';
      controller.isGameOver = true;
      controller._pendingResult = { 
        winner: landlordWon ? 'landlord' : 'farmer', 
        reason: 'win' 
      };
      controller.onTerminal({ 
        winnerColor: landlordWon ? 'landlord' : 'farmer', 
        winner: landlordWon ? '地主' : '農民', 
        reason: 'win' 
      });
      return;
    }
    
    // Check if round ended (two consecutive passes)
    if (controller.isRoundEnd && controller.isRoundEnd(controller.playHistory)) {
      const winner = controller.getRoundWinner ? controller.getRoundWinner(controller.playHistory) : null;
      if (winner !== null) {
        controller.currentPlayer = winner;
        controller.lastPlay = null;
      }
    }
    
    controller.updateStatus();
  },
  getWinCellsFn: () => null, // Not used for card games
  // Hook names for window functions
  launchOnlineGameFn: '__launchOnlineDouDizhu',
  onOnlineGameEndedHook: '__onOnlineDouDizhuGameEnded',
  teardownOnlineGameHook: '__teardownOnlineDouDizhu',
  showRoomRouteHook: '__showRoomRoute',
  returnToOnlineLobbyHook: '__returnToOnlineLobby',
  showOnlineLobbyHook: '__showOnlineLobby',
  showModeMenuHook: '__showDouDizhuModeMenu',
  bodyClassOnline: 'online-doudizhu',
  // Color code per seat for turn validation (keyed by seat label VALUE)
  // Used by online-game-base.js handleClick to verify it's the player's turn
  colorCodes: {
    landlordPlayer: 'landlord',
    farmer1Player: 'farmer',
    farmer2Player: 'farmer'
  },
  // Selection is local; only toolbar actions enter the transaction protocol.
  handleClickFn(e) {
    const index = this.renderer.eventCardIndex(e);
    if (index >= 0) this.handleCardSelect(index);
  },
  // DOM IDs for online side panel (spectator list + chat)
  domIds: {
    sideColumn: 'online-side-column-doudizhu',
    spectatorList: 'live-spectator-list-doudizhu',
    spectatorCount: 'live-spectator-count-doudizhu',
    chatMount: 'live-chat-mount-doudizhu'
  },
  // Function to enter a room (used by room list)
  enterRoomFn: (roomId) => {
    if (typeof window.joinRoom === 'function') {
      window.joinRoom(roomId);
    }
  },

  // Sync protocol for Dou Dizhu: serializes/deserializes the full game state
  // (hands, bottomCards, phase, etc.) so online state restoration preserves
  // card ownership across a Firebase round-trip.
  // CODE GUARD: do not remove — Dou Dizhu online state restoration depends on
  // hands/bottomCards being proper arrays (ISSUES.md: Firebase Normalizers
  // Dou Dizhu card arrays bug).
  syncProtocol: {
    serialize: (controller) => {
      const state = controller.getSerializableState ? controller.getSerializableState() : {};
      return {
        board: null, // Dou Dizhu doesn't use a board grid
        turn: controller.currentPlayer,
        lastMove: controller.lastPlay ? { ...controller.lastPlay } : null,
        moveCount: controller.moveCount || 0,
        history: [],
        moves: [],
        ...state // hands, bottomCards, phase, landlordIndex, currentBid, etc.
      };
    },
    deserialize: (payload) => {
      // Room resets put the fresh deal in the shared board slot.
      if (payload.board?.hands) payload = { ...payload, ...payload.board, board: null };
      return normalizeDouDizhuState({
        board: null,
        turn: payload.currentPlayer,
        lastMove: payload.lastPlay || null,
        moveCount: payload.moveCount || 0,
        history: [],
        moves: [],
        ...payload // hands, bottomCards, phase, etc.
      });
    },
    validateMove: (game, from, to) => !!resolveAction(game, from, to),
    applyMove: (game, from, to) => {
      const move = resolveAction(game, from, to);
      if (!move) return { success: false };
      // OnlineGameBase owns the transaction, history and version increment.
      if (move.action === 'bid') game.processBid(game.currentPlayer, from);
      else if (move.action === 'pass') game.makePass(game.currentPlayer);
      else game.makePlay(game.currentPlayer, move.cards, move.validation);
      if (game.isGameOver) game._pendingResult = { winner: game.winner, reason: 'win' };
      return { success: true };
    },
    getStateVersion: (controller) => controller.moveCount || 0,
    restore: (controller, state, version) => {
      controller.moveCount = controller._syncVersion = version;
      controller.restoreState(normalizeDouDizhuState(state));
    }
  }
};
// #endregion
