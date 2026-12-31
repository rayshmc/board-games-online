// #region Chinese Chess Online Configuration
// This config is passed to online-shared modules to parameterize them for Chinese Chess.
import { getInitialBoard, RED, BLACK } from './rules.js';
import { isValidMoveStrict, isInCheck, getAllLegalMoves } from './rules.js';
import { hashBoard, isThreefoldRepetitionHistory, ensureCurrentPosition } from './repetition.js';
import { getRuleFlag } from '../shared/rule-flags.js';

export const ONLINE_CONFIG = {
  gamePrefix: 'chess',
  sessionKey: 'chess_session',
  paths: {
    onlineUsers: 'online_users',
    takenNames: 'taken_names',
    rooms: 'rooms'
  },
  roomDisplayPrefix: '對局桌',
  seatLabels: {
    PLAYER_1: 'redPlayer',
    PLAYER_2: 'blackPlayer'
  },
  statusLabels: {
    waiting: '尋覓對手中',
    playing: '對戰中'
  },
  spectatorLabels: {
    empty: '目前沒有旁觀者'
  },
  // Role names for chat badges
  roleNames: (role) => {
    if (role === 'red') return '紅方玩家';
    if (role === 'black') return '黑方玩家';
    if (role === 'unseated') return '尚未入座的玩家';
    return '旁觀者';
  },
  roleShort: (role) => {
    if (role === 'red') return '紅';
    if (role === 'black') return '黑';
    if (role === 'unseated') return '未';
    return '觀';
  },
  roleClass: (role) => {
    if (role === 'red') return 'red';
    if (role === 'black') return 'black';
    if (role === 'unseated') return 'unseated';
    return 'spectator';
  },
  // Game-specific functions
  initialBoardFn: getInitialBoard,
  initialTurn: RED,
  validateMoveFn: (board, fromR, fromC, toR, toC, turn) =>
    isValidMoveStrict(board, fromR, fromC, toR, toC, turn),
  checkGameStateFn: (controller) => {
    // Detect new game (restart) and clear position history to avoid
    // incorrect threefold repetition detection from previous game's positions.
    // A new game has moveCount === 0 and no state history snapshots.
    if (controller.moveCount === 0 && controller._stateHistory.length === 0) {
      controller.positionHistory = [];
    }

    const checking = isInCheck(controller.board, controller.turn);
    const legalMoves = getAllLegalMoves(controller.board, controller.turn);

    controller.positionHistory = ensureCurrentPosition(
      controller.positionHistory,
      controller.board,
      controller.turn
    );
    const currentHash = hashBoard(controller.board, controller.turn);
    if (getRuleFlag('chess', 'threefoldRepetition') &&
        isThreefoldRepetitionHistory(controller.positionHistory, currentHash) &&
        !(typeof controller._shouldSkipThreefoldDraw === 'function' &&
          controller._shouldSkipThreefoldDraw(currentHash))) {
      controller.isGameOver = true;
      controller.onTerminal({ winnerColor: null, winner: '和局', reason: 'repetition', checking: false });
      return;
    }

    if (legalMoves.length === 0) {
      controller.isGameOver = true;
      const winnerColor = controller.turn === RED ? BLACK : RED;
      const winner = winnerColor === RED ? '紅方' : '黑方';
      controller.onTerminal({ winnerColor, winner, reason: checking ? 'checkmate' : 'stalemate', checking });
    } else if (checking) {
      const attacker = controller.turn === RED ? '黑方' : '紅方';
      const defender = controller.turn === RED ? '紅方' : '黑方';
      controller.updateStatus(`${attacker}叫將，${defender}須應將！`, 'check');
      controller.triggerOverlay('將軍！', null, { startDelay: 1200, fadeDuration: 1000 });
      // sounds.playCheck() - handled by base
    } else {
      controller.updateStatus();
    }
  },
  // Hook names for window functions
  launchOnlineGameFn: '__launchOnlineChess',
  onOnlineGameEndedHook: '__onOnlineGameEnded',
  teardownOnlineGameHook: '__teardownOnlineChess',
  showRoomRouteHook: '__showRoomRoute',
  returnToOnlineLobbyHook: '__returnToOnlineLobby',
  showOnlineLobbyHook: '__showOnlineLobby',
  showModeMenuHook: '__showChessModeMenu',
  bodyClassOnline: 'online-chess',
  // Color code per seat for turn validation (keyed by seat label VALUE, e.g. 'redPlayer'/'blackPlayer')
  colorCodes: {
    redPlayer: 'r',
    blackPlayer: 'b'
  },
  // Adapter to convert online base's makeMove(from, to) (objects) to Chess's makeMove(from, to) (objects)
  makeMoveAdapter: (from, to) => [from, to],
  // DOM IDs for online side panel (spectator list + chat)
  domIds: {
    sideColumn: 'online-side-column',
    spectatorList: 'live-spectator-list',
    spectatorCount: 'live-spectator-count',
    chatMount: 'live-chat-mount',
  },
  // Function to enter a room (used by room list)
  enterRoomFn: (roomId) => {
    // This will be set at runtime by the rooms module
    if (typeof window.joinRoom === 'function') {
      window.joinRoom(roomId);
    }
  }
};
// #endregion