// #region Dou Dizhu Local Game Controller (Hotseat + PvE)
import { 
  RANK_ORDER, RANK_VALUE,
  createDeck, dealCards, shuffle,
  getCardType, isValidMove, validatePlay,
  calculateScore, nextPlayer, isRoundEnd, getRoundWinner,
  checkBiddingEnd, getValidBids, BID_VALUES, PASS
} from './rules.js';
import { CardRenderer } from './board.js';
import { sounds } from './audio.js';
import { GameBase } from '../shared/game-base.js';
import { normalizeCardArray } from '../online-shared/firebase-normalizers.js';
import { formatDouDizhuString, STRINGS } from './strings.js';
import { getAIPlay, getAIBid, AI_DIFFICULTY } from './ai.js';
// Import the Dou Dizhu specific showToast for internal use
import { clearToast, showToast as showDoudizhuToast } from './toast.js';

export class DouDizhuGame extends GameBase {
  constructor() {
    super();
    
    this.canvas = document.getElementById(this.getCanvasId());
    this.renderer = this.createRenderer(this.canvas);
    this.turnIndicator = document.getElementById(this.getTurnIndicatorId());
    // Hint element above the board
    this.hintPlayEl = document.getElementById('doudizhu-hint-play');
    
    // Game state
    this.phase = 'idle'; // 'idle' | 'bidding' | 'playing' | 'ended'
    this.deck = [];
    this.hands = [[], [], []]; // Player 0 (local), 1, 2
    this.bottomCards = [];
    this.landlordIndex = -1;
    this.currentBid = 0;
    this.bidHistory = [];
    this.currentPlayer = 0;
    this.playHistory = []; // { playerIndex, type, rank, count, cards }
    this.lastPlay = null;
    this.isGameOver = false;
    this.winner = null; // 'landlord' | 'farmers'
    this.score = 0;
    this.bombs = 0;
    this.rockets = 0;
    
    // PvE state
    this.aiColor = null; // Which player index is AI (1 or 2)
    this.humanIndex = 0; // Human is always player 0
    this.aiDifficulty = 'medium';
    this._aiTimer = null;
    this._redealTimer = null;
    this._aiThinking = false;
    
    // Local player's hand (player 0)
    this.selectedIndices = new Set();
    
    // Undo history for hotseat/PvE
    this.history = [];
    
    // Online sync state (used by OnlineGameBase)
    this.moveCount = 0;
    this._stateHistory = [];
    this.moves = [];
    this._pendingResult = null;
    this._resultRecorded = false;
    this._finishScheduled = false;
    this._finishTimer = null;
    this._appliedResultKey = null;
    this.roomId = null;
    this.userId = null;
    this.role = null;
    
    // Set up CardRenderer callback for card selection and pass/play buttons
    this.renderer.onCardSelect = (index) => this.handleCardSelect(index);
    
    this.init();
  }
  
  // ============================================================
  // ABSTRACT METHOD IMPLEMENTATIONS
  // ============================================================
  
  getCanvasId() { return 'doudizhu-board'; }
  getTurnIndicatorId() { return 'doudizhu-turn-indicator'; }
  getMoveRecordListId() { return 'doudizhu-move-record-list'; }
  getCopyMovesButtonId() { return 'btn-copy-doudizhu-moves'; }
  getRestartButtonId() { return 'btn-doudizhu-restart'; }
  getUndoButtonId() { return 'btn-doudizhu-undo'; }
  getFlipToggleButtonId() { return null; } // Not used in Dou Dizhu
  
  createRenderer(canvas) { return new CardRenderer(canvas); }
  
  getInitialBoard() { return null; } // Not used
  getStartingTurn() { return 0; }
  
  formatMove(move, index) {
    if (!move) return '';
    if (move.type === 'pass') return '不出';
    const typeName = STRINGS.cardTypeNames[move.type] || move.type;
    const rankName = move.rank ? RANK_DISPLAY[move.rank] || move.rank : '';
    return `${typeName}${rankName ? ' ' + rankName : ''}`;
  }
  
  getMoveRecordRowHTML(moveNum, move1, move2) {
    return `<div class="mv-row"><span class="mv-no">${moveNum}.</span>`
      + `<span class="mv-red">${move1}</span>`
      + `<span class="mv-black">${move2}</span></div>`;
  }
  
  updateTurnDisplay() {
    this.updateStatus();
  }
  
  isPvE() {
    return this.aiColor !== null;
  }
  
  /**
   * True when this seat is played by the computer (PvE only).
   * In PvE BOTH non-human seats are AI-controlled; hotseat has no AI seats.
   */
  isAIPlayer(index) {
    return this.isPvE() && index !== this.humanIndex;
  }
  
  getAIColor() { return this.aiColor; }
  getHumanColor() { return this.humanIndex; }
  
  // ============================================================
  // RANK DISPLAY HELPER
  // ============================================================
  
  static RANK_DISPLAY = {
    '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8', '9': '9',
    '10': '10', 'J': 'J', 'Q': 'Q', 'K': 'K', 'A': 'A', '2': '2',
    'SJ': '小鬼', 'BJ': '大鬼'
  };
  
  // ============================================================
  // INITIALIZATION & GAME FLOW
  // ============================================================
  
  /**
   * Start a new game (hotseat)
   */
  configureHotseat() {
    this.aiColor = null;
    this.humanIndex = 0;
    // Ensure Dou Dizhu section is visible (fix for cross-contamination hiding)
    const doudizhuSection = document.getElementById('view-doudizhu');
    if (doudizhuSection) doudizhuSection.classList.remove('hidden');
    this.startNewGame();
  }
  
  /**
   * Start a new PvE game
   * Both farmers (the two non-human seats) are driven by the AI engine.
   */
  configureAI({ aiIndex = 1, humanIndex = 0, difficulty = 'medium' } = {}) {
    this.aiColor = (aiIndex === humanIndex) ? (humanIndex === 0 ? 1 : 0) : aiIndex;
    this.humanIndex = humanIndex;
    this.aiDifficulty = difficulty;
    // Ensure Dou Dizhu section is visible (fix for cross-contamination hiding)
    const doudizhuSection = document.getElementById('view-doudizhu');
    if (doudizhuSection) doudizhuSection.classList.remove('hidden');
    this.startNewGame();
  }
  
  /**
   * Start a new game (deal cards, begin bidding)
   */
  startNewGame() {
    clearToast();
    this.cancelPendingAI();
    this.clearOverlay();
    this.setRestartAttention(false);
    this.history = [];
    if (!this.roomId) {
      this.moves = [];
      this.renderMoveRecord();
    }
    
    // Reset state
    this.phase = 'bidding';
    this.hands = [[], [], []];
    this.bottomCards = [];
    this.landlordIndex = -1;
    this.currentBid = 0;
    this.bidHistory = [];
    this.currentPlayer = 0; // Player 0 starts bidding
    this.playHistory = [];
    this.lastPlay = null;
    this.isGameOver = false;
    this.winner = null;
    this.score = 0;
    this.bombs = 0;
    this.rockets = 0;
    this.selectedIndices.clear();
    
    // Deal cards
    const { players, bottom } = dealCards();
    this.hands = players;
    this.bottomCards = bottom;
    
    // Sort hands
    for (const hand of this.hands) {
      hand.sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank]);
    }
    
    // Update renderer
    this.updateRendererState();
    
    // Start bidding
    this.updateStatus();
    this.render();
    this.scheduleAIBidIfNeeded();
  }
  
  /**
   * Update renderer with current state
   *
   * Which hand is displayed:
   * - Hotseat: the CURRENT player's hand (the device is passed around)
   * - PvE / online: always the local human's hand
   */
  updateRendererState() {
    const displayedOwner = this.getDisplayedHandOwner();

    // When the displayed hand switches to another player (hotseat turn
    // change), drop the previous player's card selection.
    if (this._displayedOwner !== displayedOwner) {
      this._displayedOwner = displayedOwner;
      this.selectedIndices.clear();
    }

    const viewedRole = displayedOwner === -1 ? 'spectator' :
      (this.landlordIndex === displayedOwner ? 'landlord' : 'farmer');

    if (this.hintPlayEl) {
      const move = this.getLastMoveRecord();
      this.hintPlayEl.replaceChildren();
      if (move) {
        const summary = document.createElement('span');
        summary.className = 'doudizhu-play-summary';
        summary.textContent = formatDouDizhuString(
          move.type === 'pass' ? 'lastPassSummary' : 'lastPlaySummary',
          { player: this.getPlayerName(move.playerIndex) }
        );
        this.hintPlayEl.append(summary);
        if (move.type !== 'pass') {
          const typeBadge = document.createElement('span');
          typeBadge.className = 'doudizhu-play-type';
          typeBadge.textContent = STRINGS.cardTypeNames[move.type] || move.type;
          const description = document.createElement('span');
          description.className = 'doudizhu-play-description';
          description.textContent = STRINGS.cardTypeDescriptions[move.type] || '';
          this.hintPlayEl.append(' ', typeBadge, ' ', description);
        }
      }
    }

    this.renderer.updateState({
      handCards: this.hands[displayedOwner] ?? [],
      handSizes: this.hands.map(hand => hand.length),
      bottomCards: this.bottomCards,
      playerNames: [0, 1, 2].map(i => this.getPlayerName(i)),
      lastPlay: this.lastPlay,
      currentPlayer: this.currentPlayer,
      playerRole: viewedRole,
      landlordIndex: this.landlordIndex,
      showBottomCards: this.phase === 'playing' && this.landlordIndex !== -1,
      selectedIndices: Array.from(this.selectedIndices),
      phase: this.phase,
      isHotseat: !this.roomId && !this.isPvE(),
      humanIndex: this.humanIndex
    });
  }

  /**
   * The seat whose hand the renderer should display
   */
  getDisplayedHandOwner() {
    if (this.roomId && this.role === 'spectator') return -1;
    if (this.roomId || this.isPvE()) return this.humanIndex;
    return this.currentPlayer >= 0 ? this.currentPlayer : this.humanIndex;
  }
  
  // ============================================================
  // ONLINE SYNC: makeMove called by OnlineGameBase
  // ============================================================
  
  /**
   * Make a move - called by OnlineGameBase for online sync
   * Handles both bidding and playing phases
   * @param {*} from - For bidding: bid value (1,2,3,'pass'); For playing: selected card indices or 'pass'
   * @param {*} to - For bidding: unused; For playing: { action: 'play'|'pass', cards: [...] }
   */
  makeMove(from, to) {
    // Save state for history (used by online base for undo)
    const snapshot = {
      board: this.getSerializableState(),
      turn: this.currentPlayer,
      lastMove: this.lastPlay,
      moveCount: this.moveCount
    };
    const history = Array.isArray(this._stateHistory) ? this._stateHistory.slice() : [];
    history.push(snapshot);
    if (history.length > 60) history.shift();
    this._stateHistory = history;

    if (this.phase === 'bidding') {
      // from = bid value (1, 2, 3, or 'pass')
      this.processBid(this.currentPlayer, from);
    } else if (this.phase === 'playing') {
      // from = selected card indices (array) or 'pass'
      // to = { action: 'play'|'pass', cards: [...] }
      if (from === 'pass' || (to && to.action === 'pass')) {
        this.makePass(this.currentPlayer);
      } else if (Array.isArray(from)) {
        const selectedCards = from.map(i => this.hands[this.currentPlayer][i]);
        const validation = validatePlay(selectedCards, this.lastPlay, this.hands[this.currentPlayer]);
        if (validation.valid) {
          this.makePlay(this.currentPlayer, selectedCards, validation);
        }
      }
    }

    this.moveCount = (this.moveCount || 0) + 1;

    // Update moves array for move record
    const moveRecord = this.getLastMoveRecord();
    if (moveRecord) {
      this.moves.push(this.formatMove(moveRecord));
    }

    // Check for pending result (game end)
    if (this._pendingResult && !this._resultRecorded) {
      this._resultRecorded = true;
      this.finishOnlineGame();
    }
  }

  /**
   * Get serializable game state for Firebase
   */
  getSerializableState() {
    return {
      phase: this.phase,
      hands: this.hands.map(h => [...h]),
      bottomCards: [...this.bottomCards],
      landlordIndex: this.landlordIndex,
      currentBid: this.currentBid,
      bidHistory: [...this.bidHistory],
      currentPlayer: this.currentPlayer,
      playHistory: this.playHistory.map(p => ({ ...p })),
      lastPlay: this.lastPlay ? { ...this.lastPlay } : null,
      isGameOver: this.isGameOver,
      winner: this.winner,
      score: this.score,
      bombs: this.bombs,
      rockets: this.rockets
    };
  }

  /**
   * Restore game state from Firebase
   */
  restoreState(state) {
    if (!state) return;
    this._pendingResult = null;
    this.selectedIndices.clear();
    this.cancelPendingAI();
    this.phase = state.phase || 'idle';
    this.hands = [0, 1, 2].map(seat => normalizeCardArray(state.hands?.[seat]));
    this.bottomCards = normalizeCardArray(state.bottomCards);
    this.landlordIndex = state.landlordIndex ?? -1;
    this.currentBid = state.currentBid || 0;
    this.bidHistory = state.bidHistory || [];
    this.currentPlayer = state.currentPlayer || 0;
    this.playHistory = state.playHistory || [];
    this.lastPlay = state.lastPlay || null;
    this.isGameOver = state.isGameOver || false;
    this.winner = state.winner || null;
    this.score = state.score || 0;
    this.bombs = state.bombs || 0;
    this.rockets = state.rockets || 0;
    
    // Update renderer
    this.updateRendererState();
    this.updateStatus();
    this.render();
    this.renderMoveRecord();
  }

  /**
   * Get the last move record for move history
   */
  getLastMoveRecord() {
    if (this.playHistory.length === 0) return null;
    return this.playHistory[this.playHistory.length - 1];
  }

  /**
   * Finish online game (called after result is written)
   */
  finishOnlineGame() {
    if (this._finishScheduled) return;
    this._finishScheduled = true;
    this._finishTimer = setTimeout(() => {
      this._finishTimer = null;
      if (typeof window.__returnToOnlineLobby === 'function') {
        window.__returnToOnlineLobby();
      }
    }, 10000);
  }

  // ============================================================
  // BIDDING LOGIC
  // ============================================================
  
  /**
   * Handle bid action (1, 2, 3, or pass)
   */
  makeBid(bid) {
    if (this.phase !== 'bidding' || this._redealTimer !== null) return;
    if (this.currentPlayer !== this.getDisplayedHandOwner()) return;
    
    const validBids = getValidBids(this.bidHistory);
    if (bid !== PASS && !validBids.includes(bid)) {
      showDoudizhuToast(formatDouDizhuString('bidTooLow'));
      return;
    }
    
    this.processBid(this.currentPlayer, bid);
  }
  
  /**
   * Process a bid from any player
   */
  processBid(playerIndex, bid) {
    // Save state for undo (only in local modes, not online sync)
    if (!this.roomId) {
      this.history.push(this.getSerializableState());
    }
    this.bidHistory.push({ playerIndex, bid });
    sounds.playBid();
    
    if (bid !== PASS) {
      this.currentBid = bid;
    }
    
    // Check if bidding ends
    const result = checkBiddingEnd(this.bidHistory);
    if (result.ended) {
      if (result.winnerIndex === null) {
        // Misdeal - redeal
        showDoudizhuToast(formatDouDizhuString('misdeal'));
        if (this.roomId) return this.startNewGame();
        this._redealTimer = setTimeout(() => this.startNewGame(), 1500);
        this.updateStatus(formatDouDizhuString('misdeal'));
        return;
      }
      
      // Someone won the bid
      this.landlordIndex = result.winnerIndex;
      this.currentBid = result.bid;
      
      // Give bottom cards to landlord
      this.hands[this.landlordIndex].push(...this.bottomCards);
      this.hands[this.landlordIndex].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank]);
      
      showDoudizhuToast(formatDouDizhuString('biddingEnd', { 
        player: this.getPlayerName(this.landlordIndex), 
        bid: this.currentBid 
      }));
      
      // Landlord leads first
      this.phase = 'playing';
      this.currentPlayer = this.landlordIndex;
      this.updateRendererState();
      this.updateStatus();
      this.render();
      this.scheduleAIPlayIfNeeded();
    } else {
      // Next player's turn to bid
      this.currentPlayer = nextPlayer(this.currentPlayer);
      this.updateRendererState();
      this.updateStatus();
      this.render();
      this.scheduleAIBidIfNeeded();
    }
  }
  
  /**
   * Schedule AI bid if it's AI's turn
   */
  scheduleAIBidIfNeeded() {
    if (this.phase !== 'bidding') return;
    if (!this.isPvE()) return; // Hotseat: every seat is human
    if (this.currentPlayer === this.humanIndex) return;
    if (this._aiTimer) return;
    
    this._aiThinking = true;
    this.updateStatus();
    
    const thinkDelay = this.aiDifficulty === AI_DIFFICULTY.EASY ? 500 : 800;
    this._aiTimer = setTimeout(() => {
      this._aiTimer = null;
      this.makeAIBid();
    }, thinkDelay);
  }
  
  /**
   * Make AI bid
   */
  makeAIBid() {
    if (this.phase !== 'bidding') return;
    if (!this.isPvE()) return;
    if (this.currentPlayer === this.humanIndex) return;
    
    const hand = this.hands[this.currentPlayer];
    const bid = getAIBid(hand, this.bidHistory, this.aiDifficulty);
    this.processBid(this.currentPlayer, bid);
  }
  
  // ============================================================
  // PLAYING LOGIC
  // ============================================================
  
  /**
   * Handle card selection from hand, or pass/play button clicks
   * @param {number} index - Card index (>=0), -2 for pass button, -3 for play button
   */
  handleCardSelect(index) {
    // Handle pass/play buttons from CardRenderer
    if (index === -2) {
      this.onPass();
      return;
    }
    if (index === -3) {
      this.onPlay();
      return;
    }
    
    if (this.phase !== 'playing') return;
    if (this.isGameOver) return;
    
    if (this.currentPlayer !== this.getDisplayedHandOwner()) return;
    
    if (this.selectedIndices.has(index)) {
      this.selectedIndices.delete(index);
    } else {
      this.selectedIndices.add(index);
    }
    
    this.renderer.setSelection(this.selectedIndices);
  }
  
  /**
   * Handle play button click
   * Selected indices refer to the DISPLAYED hand, which belongs to
   * getDisplayedHandOwner() (current player in hotseat, human in PvE).
   */
  handlePlayClick() {
    if (this.phase !== 'playing') return;
    if (this.currentPlayer !== this.getDisplayedHandOwner()) return;
    if (this.selectedIndices.size === 0) return;
    
    const actor = this.getDisplayedHandOwner();
    const selectedCards = Array.from(this.selectedIndices)
      .sort((a, b) => a - b)
      .map(i => this.hands[actor][i]);
    
    // Validate play
    const validation = validatePlay(selectedCards, this.lastPlay, this.hands[actor]);
    if (!validation.valid) {
      this.showInvalidPlayModal(validation.error || formatDouDizhuString('invalidMove'));
      sounds.playError();
      return;
    }
    
    // Valid play - apply the move
    // Online mode: sync via Firebase through makeMove();
    // Local mode: apply directly via makePlay().
    if (this.roomId) {
      this.makeMove(Array.from(this.selectedIndices).sort((a, b) => a - b),
                    { action: 'play', cards: selectedCards });
    } else {
      this.makePlay(actor, selectedCards, validation);
    }
  }
  
  /**
   * Show invalid play modal with reason
   * @param {string} message - Error message to display
   */
  showInvalidPlayModal(message) {
    const modal = document.getElementById('invalid-play-modal');
    const messageEl = document.getElementById('invalid-play-message');
    const okBtn = document.getElementById('btn-invalid-play-ok');
    
    if (modal && messageEl) {
      messageEl.textContent = message;
      modal.classList.remove('hidden');
      
      // Handle OK button click
      const handleOk = () => {
        modal.classList.add('hidden');
        okBtn.removeEventListener('click', handleOk);
      };
      if (okBtn) {
        okBtn.addEventListener('click', handleOk, { once: true });
      }
      
      // Also close on backdrop click
      const handleBackdrop = (e) => {
        if (e.target === modal) {
          modal.classList.add('hidden');
          modal.removeEventListener('click', handleBackdrop);
        }
      };
      modal.addEventListener('click', handleBackdrop);
    }
  }
  
  /**
   * Handle pass button click
   */
  handlePassClick() {
    if (this.phase !== 'playing') return;
    if (this.currentPlayer !== this.getDisplayedHandOwner()) return;
    if (this.isGameOver) return;
    
    // Can't pass if first to play in round
    if (!this.lastPlay || this.lastPlay.type === 'pass') {
      showDoudizhuToast('首出不能不出');
      sounds.playError();
      return;
    }
    
    // Online mode: sync via Firebase through makeMove();
    // Local mode: apply directly via makePass().
    if (this.roomId) {
      this.makeMove('pass', { action: 'pass' });
    } else {
      this.makePass(this.getDisplayedHandOwner());
    }
  }
  
  /**
   * Process a play from any player
   * Removes exactly `cards` from the player's hand (by card identity),
   * independent of any local UI selection state.
   */
  makePlay(playerIndex, cards, validation) {
    // Remove the played cards from the hand by identity/value so remote and
    // AI plays work even when no local selection exists.
    const hand = this.hands[playerIndex];
    for (const card of cards) {
      let at = hand.indexOf(card);
      if (at === -1) {
        // Card object may be a copy (e.g. from Firebase): match by value.
        at = hand.findIndex(c => c.rank === card.rank && c.suit === card.suit);
      }
      if (at !== -1) {
        hand.splice(at, 1);
      }
    }
    if (playerIndex === this.getDisplayedHandOwner()) {
      this.selectedIndices.clear();
    }
    
    // Record play
    const playRecord = {
      playerIndex,
      type: validation.type,
      rank: validation.rank ?? null,
      count: validation.count,
      cards: [...cards]
    };
    this.playHistory.push(playRecord);
    this.lastPlay = playRecord;
    
    // Count bombs/rockets for scoring
    if (validation.type === 'bomb') this.bombs++;
    if (validation.type === 'rocket') this.rockets++;
    
    // Play sound
    sounds.playCards(validation.type);
    
    // Check win
    if (this.hands[playerIndex].length === 0) {
      this.endGame(playerIndex);
      return;
    }
    
    // Next player
    this.currentPlayer = nextPlayer(playerIndex);
    this.updateRendererState();
    this.updateStatus();
    this.render();
    this.renderMoveRecord();
    this.scheduleAIPlayIfNeeded();
  }
  
  /**
   * Process a pass from any player
   */
  makePass(playerIndex) {
    // Save state for undo (only in local modes, not online sync)
    if (!this.roomId) {
      this.history.push(this.getSerializableState());
    }
    const playRecord = {
      playerIndex,
      type: 'pass',
      rank: null,
      count: 0,
      cards: []
    };
    this.playHistory.push(playRecord);
    
    sounds.playCardPass();
    
    // Check if round ends (two consecutive passes after a play)
    if (isRoundEnd(this.playHistory)) {
      // Round ends - last non-pass player leads
      const winner = getRoundWinner(this.playHistory);
      if (winner !== null) {
        this.currentPlayer = winner;
        this.lastPlay = null; // New round, no previous play to beat
      }
    } else {
      // Next player
      this.currentPlayer = nextPlayer(playerIndex);
    }
    
    if (playerIndex === this.getDisplayedHandOwner()) {
      this.selectedIndices.clear();
    }
    this.updateRendererState();
    this.updateStatus();
    this.render();
    this.renderMoveRecord();
    this.scheduleAIPlayIfNeeded();
  }
  
  /**
   * Schedule AI play if it's AI's turn
   * In PvE both non-human seats are driven by the AI engine.
   */
  scheduleAIPlayIfNeeded() {
    if (this.phase !== 'playing') return;
    if (this.isGameOver) return;
    if (!this.isPvE()) return; // Hotseat: no AI seats
    if (this.currentPlayer === this.humanIndex) return;
    if (this._aiTimer) return;
    
    this._aiThinking = true;
    this.updateStatus();
    
    const thinkDelay = this.aiDifficulty === AI_DIFFICULTY.EASY ? 600 : 1000;
    this._aiTimer = setTimeout(() => {
      this._aiTimer = null;
      this.makeAIPlay();
    }, thinkDelay);
  }
  
  /**
   * Make AI play
   */
  makeAIPlay() {
    if (this.phase !== 'playing') return;
    if (!this.isAIPlayer(this.currentPlayer)) return;
    if (this.isGameOver) return;
    
    const actor = this.currentPlayer;
    const hand = this.hands[actor];
    const lastPlay = this.lastPlay && this.lastPlay.type !== 'pass' ? this.lastPlay : null;
    
    const aiContext = {
      isLandlord: actor === this.landlordIndex,
      playerIndex: actor,
      landlordIndex: this.landlordIndex,
      playedCards: this.playHistory,
      handSize: hand.length,
      opponentHandSizes: this.hands.map((h, i) => (i === actor ? 0 : h.length))
    };
    const playIndices = getAIPlay(hand, lastPlay, this.aiDifficulty, aiContext);
    
    if (playIndices === null) {
      // Pass
      this.makePass(actor);
    } else {
      const cards = playIndices.map(i => hand[i]);
      const validation = validatePlay(cards, this.lastPlay, hand);
      if (validation.valid) {
        this.makePlay(actor, cards, validation);
        return; // makePlay handled advance / win / next schedule
      } else {
        // Shouldn't happen with valid AI, but fallback to pass
        this.makePass(actor);
      }
    }
  }
  
  // ============================================================
  // GAME END & SCORING
  // ============================================================
  
  /**
   * End game and calculate score
   */
  endGame(winnerIndex) {
    this.isGameOver = true;
    this.phase = 'ended'; // stops renderer action buttons
    this.cancelPendingAI();
    this.cancelPendingOverlay();
    
    const landlordWon = winnerIndex === this.landlordIndex;
    this.winner = landlordWon ? 'landlord' : 'farmers';
    
    this.score = calculateScore({
      bid: this.currentBid,
      landlordWins: landlordWon,
      bombs: this.bombs,
      rockets: this.rockets
    });
    
    // Determine display winner
    const winnerName = landlordWon 
      ? formatDouDizhuString('landlordWins')
      : formatDouDizhuString('farmersWin');
    const scoreText = formatDouDizhuString('score', { score: Math.abs(this.score) });
    const multiplierText = formatDouDizhuString('multipliers', { 
      bombs: this.bombs, 
      rockets: this.rockets, 
      total: Math.pow(2, this.bombs + this.rockets)
    });
    
    this.setRestartAttention(true);
    
    // Show result overlay
    this.triggerOverlay(
      landlordWon ? '地主獲勝！' : '農民獲勝！',
      `${scoreText}  ${multiplierText}`,
      { persist: true }
    );
    
    sounds.playWin();
    
    this.updateRendererState();
    this.updateStatus();
    this.render();
    this.renderMoveRecord();
  }
  
  // ============================================================
  // STATUS & RENDERING
  // ============================================================
  
  /**
   * Override GameBase.showToast to use Dou Dizhu's unique toast element
   * (avoids conflicts with Chinese Chess/Gomoku toast elements)
   */
  showToast(message, durationMs = 2600) {
    showDoudizhuToast(message, durationMs);
  }
  
  updateStatus(customMsg = null, type = null) {
    this.updateActionButtonsVisibility();

    if (customMsg) {
      this.turnIndicator.textContent = customMsg;
      this.turnIndicator.className = type === 'check' ? 'turn check' : 'turn winner';
      return;
    }
    
    if (this.isGameOver) {
      this.turnIndicator.textContent = this.winner === 'landlord' ? '地主獲勝！' : '農民獲勝！';
      this.turnIndicator.className = 'turn winner';
      return;
    }
    
    if (this.phase === 'bidding') {
      const playerName = this.getPlayerName(this.currentPlayer);
      if (this.isPvE() && this.currentPlayer === this.humanIndex) {
        this.turnIndicator.textContent = `輪到你叫牌 (當前: ${this.currentBid > 0 ? this.currentBid + '分' : '無'})`;
        this.turnIndicator.className = 'turn';
      } else {
        this.turnIndicator.textContent = this.isPvE()
          ? `${playerName} 正在叫牌...`
          : `輪到${playerName}叫牌 (當前: ${this.currentBid > 0 ? this.currentBid + '分' : '無'})`;
        this.turnIndicator.className = 'turn';
      }
    } else if (this.phase === 'playing') {
      const playerName = this.getPlayerName(this.currentPlayer);
      if (this.isPvE() && this.currentPlayer === this.humanIndex) {
        this.turnIndicator.textContent = this.selectedIndices.size > 0 ? '選擇出牌 或 不出' : '輪到你出牌';
        this.turnIndicator.className = 'turn';
      } else {
        this.turnIndicator.textContent = this.isPvE()
          ? `${playerName} 正在出牌...`
          : `輪到 ${playerName} 出牌`;
        this.turnIndicator.className = 'turn';
      }
    }
  }
  
  /**
   * Show the toolbar bid buttons while someone still needs to bid, and the
   * play/pass buttons while the acting player should act. In PvE only the
   * human's turn enables them; in hotseat every seat takes its turn.
   */
  updateActionButtonsVisibility() {
    const canAct = !this.isGameOver && this.currentPlayer === this.getDisplayedHandOwner();
    const biddingActorTurn = this.phase === 'bidding' && this._redealTimer === null && canAct;

    const playBtn = document.getElementById('btn-doudizhu-play');
    const passBtn = document.getElementById('btn-doudizhu-pass');
    const playing = this.phase === 'playing' && canAct;
    if (playBtn) playBtn.style.display = playing ? '' : 'none';
    if (passBtn) passBtn.style.display = playing ? '' : 'none';

    [
      ['btn-doudizhu-bid1', 'bid1'],
      ['btn-doudizhu-bid2', 'bid2'],
      ['btn-doudizhu-bid3', 'bid3'],
      ['btn-doudizhu-pass-bid', 'pass']
    ].forEach(([id, key]) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.style.display = biddingActorTurn ? '' : 'none';
    });
  }

  getPlayerName(index) {
    const seatNames = ['玩家一', '玩家二', '玩家三'];
    if (this.roomId) {
      const name = this.onlineNames?.[index] || seatNames[index];
      return index === this.humanIndex ? `${name}（你）` : name;
    }
    if (this.isPvE()) {
      if (index === this.humanIndex) return '你';
      const aiName = `AI ${index < this.humanIndex ? index + 1 : index}`;
      return index === this.landlordIndex ? `${aiName}（地主）` : aiName;
    }
    if (index === this.landlordIndex) return `${seatNames[index]}（地主）`;
    return seatNames[index];
  }

  // The table draws each name next to its own hand and count.
  renderPlayerNames(player1Name, player2Name, role, player3Name) {
    this.onlineNames = [player1Name, player2Name, player3Name];
    document.getElementById('doudizhu-player-name-bar')?.classList.add('hidden');
  }

  /**
   * Restart from the shared toolbar. Overridden so GameBase's own button
   * listener performs the same Dou Dizhu re-deal instead of a board reset.
   */
  restart() {
    this.onRestart();
  }

  /**
   * Local action handlers: only the copy button is bound here. Restart/undo
   * are bound via onclick in main.js bindDouDizhuLocalButtons, so binding
   * them here as well would fire every action twice.
   */
  attachLocalActionHandlers() {
    const btnCopy = document.getElementById(this.getCopyMovesButtonId());
    if (btnCopy) {
      this._onCopyClick = () => this.copyMoves();
      btnCopy.addEventListener('click', this._onCopyClick);
    }
  }
  
  render() {
    // Ensure correct sections are visible (prevent cross-contamination)
    const doudizhuSection = document.getElementById('view-doudizhu');
    const chessSection = document.getElementById('view-chinese-chess');
    if (doudizhuSection) doudizhuSection.classList.remove('hidden');
    if (chessSection) chessSection.classList.add('hidden');
    this.renderer.render();
  }
  
  // ============================================================
  // OVERRIDES
  // ============================================================
  
  scheduleAIMoveIfNeeded() {
    // Called by base class after move - we handle AI in makeAIPlay
    if (this.isPvE() && this.phase === 'bidding') {
      this.scheduleAIBidIfNeeded();
    } else if (this.isPvE() && this.phase === 'playing') {
      this.scheduleAIPlayIfNeeded();
    }
  }
  
  cancelPendingAI() {
    clearTimeout(this._redealTimer);
    this._redealTimer = null;
    if (this._aiTimer) {
      clearTimeout(this._aiTimer);
      this._aiTimer = null;
    }
    this._aiThinking = false;
  }
  
  undoGameSpecific() {
    // Undo last action in Dou Dizhu
    // In PvE: undo AI play + human play (2 steps)
    // In hotseat: undo last play/pass/bid
    const targetTurn = this.isPvE() ? this.humanIndex : null;
    
    // Determine how many steps to pop
    // If in bidding phase, we may need to pop multiple bids
    // If in playing phase, pop plays/passes
    let stepsToPop = 1;
    if (this.isPvE() && this.phase === 'playing') {
      stepsToPop = 2; // AI play + human play
    }
    
    let popped = 0;
    do {
      const lastState = this.history.pop();
      if (!lastState) break;
      
      // Restore state
      this.phase = lastState.phase || 'idle';
      this.hands = lastState.hands || [[], [], []];
      this.bottomCards = lastState.bottomCards || [];
      this.landlordIndex = lastState.landlordIndex ?? -1;
      this.currentBid = lastState.currentBid || 0;
      this.bidHistory = lastState.bidHistory || [];
      this.currentPlayer = lastState.currentPlayer || 0;
      this.playHistory = lastState.playHistory || [];
      this.lastPlay = lastState.lastPlay || null;
      this.isGameOver = lastState.isGameOver || false;
      this.winner = lastState.winner || null;
      this.score = lastState.score || 0;
      this.bombs = lastState.bombs || 0;
      this.rockets = lastState.rockets || 0;
      
      // Pop moves array for move record
      if (this.moves.length > 0) this.moves.pop();
      
      popped++;
    } while (targetTurn !== null && popped < stepsToPop && this.history.length > 0);
    
    // Clear selection
    this.selectedIndices.clear();
    this.isGameOver = false;
    this.clearOverlay();
    this.updateRendererState();
    this.updateStatus();
    this.render();
    this.renderMoveRecord();
  }
  
  checkGameState() {
    // Handled in makePlay/makePass
  }
  
  onTerminal(result) {
    // Handled in endGame
  }
  
  resetGameSpecificState() {
    // Nothing extra
  }
  
  // ============================================================
  // LOCAL GAME: handleClick (required by GameBase but not used - CardRenderer handles clicks)
  // ============================================================
  
  handleClick(e) {
    // No-op: CardRenderer handles its own click events for card selection
    // GameBase.init() attaches a canvas listener that calls this
  }
  
  // ============================================================
  // HELPER METHODS FOR ONLINE SYNC
  // ============================================================
  
  /**
   * Check if round ended (two consecutive passes after a play)
   * @param {Array} playHistory - Array of plays
   * @returns {boolean}
   */
  isRoundEnd(playHistory) {
    if (!playHistory || playHistory.length < 3) return false;
    const lastTwo = playHistory.slice(-2);
    return lastTwo[0].type === 'pass' && lastTwo[1].type === 'pass';
  }
  
  /**
   * Get the winner of the last round (player who made the last non-pass play)
   * @param {Array} playHistory - Array of plays
   * @returns {number|null} Player index
   */
  getRoundWinner(playHistory) {
    if (!playHistory) return null;
    for (let i = playHistory.length - 1; i >= 0; i--) {
      if (playHistory[i].type !== 'pass') {
        return playHistory[i].playerIndex;
      }
    }
    return null;
  }
  
  // ============================================================
  // PUBLIC API FOR UI BUTTONS
  // ============================================================
  
  /**
   * Called by UI for bid buttons
   */
  onBid1() { this.makeBid(1); }
  onBid2() { this.makeBid(2); }
  onBid3() { this.makeBid(3); }
  onPassBid() { this.makeBid(PASS); }
  
  /**
   * Called by UI for play/pass buttons
   */
  onPlay() { this.handlePlayClick(); }
  onPass() { this.handlePassClick(); }
  
  /**
   * Called by UI for restart
   */
  onRestart() {
    if (this.isPvE()) {
      this.configureAI({ 
        aiIndex: this.aiColor, 
        humanIndex: this.humanIndex, 
        difficulty: this.aiDifficulty 
      });
    } else {
      this.configureHotseat();
    }
  }

  // Clean up audio context on teardown
  cleanupAudio() {
    clearToast();
    sounds.cleanup();
  }
}

// Rank display helper
const RANK_DISPLAY = DouDizhuGame.RANK_DISPLAY;

/**
 * Initialize a new Dou Dizhu game
 */
export function initDouDizhuGame() {
  return new DouDizhuGame();
}
// #endregion
