// #region Dou Dizhu Online Game Controller
import { createOnlineGameBase } from '../online-shared/online-game-base.js';
import { DouDizhuGame } from './game-controller.js';
import { ONLINE_CONFIG } from './online-config.js';

// Create the parameterized base class with Dou Dizhu config
const OnlineDouDizhuBase = createOnlineGameBase(ONLINE_CONFIG);

const seats = Object.values(ONLINE_CONFIG.seatLabels);

class OnlineDouDizhu extends OnlineDouDizhuBase {
  initRealtimeSync() {
    const game = /** @type {any} */ (this);
    game.humanIndex = seats.indexOf(this.role);
    super.initRealtimeSync();
  }

  initOnlineActions() {
    // The shared restart/undo request dialog only handles two-player boards.
    const banner = document.getElementById('doudizhu-spectator-banner');
    banner?.classList.toggle('hidden', this.role !== 'spectator');
  }

  applySharedResult(result) {
    if (result?.reason !== 'win') return super.applySharedResult(result);
    // restoreState already displays the winning team. Avoid the chess result overlay.
    this._resultRecorded = true;
    this.finishOnlineGame();
  }

  makeBid(bid) { return this.makeMove(bid, null); }
  handlePassClick() { return this.makeMove('pass', { action: 'pass' }); }
  handlePlayClick() {
    const game = /** @type {any} */ (this);
    const selected = [...game.selectedIndices].sort((a, b) => a - b);
    if (!selected.length) return;
    if (!this.makeMove(selected, { action: 'play' }) && game.currentPlayer === game.humanIndex) {
      game.showInvalidPlayModal('不合法的牌型或牌面不夠大');
    }
  }
}

export function initOnlineDouDizhuGame(roomData, userId, role) {
  const seat = seats.find(key => userId && roomData[key]?.id === userId);
  return new OnlineDouDizhu(DouDizhuGame, roomData, userId, seat ?? 'spectator');
}
// #endregion
