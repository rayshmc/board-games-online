// #region Username ownership and online presence (parameterized)
// Uses bundled Firebase (npm) instead of CDN scripts.
import {
  ref, runTransaction, get, set, onDisconnect, remove
} from 'firebase/database';
import { getDb, getSession, getConfig, ONLINE_WINDOW_MS } from './online-context.js';

// Firebase keys cannot contain . # $ [ ] / — encode the username for use as a
// node key in the ownership registry.
export function encodeName(name) {
  return encodeURIComponent(name).replace(/\./g, '%2E');
}

// Atomically claim a username so two players can never both hold the same one.
// Returns true if this client owns the name afterwards.
export async function claimUsername(name) {
  const config = getConfig();
  const session = getSession();
  const key = encodeName(name);
  const nameRef = ref(getDb(), `${config.paths.takenNames}/${key}`);
  try {
    const result = await runTransaction(nameRef, (current) => {
      // Empty / null => free to claim. Already mine => keep. Otherwise abort.
      if (current === null || current === undefined || current === '' || current === session.userId) {
        return session.userId;
      }
      return; // abort: taken by someone else
    });
    return result.committed && result.snapshot.val() === session.userId;
  } catch (err) {
    console.warn('Username atomic claim failed, using fallback check:', err);
    return fallbackNameIsUnique(name);
  }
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
  try {
    await runTransaction(ref(getDb(), `${config.paths.takenNames}/${key}`), (current) => {
      if (current === session.userId) return null; // release only if I own it
      return; // abort: not mine
    });
  } catch (err) {
    console.error('Release username failed:', err);
  }
}

let presenceHeartbeat = null;

export function registerOnlinePresence() {
  const config = getConfig();
  const session = getSession();
  updatePresenceStatus();
  onDisconnect(ref(getDb(), `${config.paths.onlineUsers}/${session.userId}`)).remove();
  if (session.username) {
    onDisconnect(ref(getDb(), `${config.paths.takenNames}/${encodeName(session.username)}`)).remove();
  }

  if (presenceHeartbeat) clearInterval(presenceHeartbeat);
  presenceHeartbeat = setInterval(() => {
    if (session.username) {
      updatePresenceStatus();
    }
  }, 10000);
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
  const config = getConfig();
  const session = getSession();
  if (presenceHeartbeat) {
    clearInterval(presenceHeartbeat);
    presenceHeartbeat = null;
  }
  if (session.username) {
    remove(ref(getDb(), `${config.paths.onlineUsers}/${session.userId}`)).catch(() => {});
    remove(ref(getDb(), `${config.paths.takenNames}/${encodeName(session.username)}`)).catch(() => {});
  }
}
// #endregion