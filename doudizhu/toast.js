// #region Dou Dizhu Toast Notification
// Non-blocking toast with unique ID to avoid conflicts with other games

let toastHost = null;
let toastTimer = null;
const TOAST_ID = 'doudizhu-toast';

/**
 * Show a toast message
 * @param {string} message
 * @param {number} durationMs
 */
export function showToast(message, durationMs = 2600) {
  if (!toastHost) {
    toastHost = document.createElement('div');
    toastHost.id = TOAST_ID;
    toastHost.className = 'game-toast';
    document.body.appendChild(toastHost);
  }
  toastHost.textContent = message;
  toastHost.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastHost.classList.remove('show'), durationMs);
}

/**
 * Clear the toast immediately (e.g., on game teardown or mode switch)
 */
export function clearToast() {
  if (toastHost) {
    toastHost.classList.remove('show');
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
  }
}

// #endregion