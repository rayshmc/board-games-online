// #region Firebase connection state monitor and reconnecting UI
// Tracks `.info/connected` for the online session, notifies subscribers, and
// shows a non-blocking Traditional Chinese banner while reconnecting.

let connected = true;
const listeners = new Set();
let connectionUnsub = null;

export function getConnectionState() {
  return connected;
}

export function subscribeConnectionState(listener) {
  listeners.add(listener);
  try {
    listener(connected);
  } catch (err) {
    console.error('Connection listener failed:', err);
  }
  return () => listeners.delete(listener);
}

function updateBanner(isConnected) {
  if (typeof document === 'undefined') return;
  let banner = document.getElementById('online-connection-banner');
  if (!banner && !isConnected && document.body) {
    banner = document.createElement('div');
    banner.id = 'online-connection-banner';
    banner.className = 'connection-banner';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    document.body.appendChild(banner);
  }
  if (!banner) return;
  if (isConnected) {
    banner.classList.add('hidden');
    banner.textContent = '';
  } else {
    banner.textContent = '重新連線中…';
    banner.classList.remove('hidden');
  }
}

export function setConnectionState(nextConnected) {
  const next = !!nextConnected;
  const changed = connected !== next;
  connected = next;
  updateBanner(next);
  if (!changed) return;
  for (const listener of [...listeners]) {
    try {
      listener(next);
    } catch (err) {
      console.error('Connection listener failed:', err);
    }
  }
}

// Start watching `.info/connected`. Re-calling replaces the previous listener
// so repeated lobby entries cannot stack duplicate callbacks.
/**
 * @param {{
 *   db: any,
 *   ref: (db: any, path: string) => any,
 *   onValue: (ref: any, callback: (snap: any) => void, onError?: (err: any) => void) => () => void,
 *   onConnected?: () => void,
 *   onDisconnected?: () => void,
 *   onError?: (err: any) => void
 * }} options
 */
export function startConnectionMonitor({ db, ref, onValue, onConnected, onDisconnected, onError }) {
  stopConnectionMonitor();
  setConnectionState(true);
  const connectedRef = ref(db, '.info/connected');
  connectionUnsub = onValue(connectedRef, (snap) => {
    const nowConnected = snap.val() === true;
    if (nowConnected) {
      setConnectionState(true);
      if (typeof onConnected === 'function') onConnected();
    } else {
      setConnectionState(false);
      if (typeof onDisconnected === 'function') onDisconnected();
    }
  }, (err) => {
    console.error('Connection state listener failed:', err);
    setConnectionState(false);
    if (typeof onError === 'function') onError(err);
  });
  return () => stopConnectionMonitor();
}

export function stopConnectionMonitor() {
  if (connectionUnsub) {
    try { connectionUnsub(); } catch (err) { /* ignore */ }
    connectionUnsub = null;
  }
  if (connected !== true) {
    setConnectionState(true);
  } else {
    updateBanner(true);
  }
}
// #endregion
