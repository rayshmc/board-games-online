// #region Username ownership and online presence
import {
  ref, runTransaction, get, set, onDisconnect
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";
import { db, session, ONLINE_WINDOW_MS, ONLINE_USERS_PATH, TAKEN_NAMES_PATH } from './online-context.js';

// Firebase keys cannot contain . # $ [ ] / — encode the username for use as a
// node key in the ownership registry.
export function encodeName(name) {
  return encodeURIComponent(name).replace(/\./g, '%2E');
}

// Atomically claim a username so two players can never both hold the same one.
// Returns true if this client owns the name afterwards.
export async function claimUsername(name) {
  const key = encodeName(name);
  const nameRef = ref(db, `${TAKEN_NAMES_PATH}/${key}`);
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
    // If the write was denied by Firebase rules (e.g. taken_names not allowed),
    // fall back to a best-effort snapshot uniqueness check so the app is not
    // blocked. The atomic guarantee only applies when the node is writable.
    console.warn('使用者名稱原子註冊失敗，改用快照比對：', err);
    return fallbackNameIsUnique(name);
  }
}

// Best-effort uniqueness check against online_users (used only if the atomic
// registry is unavailable due to database rules).
async function fallbackNameIsUnique(name) {
  try {
    const snapshot = await get(ref(db, ONLINE_USERS_PATH));
    if (!snapshot.exists()) return true;
    let unique = true;
    const now = Date.now();
    snapshot.forEach(child => {
      const userData = child.val();
      // Ignore stale presence nodes (kept around for room retention) and our
      // own node — only a genuinely live player blocks the name.
      if (child.key !== session.userId && userData && userData.username === name &&
          now - (userData.lastSeen || 0) < ONLINE_WINDOW_MS) {
        unique = false;
      }
    });
    return unique;
  } catch (err) {
    console.error('使用者名稱比對失敗：', err);
    return true;
  }
}

// Is this username currently held by a *different* live player? Used before
// restoring a saved identity so we can warn the user up-front instead of
// silently pushing them back into the generic "pick a name" form.
export async function isUsernameTakenOnline(name) {
  if (!name) return false;
  try {
    const snapshot = await get(ref(db, ONLINE_USERS_PATH));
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
    console.error('查詢線上名稱使用狀況失敗：', err);
    return false;
  }
}

export async function releaseUsername(name) {
  if (!name) return;
  const key = encodeName(name);
  try {
    await runTransaction(ref(db, `${TAKEN_NAMES_PATH}/${key}`), (current) => {
      if (current === session.userId) return null; // release only if I own it
      return; // abort: not mine
    });
  } catch (err) {
    console.error('釋放使用者名稱失敗：', err);
  }
}

let presenceHeartbeat = null;

export function registerOnlinePresence() {
  updatePresenceStatus();
  onDisconnect(ref(db, `${ONLINE_USERS_PATH}/${session.userId}`)).remove();
  // Release the username claim when this client disconnects.
  if (session.username) {
    onDisconnect(ref(db, `${TAKEN_NAMES_PATH}/${encodeName(session.username)}`)).remove();
  }

  // Avoid stacking multiple heartbeat intervals on repeated calls.
  if (presenceHeartbeat) clearInterval(presenceHeartbeat);
  presenceHeartbeat = setInterval(() => {
    if (session.username) {
      updatePresenceStatus();
    }
  }, 10000);
}

export function updatePresenceStatus() {
  if (!session.username) return;
  const userRef = ref(db, `${ONLINE_USERS_PATH}/${session.userId}`);
  set(userRef, {
    username: session.username,
    status: session.tabActive ? 'online' : 'away',
    lastSeen: Date.now()
  });
}
// #endregion
