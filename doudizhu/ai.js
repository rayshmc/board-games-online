// #region Dou Dizhu AI for PvE
// Heuristic AI for bidding and card playing

import { 
  getCardType, 
  isValidMove, 
  compareCards,
  RANK_VALUE,
  BID_VALUES,
  PASS,
  getValidBids
} from './rules.js';

/**
 * AI difficulty levels
 */
export const AI_DIFFICULTY = {
  EASY: 'easy',
  MEDIUM: 'medium',
  HARD: 'hard'
};

/**
 * Evaluate hand strength for bidding
 * @param {Array} hand - Array of cards
 * @returns {number} Strength score (0-100)
 */
export function evaluateHandStrength(hand) {
  if (!hand || hand.length === 0) return 0;
  
  let score = 0;
  const counts = {};
  for (const card of hand) {
    counts[card.rank] = (counts[card.rank] || 0) + 1;
  }
  
  // Count bombs and rockets
  let bombs = 0;
  let hasSJ = false, hasBJ = false;
  
  for (const [rank, count] of Object.entries(counts)) {
    if (count === 4) bombs++;
    if (rank === 'SJ') hasSJ = true;
    if (rank === 'BJ') hasBJ = true;
    
    // High cards
    if (RANK_VALUE[rank] >= RANK_VALUE['A']) score += count * 3;
    else if (RANK_VALUE[rank] >= RANK_VALUE['K']) score += count * 2;
    else if (RANK_VALUE[rank] >= RANK_VALUE['10']) score += count;
  }
  
  // Rocket
  if (hasSJ && hasBJ) score += 20;
  
  // Bombs
  score += bombs * 15;
  
  // Pairs and threes
  for (const count of Object.values(counts)) {
    if (count === 3) score += 5;
    else if (count === 2) score += 2;
  }
  
  // Potential sequences
  const ranks = Object.keys(counts).filter(r => RANK_VALUE[r] < RANK_VALUE['2']);
  if (ranks.length >= 5) {
    ranks.sort((a, b) => RANK_VALUE[a] - RANK_VALUE[b]);
    let consec = 1;
    for (let i = 1; i < ranks.length; i++) {
      if (RANK_VALUE[ranks[i]] - RANK_VALUE[ranks[i-1]] === 1) {
        consec++;
      } else {
        consec = 1;
      }
      if (consec >= 5) score += 8;
    }
  }
  
  return Math.min(100, score);
}

/**
 * Decide bid based on hand strength and difficulty
 * @param {Array} hand - AI's hand
 * @param {Array} bidHistory - Previous bids
 * @param {string} difficulty - AI difficulty
 * @returns {number|'pass'} Bid value or 'pass'
 */
export function decideBid(hand, bidHistory, difficulty = AI_DIFFICULTY.MEDIUM) {
  const strength = evaluateHandStrength(hand);
  const validBids = getValidBids(bidHistory);
  const currentMax = bidHistory.reduce((max, b) => b.bid !== PASS && b.bid > max ? b.bid : max, 0);
  
  // Easy: random but weighted
  if (difficulty === AI_DIFFICULTY.EASY) {
    const bidThreshold = 30;
    if (strength < bidThreshold) return PASS;
    const possibleBids = validBids.filter(b => b !== PASS);
    if (possibleBids.length === 0) return PASS;
    return possibleBids[Math.floor(Math.random() * possibleBids.length)];
  }
  
  // Medium: bid based on strength
  if (difficulty === AI_DIFFICULTY.MEDIUM) {
    if (strength < 25) return PASS;
    if (strength < 45) {
      return validBids.includes(1) ? 1 : PASS;
    }
    if (strength < 65) {
      return validBids.includes(2) ? 2 : (validBids.includes(1) ? 1 : PASS);
    }
    return validBids.includes(3) ? 3 : (validBids.includes(2) ? 2 : (validBids.includes(1) ? 1 : PASS));
  }
  
  // Hard: more aggressive, considers position
  if (difficulty === AI_DIFFICULTY.HARD) {
    // If first to bid, be more conservative
    const isFirstBid = bidHistory.length === 0;
    const threshold = isFirstBid ? 30 : 20;
    
    if (strength < threshold) return PASS;
    if (strength < 50) return validBids.includes(1) ? 1 : PASS;
    if (strength < 70) return validBids.includes(2) ? 2 : (validBids.includes(1) ? 1 : PASS);
    return validBids.includes(3) ? 3 : (validBids.includes(2) ? 2 : PASS);
  }
  
  return PASS;
}

/**
 * Find all valid plays from hand that can beat the target
 * @param {Array} hand - Available cards
 * @param {Object} targetMove - Move to beat { type, rank, count } or null
 * @param {string} difficulty - AI difficulty (optional, for optimization)
 * @returns {Array} Array of valid card combinations
 */
export function findValidPlays(hand, targetMove, difficulty) {
  const plays = [];
  if (!hand || hand.length === 0) return plays;
  const n = hand.length;
  
  // For Easy difficulty, use a simplified search that finds fewer plays faster
  const maxPlays = difficulty === 'easy' ? 10 : Infinity;
  
  // Group cards by rank
  const byRank = {};
  for (let i = 0; i < n; i++) {
    const rank = hand[i].rank;
    if (!byRank[rank]) byRank[rank] = [];
    byRank[rank].push({ card: hand[i], index: i });
  }
  
  const ranks = Object.keys(byRank).sort((a, b) => RANK_VALUE[a] - RANK_VALUE[b]);
  // Ranks eligible for straights (2 and jokers cannot be part of a sequence).
  const seqRanks = ranks.filter(r => RANK_VALUE[r] < RANK_VALUE['2']);
  
  // Helper: add play if valid
  function tryAdd(cards, indices) {
    const type = getCardType(cards);
    if (type.type === 'invalid') return;
    if (!targetMove || isValidMove(type, targetMove)) {
      plays.push({ cards, indices, type });
    }
  }
  
  // Early exit helper: if we have enough plays and no target, we can stop
  const shouldContinue = () => plays.length < maxPlays;
  
  // Singles - only if we need to beat a single or no target
  if (shouldContinue() && (!targetMove || targetMove.type === 'single' || targetMove.type === 'pass')) {
    for (const rank of ranks) {
      // Only need the lowest card of each rank to beat target
      const card = byRank[rank][0];
      if (targetMove && targetMove.type === 'single') {
        if (RANK_VALUE[rank] <= RANK_VALUE[targetMove.rank]) continue;
      }
      tryAdd([card.card], [card.index]);
      if (!shouldContinue()) return plays;
    }
  }
  
  // Pairs
  if (shouldContinue() && (!targetMove || targetMove.type === 'pair')) {
    for (const rank of ranks) {
      if (byRank[rank].length >= 2) {
        if (targetMove && targetMove.type === 'pair') {
          if (RANK_VALUE[rank] <= RANK_VALUE[targetMove.rank]) continue;
        }
        const cards = byRank[rank].slice(0, 2).map(x => x.card);
        const indices = byRank[rank].slice(0, 2).map(x => x.index);
        tryAdd(cards, indices);
        if (!shouldContinue()) return plays;
      }
    }
  }
  
  // Threes
  if (shouldContinue() && (!targetMove || targetMove.type === 'three')) {
    for (const rank of ranks) {
      if (byRank[rank].length >= 3) {
        if (targetMove && targetMove.type === 'three') {
          if (RANK_VALUE[rank] <= RANK_VALUE[targetMove.rank]) continue;
        }
        const cards = byRank[rank].slice(0, 3).map(x => x.card);
        const indices = byRank[rank].slice(0, 3).map(x => x.index);
        tryAdd(cards, indices);
        if (!shouldContinue()) return plays;
      }
    }
  }
  
  // Bombs - only if we can beat target or no target
  if (shouldContinue() && (!targetMove || targetMove.type === 'bomb' || targetMove.type !== 'rocket')) {
    for (const rank of ranks) {
      if (byRank[rank].length === 4) {
        if (targetMove && targetMove.type === 'bomb') {
          if (RANK_VALUE[rank] <= RANK_VALUE[targetMove.rank]) continue;
        }
        const cards = byRank[rank].map(x => x.card);
        const indices = byRank[rank].map(x => x.index);
        tryAdd(cards, indices);
        if (!shouldContinue()) return plays;
      }
    }
  }
  
  // Rocket
  if (shouldContinue() && (!targetMove || targetMove.type !== 'rocket')) {
    if (byRank['SJ'] && byRank['BJ']) {
      const cards = [byRank['SJ'][0].card, byRank['BJ'][0].card];
      const indices = [byRank['SJ'][0].index, byRank['BJ'][0].index];
      tryAdd(cards, indices);
      if (!shouldContinue()) return plays;
    }
  }
  
  // Three with one
  if (shouldContinue() && (!targetMove || targetMove.type === 'three_with_one')) {
    for (const rank of ranks) {
      if (byRank[rank].length >= 3) {
        if (targetMove && targetMove.type === 'three_with_one') {
          if (RANK_VALUE[rank] <= RANK_VALUE[targetMove.rank]) continue;
        }
        const threeCards = byRank[rank].slice(0, 3);
        for (const kickerRank of ranks) {
          if (kickerRank === rank) continue;
          if (byRank[kickerRank].length >= 1) {
            const cards = [...threeCards.map(x => x.card), byRank[kickerRank][0].card];
            const indices = [...threeCards.map(x => x.index), byRank[kickerRank][0].index];
            tryAdd(cards, indices);
            if (!shouldContinue()) return plays;
          }
        }
      }
    }
  }
  
  // Three with pair
  if (shouldContinue() && (!targetMove || targetMove.type === 'three_with_pair')) {
    for (const rank of ranks) {
      if (byRank[rank].length >= 3) {
        if (targetMove && targetMove.type === 'three_with_pair') {
          if (RANK_VALUE[rank] <= RANK_VALUE[targetMove.rank]) continue;
        }
        const threeCards = byRank[rank].slice(0, 3);
        for (const pairRank of ranks) {
          if (pairRank === rank) continue;
          if (byRank[pairRank].length >= 2) {
            if (targetMove && targetMove.type === 'three_with_pair') {
              if (RANK_VALUE[rank] <= RANK_VALUE[targetMove.rank]) continue;
            }
            const cards = [...threeCards.map(x => x.card), ...byRank[pairRank].slice(0, 2).map(x => x.card)];
            const indices = [...threeCards.map(x => x.index), ...byRank[pairRank].slice(0, 2).map(x => x.index)];
            tryAdd(cards, indices);
            if (!shouldContinue()) return plays;
          }
        }
      }
    }
  }
  
  // Sequences (straight, double straight, triple straight)
  if (shouldContinue() && (!targetMove || ['straight', 'double_straight', 'triple_straight'].includes(targetMove.type))) {
    
    // Straight (5+ singles) - use sliding window for efficiency
    if (!targetMove || targetMove.type === 'straight') {
      for (let len = 5; len <= seqRanks.length; len++) {
        // Early pruning: if target is straight, only check sequences that can beat it
        const minStartRank = targetMove && targetMove.type === 'straight' ? targetMove.rank : seqRanks[0];
        let startIdx = seqRanks.indexOf(minStartRank);
        if (startIdx === -1) startIdx = 0;
        
        for (let i = Math.max(0, startIdx - 1); i <= seqRanks.length - len; i++) {
          const seq = seqRanks.slice(i, i + len);
          if (seq.every((r, idx) => idx === 0 || RANK_VALUE[r] - RANK_VALUE[seq[idx-1]] === 1)) {
            const cards = seq.map(r => byRank[r][0].card);
            const indices = seq.map(r => byRank[r][0].index);
            tryAdd(cards, indices);
            if (!shouldContinue()) return plays;
          }
        }
      }
    }
    
    // Double straight (3+ pairs)
    if (shouldContinue() && (!targetMove || targetMove.type === 'double_straight')) {
      for (let len = 3; len <= seqRanks.length; len++) {
        for (let i = 0; i <= seqRanks.length - len; i++) {
          const seq = seqRanks.slice(i, i + len);
          if (seq.every(r => byRank[r].length >= 2) &&
              seq.every((r, idx) => idx === 0 || RANK_VALUE[r] - RANK_VALUE[seq[idx-1]] === 1)) {
            const cards = seq.flatMap(r => byRank[r].slice(0, 2).map(x => x.card));
            const indices = seq.flatMap(r => byRank[r].slice(0, 2).map(x => x.index));
            tryAdd(cards, indices);
            if (!shouldContinue()) return plays;
          }
        }
      }
    }
    
    // Triple straight (2+ threes)
    if (shouldContinue() && (!targetMove || targetMove.type === 'triple_straight')) {
      for (let len = 2; len <= seqRanks.length; len++) {
        for (let i = 0; i <= seqRanks.length - len; i++) {
          const seq = seqRanks.slice(i, i + len);
          if (seq.every(r => byRank[r].length >= 3) &&
              seq.every((r, idx) => idx === 0 || RANK_VALUE[r] - RANK_VALUE[seq[idx-1]] === 1)) {
            const cards = seq.flatMap(r => byRank[r].slice(0, 3).map(x => x.card));
            const indices = seq.flatMap(r => byRank[r].slice(0, 3).map(x => x.index));
            tryAdd(cards, indices);
            if (!shouldContinue()) return plays;
          }
        }
      }
    }
  }
  
  // Four with two singles/pairs (simplified)
  if (shouldContinue() && (
    !targetMove || 
    targetMove.type === 'four_with_two_singles' || 
    targetMove.type === 'four_with_two_pairs' ||
    targetMove.type === 'single' ||
    targetMove.type === 'pair' ||
    targetMove.type === 'three' ||
    targetMove.type === 'three_with_one' ||
    targetMove.type === 'three_with_pair'
  )) {
    for (const rank of ranks) {
      if (byRank[rank].length === 4) {
        if (targetMove && targetMove.type === 'four_with_two_singles') {
          if (RANK_VALUE[rank] <= RANK_VALUE[targetMove.rank]) continue;
        }
        if (targetMove && targetMove.type === 'four_with_two_pairs') {
          if (RANK_VALUE[rank] <= RANK_VALUE[targetMove.rank]) continue;
        }
        const fourCards = byRank[rank].map(x => x.card);
        const fourIndices = byRank[rank].map(x => x.index);
        
        // Find two singles
        const otherSingles = ranks.filter(r => r !== rank && byRank[r].length >= 1);
        if (otherSingles.length >= 2) {
          const cards = [...fourCards, byRank[otherSingles[0]][0].card, byRank[otherSingles[1]][0].card];
          const indices = [...fourIndices, byRank[otherSingles[0]][0].index, byRank[otherSingles[1]][0].index];
          tryAdd(cards, indices);
          if (!shouldContinue()) return plays;
        }
        
        // Find two pairs
        const otherPairs = ranks.filter(r => r !== rank && byRank[r].length >= 2);
        if (otherPairs.length >= 2) {
          const cards = [...fourCards, ...byRank[otherPairs[0]].slice(0, 2).map(x => x.card), ...byRank[otherPairs[1]].slice(0, 2).map(x => x.card)];
          const indices = [...fourIndices, ...byRank[otherPairs[0]].slice(0, 2).map(x => x.index), ...byRank[otherPairs[1]].slice(0, 2).map(x => x.index)];
          tryAdd(cards, indices);
          if (!shouldContinue()) return plays;
        }
      }
    }
  }
  
  // Three with ones straight (triple_straight_with_ones)
  // Format: AAA BBB + x y (where x,y are different from AAA/BBB and each other)
  // For n consecutive triples, need n single kickers
  if (shouldContinue() && (!targetMove || targetMove.type === 'triple_straight_with_ones' ||
    targetMove.type === 'single' || targetMove.type === 'pair' ||
    targetMove.type === 'three' || targetMove.type === 'three_with_one' ||
    targetMove.type === 'three_with_pair')) {
    if (!targetMove || targetMove.type === 'triple_straight_with_ones') {
      // Need at least 2 consecutive triples + same number of kickers
      // For n consecutive triples, need n single kickers
      if (seqRanks.length >= 2) {
        for (let len = 2; len <= seqRanks.length; len++) {
          for (let i = 0; i <= seqRanks.length - len; i++) {
            const seq = seqRanks.slice(i, i + len);
            if (seq.every(r => byRank[r].length >= 3) &&
                seq.every((r, idx) => idx === 0 || RANK_VALUE[r] - RANK_VALUE[seq[idx-1]] === 1)) {
              // Check if we have enough kickers (non-triple ranks with at least 1 card)
              const tripleRanks = seq;
              const availableKickers = ranks.filter(r => !tripleRanks.includes(r) && byRank[r].length >= 1);
              if (availableKickers.length >= len) {
                // Use the first 'len' available kickers
                const kickers = availableKickers.slice(0, len);
                const cards = seq.flatMap(r => byRank[r].slice(0, 3).map(x => x.card))
                  .concat(kickers.map(r => byRank[r][0].card));
                const indices = seq.flatMap(r => byRank[r].slice(0, 3).map(x => x.index))
                  .concat(kickers.map(r => byRank[r][0].index));
                tryAdd(cards, indices);
                if (!shouldContinue()) return plays;
              }
            }
          }
        }
      }
    }
  }
  
  // Three with pairs straight (triple_straight_with_pairs)
  // Format: AAA BBB + xx yy (where xx, yy are pairs)
  // For n consecutive triples, need n pair kickers
  if (shouldContinue() && (!targetMove || targetMove.type === 'triple_straight_with_pairs' ||
    targetMove.type === 'single' || targetMove.type === 'pair' ||
    targetMove.type === 'three' || targetMove.type === 'three_with_one' ||
    targetMove.type === 'three_with_pair' || targetMove.type === 'four_with_two_singles')) {
    if (!targetMove || targetMove.type === 'triple_straight_with_pairs') {
      // Format: AAA BBB + xx yy (where xx, yy are pairs)
      // For n consecutive triples, need n pair kickers
      if (seqRanks.length >= 2) {
        for (let len = 2; len <= seqRanks.length; len++) {
          for (let i = 0; i <= seqRanks.length - len; i++) {
            const seq = seqRanks.slice(i, i + len);
            if (seq.every(r => byRank[r].length >= 3) &&
                seq.every((r, idx) => idx === 0 || RANK_VALUE[r] - RANK_VALUE[seq[idx-1]] === 1)) {
              // Check if we have enough pair kickers (ranks with 2+ cards, not in triple seq)
              const tripleRanks = seq;
              const availablePairKickers = ranks.filter(r => !tripleRanks.includes(r) && byRank[r].length >= 2);
              if (availablePairKickers.length >= len) {
                const kickers = availablePairKickers.slice(0, len);
                const cards = seq.flatMap(r => byRank[r].slice(0, 3).map(x => x.card))
                  .concat(kickers.flatMap(r => byRank[r].slice(0, 2).map(x => x.card)));
                const indices = seq.flatMap(r => byRank[r].slice(0, 3).map(x => x.index))
                  .concat(kickers.flatMap(r => byRank[r].slice(0, 2).map(x => x.index)));
                tryAdd(cards, indices);
                if (!shouldContinue()) return plays;
              }
            }
          }
        }
      }
    }
  }
  
  return plays;
}

/**
 * Choose best play from valid plays, with difficulty-aware strategy.
 * @param {Array} plays - Valid plays from findValidPlays
 * @param {Array} hand - Full hand
 * @param {Object} targetMove - Move to beat (null when leading)
 * @param {string} difficulty - AI difficulty
 * @param {Object} [aiContext] - Public context: { isLandlord, playerIndex, landlordIndex, playedCards, handSize, opponentHandSizes }
 * @returns {Object|null} Best play or null (pass)
 */
function chooseBestPlay(plays, hand, targetMove, difficulty, aiContext = {}) {
  if (plays.length === 0) return null;
  
  const {
    isLandlord = false,
    playerIndex,
    landlordIndex,
    playedCards = [],
    handSize = hand.length,
    opponentHandSizes = []
  } = aiContext;
  
  // Separate bombs/rockets from regular plays
  const bombs = plays.filter(p => p.type.type === 'bomb');
  const rockets = plays.filter(p => p.type.type === 'rocket');
  const nonBomb = plays.filter(p => p.type.type !== 'bomb' && p.type.type !== 'rocket');
  
  const hard = difficulty === AI_DIFFICULTY.HARD;
  // Count only public plays and our own hand, never hidden opponent cards.
  const remaining = hard ? estimateRemainingCards([...playedCards, ...hand]) : null;
  const safeSingle = rank => !Object.entries(remaining).some(([other, count]) =>
    count > 0 && RANK_VALUE[other] > RANK_VALUE[rank]
  );
  const opponentNearFinish = opponentHandSizes.some((size, index) =>
    size === 1 && index !== playerIndex && (isLandlord || index === landlordIndex)
  );
  const mustCoverTeammate = hard && targetMove?.type === 'single' &&
    Number.isInteger(playerIndex) && (playerIndex + 1) % 3 === landlordIndex &&
    opponentHandSizes[landlordIndex] === 1 && !safeSingle(targetMove.rank);
  if (difficulty !== AI_DIFFICULTY.EASY) {
    const goOut = plays.find(p => p.cards.length === handSize);
    if (goOut) return goOut;
    // Leave teammates in control unless finishing or covering an imminent landlord win.
    if (targetMove && !isLandlord && Number.isInteger(landlordIndex) &&
        Number.isInteger(targetMove.playerIndex) && targetMove.playerIndex !== landlordIndex &&
        targetMove.playerIndex !== playerIndex && !mustCoverTeammate) return null;
  }

  const counts = {};
  for (const card of hand) counts[card.rank] = (counts[card.rank] || 0) + 1;
  if (hard) {
    const leavesFinish = play => getCardType(hand.filter((_, i) => !play.indices.includes(i))).type !== 'invalid';
    // A rocket guarantees the next lead. Keep a hand of bombs intact, weakest first.
    if (rockets.length && leavesFinish(rockets[0])) return rockets[0];
    if (bombs.length && Object.values(counts).every(count => count === 4)) return bombs[0];
    if (opponentNearFinish) {
      const setup = bombs.find(leavesFinish);
      if (setup) return setup;
    }
  }
  const disruption = play => {
    const used = {};
    for (const card of play.cards) used[card.rank] = (used[card.rank] || 0) + 1;
    let penalty = 0;
    for (const [rank, count] of Object.entries(used)) {
      if (count < counts[rank]) {
        penalty += counts[rank] === 4 ? 12 : (counts[rank] === 3 ? 2 : 1);
      }
    }
    if (counts.SJ && counts.BJ && Boolean(used.SJ) !== Boolean(used.BJ)) penalty += 12;
    return penalty;
  };

  const blockingSingle = candidates => {
    const singles = candidates.filter(p => p.type.type === 'single');
    const unbeatable = singles.filter(p => safeSingle(p.type.rank));
    // Preserve higher controls if a lower single is already unbeatable.
    return unbeatable.sort((a, b) => RANK_VALUE[a.type.rank] - RANK_VALUE[b.type.rank])[0] ||
      singles.sort((a, b) => RANK_VALUE[b.type.rank] - RANK_VALUE[a.type.rank])[0];
  };
  
  // --- Leading (no target to beat, or after a pass) ---
  if (!targetMove || targetMove.type === 'pass') {
    if (difficulty === AI_DIFFICULTY.EASY) {
      // Easy: pick a random valid play (suboptimal, misses tempo)
      return plays[Math.floor(Math.random() * plays.length)];
    }
    
    // Medium & Hard: prefer playing combinations over singles when leading,
    // so the AI sheds cards faster instead of leading with almost only
    // single cards. Save remaining bombs and rockets for defense.
    const candidates = [...plays].filter(
      p => p.type.type !== 'bomb' && p.type.type !== 'rocket'
    );
    if (candidates.length === 0) {
      // Only bombs/rockets available; play the smallest.
      candidates.push(...plays);
    }
    // Shed whole combinations without peeling cards out of bombs or rockets.
    candidates.sort((a, b) => {
      const scoreDiff = (b.cards.length - disruption(b)) - (a.cards.length - disruption(a));
      if (scoreDiff !== 0) return scoreDiff;
      return RANK_VALUE[a.type.rank || '3'] - RANK_VALUE[b.type.rank || '3'];
    });
    const chosen = candidates[0];
    if (hard && opponentNearFinish && chosen.type.type === 'single') {
      return blockingSingle(candidates);
    }
    return chosen;
  }
  
  // --- There is a target to beat ---
  // Let the bomb/rocket policy decide whether to spend a protected group or pass.
  const beaters = nonBomb.filter(p => p.type.type !== 'pass' && (!hard || !p.cards.some(({ rank }) =>
    counts[rank] === 4 || (counts.SJ && counts.BJ && (rank === 'SJ' || rank === 'BJ'))
  )));
  
  if (difficulty === AI_DIFFICULTY.EASY) {
    // Easy: 35% chance to pass even when able to beat (missed opportunity)
    if (Math.random() < 0.35) return null;
    // Pick a random beater instead of the smallest (suboptimal card use)
    if (beaters.length > 0) {
      return beaters[Math.floor(Math.random() * beaters.length)];
    }
  }
  
  // Medium & Hard: prefer the smallest non-bomb beater (conserves cards)
  if (beaters.length > 0) {
    if (hard && opponentNearFinish && targetMove.type === 'single') {
      return blockingSingle(beaters);
    }
    beaters.sort((a, b) => {
      const damageDiff = disruption(a) - disruption(b);
      if (damageDiff !== 0) return damageDiff;
      const lenDiff = a.cards.length - b.cards.length;
      if (lenDiff !== 0) return lenDiff;
      return RANK_VALUE[a.type.rank || '3'] - RANK_VALUE[b.type.rank || '3'];
    });
    return beaters[0];
  }
  
  // --- Bombs ---
  const bombBeaters = bombs.filter(b => {
    // A bomb beats any non-bomb target regardless of rank; only bomb-vs-bomb compares rank.
    if (targetMove.type === 'bomb') {
      return RANK_VALUE[b.type.rank || '3'] > RANK_VALUE[targetMove.rank || '3'];
    }
    return true;
  });
  
  if (bombBeaters.length > 0) {
    // Hard: conserve bombs in mid-game; only spend on significant targets
    if (hard && handSize > 5 && !opponentNearFinish) {
      const tRank = targetMove.rank || '3';
      const significant = targetMove.type === 'bomb' || targetMove.type === 'rocket' ||
                          RANK_VALUE[tRank] >= RANK_VALUE['A'];
      if (!significant) return null; // pass and save the bomb for later
    }
    bombBeaters.sort((a, b) => {
      return RANK_VALUE[a.type.rank || '3'] - RANK_VALUE[b.type.rank || '3'];
    });
    return bombBeaters[0];
  }
  
  // --- Rocket ---
  if (rockets.length > 0) {
    // Hard: rocket only when necessary (target is bomb/rocket) or in endgame
    if (hard && handSize > 3 && !opponentNearFinish) {
      if (targetMove.type !== 'bomb' && targetMove.type !== 'rocket') return null;
    }
    return rockets[0];
  }
  
  // Cannot beat target, pass
  return null;
}

/**
 * AI decides what to play
 * @param {Array} hand - AI's current hand
 * @param {Object} lastPlay - Last play on table { type, rank, count, cards, playerIndex } or null
 * @param {string} difficulty - AI difficulty
 * @param {Object} [aiContext] - Public context: { isLandlord, playerIndex, landlordIndex, playedCards, handSize, opponentHandSizes }
 * @returns {{ move: Array|null, stats: { nodes: number, depthReached: number, elapsedMs: number, nodesPerSec: number } }} Chosen play plus search stats
 */
export function getAIPlayWithStats(hand, lastPlay, difficulty = AI_DIFFICULTY.MEDIUM, aiContext = {}) {
  const startedAt = Date.now();
  if (!hand || hand.length === 0) {
    return {
      move: null,
      stats: { nodes: 0, depthReached: 0, elapsedMs: Date.now() - startedAt, nodesPerSec: 0 }
    };
  }

  // Convert lastPlay to targetMove format
  const targetMove = lastPlay && lastPlay.type !== 'pass' ? {
    type: lastPlay.type,
    rank: lastPlay.rank,
    count: lastPlay.count,
    playerIndex: lastPlay.playerIndex
  } : null;

  // Build played-cards list for card counting (Hard AI)
  let playedCards = [];
  if (difficulty === AI_DIFFICULTY.HARD && aiContext.playedCards) {
    playedCards = aiContext.playedCards
      .filter(p => p && Array.isArray(p.cards))
      .map(p => p.cards)
      .flat();
  }

  // Pass difficulty to findValidPlays for optimization (Easy uses limited search)
  const validPlays = findValidPlays(hand, targetMove, difficulty);
  const bestPlay = chooseBestPlay(validPlays, hand, targetMove, difficulty, {
    ...aiContext,
    playedCards,
    handSize: hand.length
  });
  const elapsedMs = Date.now() - startedAt;
  const nodes = validPlays.length;

  return {
    move: bestPlay ? bestPlay.indices : null,
    stats: {
      nodes,
      depthReached: 1,
      elapsedMs,
      nodesPerSec: elapsedMs > 0 ? nodes / (elapsedMs / 1000) : 0
    }
  };
}

/**
 * @param {Array} hand
 * @param {Object|null} lastPlay
 * @param {string} [difficulty]
 * @param {Object} [aiContext] - Optional context passed through to getAIPlayWithStats
 * @returns {Array|null} Cards to play (indices into hand), or null for pass
 */
export function getAIPlay(hand, lastPlay, difficulty = AI_DIFFICULTY.MEDIUM, aiContext = {}) {
  return getAIPlayWithStats(hand, lastPlay, difficulty, aiContext).move;
}

/**
 * AI decides bid
 * @param {Array} hand - AI's hand
 * @param {Array} bidHistory - Previous bids
 * @param {string} difficulty - AI difficulty
 * @returns {number|'pass'} Bid value
 */
export function getAIBid(hand, bidHistory, difficulty = AI_DIFFICULTY.MEDIUM) {
  return decideBid(hand, bidHistory, difficulty);
}

/**
 * Estimate remaining cards for card counting (hard AI)
 * @param {Array} knownCards - Cards that have been played or are in hand
 * @returns {Object} Remaining card counts by rank
 */
export function estimateRemainingCards(knownCards) {
  const remaining = {};
  for (const rank of ['3','4','5','6','7','8','9','10','J','Q','K','A','2']) {
    remaining[rank] = 4;
  }
  remaining['SJ'] = 1;
  remaining['BJ'] = 1;
  
  for (const card of knownCards) {
    if (remaining[card.rank] !== undefined) {
      remaining[card.rank] = Math.max(0, remaining[card.rank] - 1);
    }
  }
  
  return remaining;
}
// #endregion
