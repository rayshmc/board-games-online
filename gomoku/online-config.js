// #region Gomoku Online Configuration
// This config is passed to online-shared modules to parameterize them for Gomoku.
import { getInitialBoard, BLACK, WHITE, BOARD_SIZE, isBoardFull, checkWin, isForbiddenMove } from './configurable-rules.js';
import { getRuleFlag } from '../shared/rule-flags.js';

export const ONLINE_CONFIG = {
  gamePrefix: 'gomoku',
  sessionKey: 'gomoku_session',
  paths: {
    onlineUsers: 'online_users',
    takenNames: 'taken_names',
    rooms: 'rooms'
  },
  roomDisplayPrefix: '五子棋桌',
  seatLabels: {
    PLAYER_1: 'blackPlayer',
    PLAYER_2: 'whitePlayer'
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
    if (role === 'black') return '黑方玩家';
    if (role === 'white') return '白方玩家';
    if (role === 'unseated') return '尚未入座的玩家';
    return '旁觀者';
  },
  roleShort: (role) => {
    if (role === 'black') return '黑';
    if (role === 'white') return '白';
    if (role === 'unseated') return '未';
    return '觀';
  },
  roleClass: (role) => {
    if (role === 'black') return 'black';
    if (role === 'white') return 'white';
    if (role === 'unseated') return 'unseated';
    return 'spectator';
  },
  // Game-specific functions
  initialBoardFn: getInitialBoard,
  initialTurn: BLACK,
  validateMoveFn: (board, fromR, fromC, toR, toC, turn) => {
    // Basic validation: target cell must exist and be empty
    if (!board[toR] || board[toR][toC] !== null) return false;
    // Renju forbidden-move enforcement for Black (when rule flag enabled)
    if (turn === BLACK && getRuleFlag('gomoku', 'forbiddenMoves')) {
      return !isForbiddenMove(board, toR, toC, BLACK, BOARD_SIZE);
    }
    return true;
  },
  checkGameStateFn: (controller) => {
    if (controller.isGameOver) return;
    
    const lastMove = controller.lastMove;
    if (!lastMove) return;

    const color = controller.board[lastMove.row][lastMove.col];
    if (!color) return;

    if (controller.winCells || controller.getWinCells(lastMove.row, lastMove.col, color)) {
      controller.winCells = controller.winCells || controller.getWinCells(lastMove.row, lastMove.col, color);
      controller.isGameOver = true;
      const winner = color === BLACK ? '黑方' : '白方';
      controller.onTerminal({ winnerColor: color, winner, reason: 'win' });
      return;
    }

    if (isBoardFull(controller.board, BOARD_SIZE)) {
      controller.isGameOver = true;
      controller.onTerminal({ winnerColor: null, winner: '平手', reason: 'draw' });
      return;
    }

    controller.updateStatus();
  },
  getWinCellsFn: (controller, r, c, color) => controller.getWinCells(r, c, color),
  // Hook names for window functions
  launchOnlineGameFn: '__launchOnlineGomoku',
  onOnlineGameEndedHook: '__onOnlineGomokuGameEnded',
  teardownOnlineGameHook: '__teardownOnlineGomoku',
  showRoomRouteHook: '__showRoomRoute',
  returnToOnlineLobbyHook: '__returnToOnlineLobby',
  showOnlineLobbyHook: '__showOnlineLobby',
  showModeMenuHook: '__showGomokuModeMenu',
  bodyClassOnline: 'online-gomoku',
  // Color code per seat for turn validation (keyed by seat label VALUE, e.g. 'blackPlayer'/'whitePlayer')
  colorCodes: {
    blackPlayer: 'b',
    whitePlayer: 'w'
  },
  // Adapter to convert online base's makeMove(from, to) (objects) to Gomoku's makeMove(row, col) (numbers)
  makeMoveAdapter: (from, to) => [to.row, to.col],
  // DOM IDs for online side panel (spectator list + chat)
  domIds: {
    sideColumn: 'online-side-column-gomoku',
    spectatorList: 'live-spectator-list-gomoku',
    spectatorCount: 'live-spectator-count-gomoku',
    chatMount: 'live-chat-mount-gomoku',
  },
  // Function to enter a room (used by room list)
  enterRoomFn: (roomId) => {
    if (typeof window.joinRoom === 'function') {
      window.joinRoom(roomId);
    }
  }
};
// #endregion