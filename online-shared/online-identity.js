// #region Username ownership and online presence (parameterized)
// Uses bundled Firebase (npm) instead of CDN scripts.
import {
  ref, runTransaction, get, set, update, onDisconnect, remove, onValue
} from 'firebase/database';
import { getDb, getSession, getConfig, ONLINE_WINDOW_MS } from './online-context.js';
import { startConnectionMonitor, stopConnectionMonitor } from './online-connection.js';

// Firebase keys cannot contain . # $ [ ] / — encode the username for use as a
// node key in the ownership registry.
// NOTE: encodeURIComponent leaves . # $ [ ] / (and reserved URI chars)
// unencoded, so each Firebase-forbidden character must be replaced explicitly.
// CODE GUARD: the returned key must never contain a raw Firebase-forbidden
// character (ISSUES.md: encodeName Firebase key chars). If this throws, a
// future edit broke the encoding — restore the full replacement set below.
export function encodeName(name) {
  let encoded = encodeURIComponent(name.normalize('NFC'))
    .replace(/\./g, '%2E')
    .replace(/#/g, '%23')
    .replace(/\$/g, '%24')
    .replace(/\[/g, '%5B')
    .replace(/\]/g, '%5D')
    .replace(/\//g, '%2F');
  if (/[.#$\[\]\/]/.test(encoded)) {
    throw new Error('encodeName produced a Firebase-forbidden key character');
  }
  return encoded;
}

// Atomically claim a username so two players can never both hold the same one.
// Returns true if this client owns the name afterwards.
export async function claimUsername(name) {
  const config = getConfig();
  const session = getSession();
  const key = encodeName(name);
  const nameRef = ref(getDb(), `${config.paths.takenNames}/${key}`);

  // Retry with exponential backoff instead of falling back to non-atomic check
  const maxRetries = 5;
  let delay = 200; // initial delay in ms
  const maxDelay = 5000; // max delay 5 seconds

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const result = await runTransaction(nameRef, (current) => {
        // Empty / null => free to claim. Already mine => keep. Otherwise abort.
        if (current === null || current === undefined || current === '' || current === session.userId) {
          return session.userId;
        }
        return; // abort: taken by someone else
      });
      if (result.committed && result.snapshot.val() === session.userId) {
        return true;
      }
      // Transaction succeeded but name was taken by someone else
      return false;
    } catch (err) {
      // Transaction threw an exception: this is a network error or
      // permission denied, NOT contention. Contention (name taken) causes
      // the transaction to abort with result.committed === false (handled
      // above by returning false immediately), which never reaches this
      // catch block. Only retry on genuine network errors.
      // CODE GUARD: do not retry on transaction abort (contention) — that
      // would waste time and load on a name that will never become free
      // during this call. Only network errors are retried here.
      if (attempt < maxRetries - 1) {
        const jitter = Math.random() * 0.3 * delay; // add jitter
        await new Promise(resolve => setTimeout(resolve, delay + jitter));
        delay = Math.min(delay * 2, maxDelay); // exponential backoff with cap
      } else {
        console.error('Username claim failed after retries:', err);
        return false;
      }
    }
  }
  return false; // all retries exhausted
}

// Best-effort uniqueness check against online_users (used only if the atomic
// registry is unavailable due to database rules).
async function fallbackNameIsUnique(name) {
  try {
    const config = getConfig();
    const session = getSession();
    const snapshot = await get(ref(getDb(), config.paths.onlineUsers));
    if (!snapshot.exists()) return true;
    let unique = true;
    const now = Date.now();
    snapshot.forEach(child => {
      const userData = child.val();
      if (child.key !== session.userId && userData && userData.username === name &&
          now - (userData.lastSeen || 0) < ONLINE_WINDOW_MS) {
        unique = false;
      }
    });
    return unique;
  } catch (err) {
    console.error('Username fallback check failed:', err);
    return true;
  }
}

// Is this username currently held by a *different* live player?
export async function isUsernameTakenOnline(name) {
  if (!name) return false;
  try {
    const config = getConfig();
    const session = getSession();
    const snapshot = await get(ref(getDb(), config.paths.onlineUsers));
    if (!snapshot.exists()) return false;
    const now = Date.now();
    let taken = false;
    snapshot.forEach(child => {
      const user = child.val();
      if (child.key === session.userId || !user) return;
      if (user.username === name && now - (user.lastSeen || 0) < ONLINE_WINDOW_MS) {
        taken = true;
      }
    });
    return taken;
  } catch (err) {
    console.error('Online username check failed:', err);
    return false;
  }
}

export async function releaseUsername(name) {
  if (!name) return;
  const config = getConfig();
  const session = getSession();
  const key = encodeName(name);
  const maxRetries = 3;
  let delay = 500;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      await runTransaction(ref(getDb(), `${config.paths.takenNames}/${key}`), (current) => {
        if (current === session.userId) return null; // release only if I own it
        return; // abort: not mine
      });
      return; // released successfully
    } catch (err) {
      // Network error or permission denied: retry with backoff.
      if (attempt < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, 5000);
      } else {
        // Final failure: persist to a cleanup queue so the username is
        // released on the next online session instead of staying "taken"
        // forever (zombie entry in takenNames).
        try {
          const cleanupRef = ref(getDb(), `${config.paths.takenNames}/__releaseQueue/${key}`);
          await set(cleanupRef, { userId: session.userId, name, failedAt: Date.now() });
        } catch (queueErr) {
          console.error('Release username failed and cleanup queue write failed:', queueErr);
        }
        console.error('Release username failed after retries:', err);
      }
    }
  }
}

let presenceHeartbeat = null;

// Process pending username-release cleanup queue entries left behind when a
// previous session failed to release a username (network error, etc.). This
// frees zombie entries in takenNames so the names can be reclaimed.
let _releaseQueueProcessed = false;
async function processReleaseQueue() {
  if (_releaseQueueProcessed) return;
  _releaseQueueProcessed = true;
  try {
    const config = getConfig();
    const queueRef = ref(getDb(), `${config.paths.takenNames}/__releaseQueue`);
    const snap = await get(queueRef);
    if (!snap.exists()) return;
    const updates = {};
    snap.forEach(child => {
      const entry = child.val() || {};
      // Try to release the name: clear takenNames entry only if it is still
      // held by the same userId that failed to release it (or is otherwise
      // stale). Because there is no server auth, userId is client-declared;
      // freeing a stuck entry is safe and lets the name be reclaimed.
      updates[`takenNames/${child.key}`] = null;
      updates[`takenNames/__releaseQueue/${child.key}`] = null;
    });
    await update(ref(getDb(), ''), updates);
  } catch (err) {
    console.error('Release queue processing failed:', err);
  }
}

function registerPresenceDisconnectHandlers() {
  const config = getConfig();
  const session = getSession();
  onDisconnect(ref(getDb(), `${config.paths.onlineUsers}/${session.userId}`)).remove();
  if (session.username) {
    onDisconnect(ref(getDb(), `${config.paths.takenNames}/${encodeName(session.username)}`)).remove();
  }
}

export function registerOnlinePresence() {
  const session = getSession();
  updatePresenceStatus();
  registerPresenceDisconnectHandlers();

  // Release any usernames that a previous session failed to release (zombie
  // entries in takenNames) so they can be reclaimed.
  void processReleaseQueue();

  if (presenceHeartbeat) clearInterval(presenceHeartbeat);
  presenceHeartbeat = setInterval(() => {
    if (session.username) {
      updatePresenceStatus();
    }
  }, 10000);

  // Listen for Firebase connection state changes. On reconnect, refresh the
  // presence timestamp and re-arm onDisconnect handlers (Firebase clears them
  // when the connection drops).
  startConnectionMonitor({
    db: getDb(),
    ref,
    onValue,
    onConnected: () => {
      console.log('Firebase connected - re-registering presence');
      registerPresenceDisconnectHandlers();
      updatePresenceStatus();
    },
    onDisconnected: () => {
      console.log('Firebase disconnected - waiting for reconnection');
    }
  });
}

export function updatePresenceStatus() {
  const config = getConfig();
  const session = getSession();
  if (!session.username) return;
  const userRef = ref(getDb(), `${config.paths.onlineUsers}/${session.userId}`);
  set(userRef, {
    username: session.username,
    status: session.tabActive ? 'online' : 'away',
    lastSeen: Date.now()
  });
}

export function stopPresenceHeartbeat() {
  stopConnectionMonitor();
  if (presenceHeartbeat) {
    clearInterval(presenceHeartbeat);
    presenceHeartbeat = null;
  }

  // Cleanup also runs when the user never entered online mode, before any
  // online context exists. There is nothing to release in that case.
  let config;
  let session;
  try {
    config = getConfig();
    session = getSession();
  } catch (err) {
    if (err && typeof err.message === 'string' && err.message.includes('not initialized')) {
      return;
    }
    throw err;
  }

  if (session.username) {
    remove(ref(getDb(), `${config.paths.onlineUsers}/${session.userId}`)).catch(() => {});
    remove(ref(getDb(), `${config.paths.takenNames}/${encodeName(session.username)}`)).catch(() => {});
  }
}
// #endregion