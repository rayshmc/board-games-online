// #region View navigation helpers for the online Gomoku modules
// Mirrors chinese-chess/online-navigation.js - main.js exposes these on window
// once it has evaluated. Using the synchronous hooks makes view switching
// reliable and never fails silently; only fall back to a dynamic import (with a
// logged error) if the hooks are not present yet.
export function navigate(hookName, fallbackExportName) {
  const hook = window[hookName];
  if (typeof hook === 'function') {
    hook();
    return;
  }
  import('../main.js')
    .then(m => {
      if (m && typeof m[fallbackExportName] === 'function') {
        m[fallbackExportName]();
      } else {
        console.error(`導覽失敗：找不到 ${hookName} 或 ${fallbackExportName}`);
      }
    })
    .catch(err => console.error(`導覽失敗 (${hookName})：`, err));
}

export function goToRoomView() {
  navigate('__showRoomRoute', 'showRoomRoute');
}

export function goToOnlineLobby() {
  navigate('__returnToOnlineLobby', 'returnToOnlineLobby');
}
// #endregion