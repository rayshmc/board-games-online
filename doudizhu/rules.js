// #region CELL 1: CONSTANTS & DECK
import { getRuleFlag } from '../shared/rule-flags.js';
// Rank order from smallest to largest (suits ignored)
export const RANK_ORDER = [
  '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2', 'SJ', 'BJ'
];

// Rank to numeric value for comparison
export const RANK_VALUE = {
  '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
  'J': 11, 'Q': 12, 'K': 13, 'A': 14, '2': 15, 'SJ': 16, 'BJ': 17
};

/**
 * Create a standard 54-card deck (52 cards + 2 jokers)
 * @returns {Array<{rank: string, suit: string}>}
 */
export function createDeck() {
  const suits = ['♠', '♥', '♣', '♦'];
  const ranks = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
  const deck = [];

  for (const suit of suits) {
    for (const rank of ranks) {
      deck.push({ rank, suit });
    }
  }
  // Add jokers
  deck.push({ rank: 'SJ', suit: '★' }); // Small Joker
  deck.push({ rank: 'BJ', suit: '★' }); // Big Joker

  return deck;
}

/**
 * Shuffle array in place (Fisher-Yates)
 * @param {Array} array
 * @returns {Array}
 */
export function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

/**
 * Deal cards for 3-player Dou Dizhu
 * @returns {{players: Array<Array>, bottom: Array}}
 */
export function dealCards() {
  const deck = shuffle(createDeck());
  const players = [[], [], []];
  
  // Deal 17 cards to each player (51 cards total)
  for (let i = 0; i < 51; i++) {
    players[i % 3].push(deck[i]);
  }
  
  // Last 3 cards are bottom cards (底牌)
  const bottom = deck.slice(51);
  
  // Sort each player's hand by rank
  for (const hand of players) {
    hand.sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank]);
  }
  bottom.sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank]);
  
  return { players, bottom };
}

/**
 * Compare two single cards by rank
 * @param {Object} cardA - { rank }
 * @param {Object} cardB - { rank }
 * @returns {number} -1 if A < B, 0 if equal, 1 if A > B
 */
export function compareCards(cardA, cardB) {
  const valA = RANK_VALUE[cardA.rank];
  const valB = RANK_VALUE[cardB.rank];
  if (valA < valB) return -1;
  if (valA > valB) return 1;
  return 0;
}
// #endregion

// #region CELL 2: CARD TYPE DETECTION
/**
 * Count ranks in a card array
 * @param {Array} cards
 * @returns {Object} rank -> count
 */
function countRanks(cards) {
  const counts = {};
  for (const card of cards) {
    counts[card.rank] = (counts[card.rank] || 0) + 1;
  }
  return counts;
}

/**
 * Get unique ranks sorted by value
 * @param {Array} cards
 * @returns {Array<string>}
 */
function getUniqueRanks(cards) {
  const counts = countRanks(cards);
  return Object.keys(counts).sort((a, b) => RANK_VALUE[a] - RANK_VALUE[b]);
}

/**
 * Check if ranks form a consecutive sequence (no 2, SJ, BJ allowed in sequences)
 * @param {Array<string>} ranks
 * @returns {boolean}
 */
function isConsecutive(ranks) {
  if (ranks.length < 2) return false;
  for (let i = 1; i < ranks.length; i++) {
    if (RANK_VALUE[ranks[i]] - RANK_VALUE[ranks[i - 1]] !== 1) return false;
    // 2, SJ, BJ cannot be in sequences
    if (RANK_VALUE[ranks[i]] >= RANK_VALUE['2']) return false;
  }
  return true;
}

/**
 * Detect the card type of a play
 * @param {Array} cards - Array of {rank, suit}
 * @returns {Object} { type, rank, count } or { type: 'invalid' }
 */
export function getCardType(cards) {
  if (!cards || cards.length === 0) return { type: 'invalid' };
  
  const counts = countRanks(cards);
  const uniqueRanks = getUniqueRanks(cards);
  const total = cards.length;
  
  // Single card
  if (total === 1) {
    return { type: 'single', rank: cards[0].rank, count: 1 };
  }
  
  // Rocket (pair of jokers)
  if (total === 2 && counts['SJ'] === 1 && counts['BJ'] === 1) {
    return { type: 'rocket', count: 2 };
  }
  
  // Pair
  if (total === 2 && uniqueRanks.length === 1) {
    return { type: 'pair', rank: uniqueRanks[0], count: 2 };
  }
  
  // Three of a kind
  if (total === 3 && uniqueRanks.length === 1) {
    return { type: 'three', rank: uniqueRanks[0], count: 3 };
  }
  
  // Bomb (four of a kind)
  if (total === 4 && uniqueRanks.length === 1) {
    return { type: 'bomb', rank: uniqueRanks[0], count: 4 };
  }
  
  // Three with one (4 cards: 3+1)
  if (total === 4 && uniqueRanks.length === 2) {
    const [r1, r2] = uniqueRanks;
    if (counts[r1] === 3 && counts[r2] === 1) return { type: 'three_with_one', rank: r1, count: 4 };
    if (counts[r2] === 3 && counts[r1] === 1) return { type: 'three_with_one', rank: r2, count: 4 };
  }
  
  // Three with pair (5 cards: 3+2)
  if (total === 5 && uniqueRanks.length === 2) {
    const [r1, r2] = uniqueRanks;
    if (counts[r1] === 3 && counts[r2] === 2) return { type: 'three_with_pair', rank: r1, count: 5 };
    if (counts[r2] === 3 && counts[r1] === 2) return { type: 'three_with_pair', rank: r2, count: 5 };
  }
  
  // Four with two singles (6 cards: 4+1+1)
  if (total === 6 && uniqueRanks.length === 3) {
    const fourRank = uniqueRanks.find(r => counts[r] === 4);
    if (fourRank) {
      // Need exactly one rank with 4, two ranks with 1
      const singles = uniqueRanks.filter(r => counts[r] === 1);
      if (singles.length === 2) {
        return { type: 'four_with_two_singles', rank: fourRank, count: 6 };
      }
    }
  }
  
  // Four with two pairs (8 cards: 4+2+2)
  if (total === 8 && uniqueRanks.length === 3) {
    const fourRank = uniqueRanks.find(r => counts[r] === 4);
    if (fourRank) {
      const pairs = uniqueRanks.filter(r => counts[r] === 2);
      if (pairs.length === 2) {
        return { type: 'four_with_two_pairs', rank: fourRank, count: 8 };
      }
    }
  }
  
  // Straight (5+ consecutive singles, no 2/SJ/BJ)
  if (total >= 5 && uniqueRanks.length === total) {
    if (isConsecutive(uniqueRanks)) {
      return { type: 'straight', rank: uniqueRanks[0], count: total };
    }
  }
  
  // Double straight (3+ consecutive pairs, no 2/SJ/BJ)
  if (total >= 6 && total % 2 === 0 && uniqueRanks.length === total / 2) {
    const allPairs = uniqueRanks.every(r => counts[r] === 2);
    if (allPairs && isConsecutive(uniqueRanks)) {
      return { type: 'double_straight', rank: uniqueRanks[0], count: total };
    }
  }
  
  // Triple straight (2+ consecutive threes, no 2/SJ/BJ)
  if (total >= 6 && total % 3 === 0 && uniqueRanks.length === total / 3) {
    const allThrees = uniqueRanks.every(r => counts[r] === 3);
    if (allThrees && isConsecutive(uniqueRanks)) {
      return { type: 'triple_straight', rank: uniqueRanks[0], count: total };
    }
  }
  
  // Triple straight with ones (4n cards: n*3 + n*1)
  if (total >= 8 && total % 4 === 0) {
    const n = total / 4;
    if (uniqueRanks.length === 2 * n) {
      const threes = uniqueRanks.filter(r => counts[r] === 3);
      const ones = uniqueRanks.filter(r => counts[r] === 1);
      if (threes.length === n && ones.length === n && isConsecutive(threes)) {
        return { type: 'triple_straight_with_ones', rank: threes[0], count: total };
      }
    }
  }
  
  // Triple straight with pairs (5n cards: n*3 + n*2)
  if (total >= 10 && total % 5 === 0) {
    const n = total / 5;
    if (uniqueRanks.length === 2 * n) {
      const threes = uniqueRanks.filter(r => counts[r] === 3);
      const pairs = uniqueRanks.filter(r => counts[r] === 2);
      if (threes.length === n && pairs.length === n && isConsecutive(threes)) {
        // Pairs cannot be jokers (SJ/BJ are different ranks)
        const hasJokerPair = pairs.some(r => r === 'SJ' || r === 'BJ');
        if (!hasJokerPair) {
          return { type: 'triple_straight_with_pairs', rank: threes[0], count: total };
        }
      }
    }
  }
  
  return { type: 'invalid' };
}
// #endregion

// #region CELL 3: MOVE VALIDATION
/**
 * Check if a move can beat the previous move
 * @param {Object} currentMove - { type, rank, count }
 * @param {Object} previousMove - { type, rank, count } or null
 * @returns {boolean}
 */
export function isValidMove(currentMove, previousMove) {
  if (!currentMove || currentMove.type === 'invalid') return false;
  
  // First move (no previous move to beat)
  if (!previousMove) return true;
  
  // Rocket beats everything
  if (currentMove.type === 'rocket') return true;
  
  // Bomb beats everything except rocket and larger bomb
  if (currentMove.type === 'bomb') {
    if (previousMove.type === 'rocket') return false;
    if (previousMove.type === 'bomb') {
      return RANK_VALUE[currentMove.rank] > RANK_VALUE[previousMove.rank];
    }
    return true;
  }
  
  // Previous move was rocket - nothing beats it
  if (previousMove.type === 'rocket') return false;
  
  // Previous move was bomb - only rocket or larger bomb beats it
  if (previousMove.type === 'bomb') return false;
  
  // Same type and same count - compare rank
  if (currentMove.type === previousMove.type && currentMove.count === previousMove.count) {
    // For sequences, compare by starting rank
    return RANK_VALUE[currentMove.rank] > RANK_VALUE[previousMove.rank];
  }
  
  return false;
}

/**
 * Validate a play against game rules
 * @param {Array} selectedCards - Cards the player wants to play
 * @param {Object} lastPlay - Last play on table { type, rank, count, cards } or null
 * @returns {Object} { valid: boolean, type, rank, count, error? }
 */
export function validatePlay(selectedCards, lastPlay, hand) {
  if (!selectedCards || selectedCards.length === 0) {
    return { valid: true, type: 'pass' }; // Pass is always valid
  }

  // CODE GUARD (ISSUES.md: Dou Dizhu validatePlay hand check): verify the
  // selected cards are actually a subset of the player's hand. Without this,
  // an online client could fabricate card indices and play cards it does not
  // own. hand is optional so existing local callers keep working, but every
  // call site now passes the actor's hand.
  if (hand) {
    const handCounts = {};
    for (const card of hand) {
      const key = card.rank + ':' + card.suit;
      handCounts[key] = (handCounts[key] || 0) + 1;
    }
    for (const card of selectedCards) {
      const key = card.rank + ':' + card.suit;
      if (!handCounts[key] || handCounts[key] <= 0) {
        return { valid: false, error: '你沒有這張牌' }; // you do not own this card
      }
      handCounts[key]--;
    }
  }

  const currentType = getCardType(selectedCards);
  if (currentType.type === 'invalid') {
    return { valid: false, error: '不合法的牌型' };
  }
  
  if (!lastPlay || lastPlay.type === 'pass') {
    return { valid: true, ...currentType };
  }
  
  if (isValidMove(currentType, lastPlay)) {
    return { valid: true, ...currentType };
  }
  
  return { valid: false, error: '牌型不匹配或大小不够' };
}
// #endregion

// #region CELL 4: BIDDING RULES
/**
 * Bidding state machine
 */
export const BID_VALUES = [1, 2, 3];
export const PASS = 'pass';

/**
 * Determine if bidding should end
 * @param {Array} bidHistory - Array of { playerIndex, bid } where bid is 1/2/3 or 'pass'
 * @returns {Object} { ended: boolean, winnerIndex?, bid? }
 */
export function checkBiddingEnd(bidHistory) {
  // Someone bid 3 - bidding ends immediately (even as the very first bid)
  const lastBid = bidHistory[bidHistory.length - 1];
  if (lastBid && lastBid.bid === 3) {
    return { ended: true, winnerIndex: lastBid.playerIndex, bid: 3 };
  }

  if (bidHistory.length < 3) return { ended: false };
  
  // Two consecutive passes after at least one bid
  const nonPassBids = bidHistory.filter(b => b.bid !== PASS);
  if (nonPassBids.length > 0) {
    const lastTwo = bidHistory.slice(-2);
    if (lastTwo.length === 2 && lastTwo[0].bid === PASS && lastTwo[1].bid === PASS) {
      // Find highest bidder
      const highest = nonPassBids.reduce((max, b) => b.bid > max.bid ? b : max, nonPassBids[0]);
      return { ended: true, winnerIndex: highest.playerIndex, bid: highest.bid };
    }
  }
  
  // All three passed - 廢牌 (misdeal)
  if (bidHistory.length === 3 && bidHistory.every(b => b.bid === PASS)) {
    return { ended: true, winnerIndex: null, bid: 0 }; // misdeal
  }
  
  return { ended: false };
}

/**
 * Get valid bid options for current player
 * @param {Array} bidHistory
 * @returns {Array} Valid bids (1, 2, 3, 'pass')
 */
export function getValidBids(bidHistory) {
  const currentMax = bidHistory.reduce((max, b) => b.bid !== PASS && b.bid > max ? b.bid : max, 0);
  const valid = [];
  for (const bid of BID_VALUES) {
    if (bid > currentMax) valid.push(bid);
  }
  valid.push(PASS);
  return valid;
}
// #endregion

// #region CELL 5: SCORING
/**
 * Calculate score for a finished game
 * @param {Object} params - { bid, landlordWins, bombs, rockets }
 * @returns {number} Score from landlord's perspective (positive = landlord wins)
 */
export function calculateScore({ bid, landlordWins, bombs = 0, rockets = 0 }) {
  let score = bid;
  const multipliers = (getRuleFlag('doudizhu', 'bombsDouble') ? bombs : 0)
    + (getRuleFlag('doudizhu', 'rocketsDouble') ? rockets : 0);
  for (let i = 0; i < multipliers; i++) {
    score *= 2;
  }
  return landlordWins ? score : -score;
}
// #endregion

// #region CELL 6: GAME FLOW HELPERS
/**
 * Determine next player index (0, 1, 2)
 * @param {number} current
 * @returns {number}
 */
export function nextPlayer(current) {
  return (current + 1) % 3;
}

/**
 * Determine if round ends (two consecutive passes after a play)
 * @param {Array} playHistory - Array of { playerIndex, type } where type is 'pass' or card type
 * @returns {boolean}
 */
export function isRoundEnd(playHistory) {
  if (playHistory.length < 3) return false; // Need at least one play + two passes
  const lastTwo = playHistory.slice(-2);
  return lastTwo[0].type === 'pass' && lastTwo[1].type === 'pass';
}

/**
 * Get the winner of the last round (player who made the last non-pass play)
 * @param {Array} playHistory
 * @returns {number|null}
 */
export function getRoundWinner(playHistory) {
  for (let i = playHistory.length - 1; i >= 0; i--) {
    if (playHistory[i].type !== 'pass') {
      return playHistory[i].playerIndex;
    }
  }
  return null;
}
// #endregion