// #region Shared non-blocking toast for short feedback messages
// Avoids stacking blocking window.alert() dialogs on top of confirmation boxes,
// which is jarring during a live game.
/** @type {ReturnType<typeof setTimeout> | null} */
let toastTimer = null;

export function showToast(message, durationMs = 2600) {
  let host = document.getElementById('game-toast');
  if (!host) {
    host = document.createElement('div');
    host.id = 'game-toast';
    host.className = 'game-toast';
    document.body.appendChild(host);
  }
  host.textContent = message;
  host.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => host.classList.remove('show'), durationMs);
}
// #endregion
