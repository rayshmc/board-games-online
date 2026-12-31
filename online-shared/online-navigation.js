// #region View navigation helpers for the online modules (parameterized)
// main.js exposes these on window once it has evaluated. Using the synchronous
// hooks makes view switching reliable and never fails silently; only fall back
// to a dynamic import (with a logged error) if the hooks are not present yet.

export function createNavigationModule(config) {
  const { showRoomRouteHook, returnToOnlineLobbyHook, showOnlineLobbyHook, showModeMenuHook } = config;

  function navigate(hookName, fallbackExportName) {
    const hook = /** @type {any} */ (window[hookName]);
    if (typeof hook === 'function') {
      hook();
      return;
    }
    import('../main.js')
      .then(m => {
        if (m && typeof m[fallbackExportName] === 'function') {
          m[fallbackExportName]();
        } else {
          console.error(`Navigation failed: ${hookName} or ${fallbackExportName} not found`);
        }
      })
      .catch(err => console.error(`Navigation failed (${hookName}):`, err));
  }

  function goToRoomView() {
    navigate(showRoomRouteHook, 'showRoomRoute');
  }

  function goToOnlineLobby() {
    navigate(returnToOnlineLobbyHook, 'returnToOnlineLobby');
  }

  function goToModeMenu() {
    navigate(showModeMenuHook, 'showModeMenu');
  }

  return { goToRoomView, goToOnlineLobby, goToModeMenu };
}
// #endregion