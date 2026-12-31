// TYPE-DEBT: pre-existing checkJs errors (config/{}-typing, DOM casts) - tracked for cleanup; do not add new untyped code here.
// @ts-nocheck
/**
 * Centralized error boundary for all game modules.
 *
 * Provides:
 *   - handleGameError / hideGameErrorMessage  : direct error UI + logging
 *   - withGameErrorBoundary                   : wrapper that catches sync/async errors
 *   - installGlobalErrorHandlers              : window error / unhandled rejection handlers
 */

const DEFAULT_MESSAGE = '遊戲發生錯誤，請重新開始';
let activeGame = 'game';

/** Show (or create) the in-page error banner. */
function showErrorBanner(message, context) {
  if (typeof document === 'undefined') return;
  let banner = document.getElementById('game-error-banner');
  if (!banner && document.body) {
    banner = document.createElement('div');
    banner.id = 'game-error-banner';
    banner.className = 'game-error-banner hidden';
    banner.setAttribute('role', 'alert');
    banner.setAttribute('aria-live', 'assertive');
    document.body.appendChild(banner);
  }
  if (banner) {
    banner.textContent = context ? `${message} (${context})` : message;
    banner.classList.remove('hidden');
  }
}

/** Hide the in-page error banner. */
export function hideGameErrorMessage() {
  if (typeof document === 'undefined') return;
  const banner = document.getElementById('game-error-banner');
  if (banner) banner.classList.add('hidden');
}

/**
 * Log an error and show the UI banner.
 * @param {Error|any} error
 * @param {string} context
 * @param {object} [opts] - { onError, showUI, message }
 * @returns {string} the error message
 */
export function handleGameError(error, context, opts = {}) {
  const game = context ? String(context).split(':')[0].trim() : activeGame;
  activeGame = game;
  const message = error instanceof Error ? error.message : String(error);
  const onError =
    typeof opts.onError === 'function' ? opts.onError : (err, ctx) => console.error(`[game-error-boundary] ${ctx}:`, err);

  try {
    onError(error, context);
  } catch (loggerErr) {
    console.error('[game-error-boundary] error logger failed:', loggerErr);
  }

  if (opts.showUI !== false) {
    showErrorBanner(opts.message || DEFAULT_MESSAGE, context);
  }

  return message;
}

/**
 * Wrap an async (or sync) function so its errors are caught, logged, and
 * surfaced via the error banner. Returns a function that always returns a
 * promise and resolves to `fallback` (undefined by default) on error.
 * @param {string} gameType
 * @param {Function} fn
 * @param {object} [opts] - { onError, context, showUI, fallback }
 */
export function withGameErrorBoundary(gameType, fn, opts = {}) {
  const context = opts.context || `${gameType}:${fn.name || 'run'}`;
  const onError = typeof opts.onError === 'function' ? opts.onError : () => {};
  return async (...args) => {
    try {
      return await fn(...args);
    } catch (error) {
      handleGameError(error, context, { onError, showUI: opts.showUI });
      return opts.fallback;
    }
  };
}

/**
 * Install global window error / unhandled rejection handlers.
 * @param {object} [opts] - { targetWindow, onError }
 * @returns {Function} uninstall - removes the listeners
 */
export function installGlobalErrorHandlers(opts = {}) {
  const target = opts.targetWindow || (typeof window !== 'undefined' ? window : null);
  if (!target || typeof target.addEventListener !== 'function') {
    return () => {};
  }

  const onError = typeof opts.onError === 'function' ? opts.onError : () => {};

  const onWindowError = (event) => {
    handleGameError(event?.error || event?.message || 'Uncaught error', 'window.error', { onError });
  };
  const onUnhandledRejection = (event) => {
    handleGameError(event?.reason || 'Unhandled rejection', 'unhandledrejection', { onError });
  };

  target.addEventListener('error', onWindowError);
  target.addEventListener('unhandledrejection', onUnhandledRejection);

  return () => {
    if (typeof target.removeEventListener === 'function') {
      target.removeEventListener('error', onWindowError);
      target.removeEventListener('unhandledrejection', onUnhandledRejection);
    }
  };
}
