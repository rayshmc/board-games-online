// #region Rule flags configuration
// Centralized rule flags for all games. Allows enabling/disabling rules per
// game, either individually (setRuleFlag) or through a named variant preset
// (setRuleVariant). Presets reset any per-flag overrides.

/** Base (standard) flags for each game. */
const DEFAULT_FLAGS = {
  chess: {
    threefoldRepetition: true,
    fiftyMoveRule: true,
  },
  gomoku: {
    forbiddenMoves: true,
    swap2: true,
  },
  doudizhu: {
    bombsDouble: true,
    rocketsDouble: true,
  },
};

/** Variant presets: only the flags that differ from the standard rules. */
const VARIANTS = {
  chess: {
    standard: {},
    'no-fifty-move': { fiftyMoveRule: false },
  },
  gomoku: {
    standard: {},
    freestyle: { forbiddenMoves: false },
  },
  doudizhu: {
    standard: {},
    'simple-scoring': { bombsDouble: false, rocketsDouble: false },
  },
};

const DEFAULT_VARIANT = 'standard';

/** Current variant name per game. */
const activeVariants = {};

/** Per-flag overrides applied on top of the active variant. */
const flagOverrides = {};

function assertKnownGame(game) {
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_FLAGS, game)) {
    throw new Error(`Unknown game: ${game}`);
  }
}

/**
 * @param {string} game
 * @returns {boolean}
 */
export function isKnownGame(game) {
  return Object.prototype.hasOwnProperty.call(DEFAULT_FLAGS, game);
}

/**
 * List the variant names available for a game.
 * @param {string} game
 * @returns {string[]}
 */
export function listRuleVariants(game) {
  assertKnownGame(game);
  return Object.keys(VARIANTS[game]);
}

/**
 * @param {string} game
 * @returns {string}
 */
export function getRuleVariant(game) {
  assertKnownGame(game);
  return activeVariants[game] || DEFAULT_VARIANT;
}

/**
 * Switch a game to a named variant, clearing per-flag overrides.
 * @param {string} game
 * @param {string} variant
 */
export function setRuleVariant(game, variant) {
  assertKnownGame(game);
  const presets = VARIANTS[game];
  if (!Object.prototype.hasOwnProperty.call(presets, variant)) {
    throw new Error(`Unknown variant for ${game}: ${variant}`);
  }
  activeVariants[game] = variant;
  delete flagOverrides[game];
}

/**
 * Read the effective value of a rule flag.
 * @param {string} game
 * @param {string} flag
 * @returns {boolean}
 */
export function getRuleFlag(game, flag) {
  const defaults = DEFAULT_FLAGS[game];
  if (!defaults) return false;

  const overrides = flagOverrides[game];
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, flag)) {
    return overrides[flag] === true;
  }

  const variant = activeVariants[game] || DEFAULT_VARIANT;
  const preset = VARIANTS[game][variant] || {};
  if (Object.prototype.hasOwnProperty.call(preset, flag)) {
    return preset[flag] === true;
  }

  return defaults[flag] === true;
}

/**
 * Override a single flag for the current variant.
 * @param {string} game
 * @param {string} flag
 * @param {boolean} value
 */
export function setRuleFlag(game, flag, value) {
  assertKnownGame(game);
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_FLAGS[game], flag)) {
    throw new Error(`Unknown rule flag for ${game}: ${flag}`);
  }
  if (!flagOverrides[game]) flagOverrides[game] = {};
  flagOverrides[game][flag] = value === true;
}

/**
 * Restore every game to its standard variant with no overrides.
 */
export function resetRuleFlags() {
  for (const game of Object.keys(DEFAULT_FLAGS)) {
    activeVariants[game] = DEFAULT_VARIANT;
    delete flagOverrides[game];
  }
}

resetRuleFlags();
// #endregion
