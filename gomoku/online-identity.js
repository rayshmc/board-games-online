// #region Username claim/release + presence (Gomoku version)
// Mirrors chinese-chess/online-identity.js but uses gomoku-rooms paths.
import { db, session, ONLINE_WINDOW_MS, PRESENCE_RETENTION_MS, ROOM_OWNER_GRACE_MS, ONLINE_USERS_PATH, TAKEN_NAMES_PATH } from './online-context.js';
import { ref, set, get, update, remove, onValue, onDisconnect, push, runTransaction } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

// Firebase keys cannot contain . # $ [ ] / — encode the username for use as a
// node key in the ownership registry.
function encodeName(name) {
  return encodeURIComponent(name).replace(/\./g, '%2E');
}

// Register this tab as an online user with the claimed username.
export function registerOnlinePresence() {
  const userRef = ref(db, `${ONLINE_USERS_PATH}/${session.userId}`);
  set(userRef, {
    username: session.username,
    lastSeen: Date.now()
  }).catch(err => console.error('登記線上狀態失敗：', err));

  // Heartbeat so other tabs see us as alive.
  const heartbeat = setInterval(() => {
    if (!session.tabActive) return;
    update(userRef, { lastSeen: Date.now() }).catch(() => {});
  }, 5000);

  // On disconnect (close tab, crash, network drop), remove the presence node.
  onDisconnect(userRef).remove();

  // Also release the username claim when this tab goes away.
  const nameRef = ref(db, `${TAKEN_NAMES_PATH}/${encodeName(session.username)}`);
  onDisconnect(nameRef).remove();

  return () => clearInterval(heartbeat);
}

// Update lastSeen now (called on visibilitychange / tab focus).
export function updatePresenceStatus() {
  if (!session.username) return;
  update(ref(db, `${ONLINE_USERS_PATH}/${session.userId}`), { lastSeen: Date.now() }).catch(() => {});
  // NOTE: Do NOT update taken_names here - it should only store the userId string
  // for ownership tracking, not an object. The transaction in claimUsername and
  // onDisconnect in registerOnlinePresence manage it correctly.
}

// Atomically claim a username. Returns true on success, false if taken.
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

// Release a username claim (used when user changes name).
export async function releaseUsername(name) {
  if (!name) return;
  const nameRef = ref(db, `${TAKEN_NAMES_PATH}/${encodeName(name)}`);
  const snap = await get(nameRef);
  if (snap.exists() && snap.val() === session.userId) {
    await remove(nameRef).catch(() => {});
  }
}

// Check if a username is currently taken by a LIVE player (not just a stale claim).
export async function isUsernameTakenOnline(name) {
  const key = encodeName(name);
  const nameRef = ref(db, `${TAKEN_NAMES_PATH}/${key}`);
  const snap = await get(nameRef);
  if (!snap.exists()) return false;
  const existing = snap.val();
  if (existing === session.userId) return false;
  const userSnap = await get(ref(db, `${ONLINE_USERS_PATH}/${existing}`));
  if (!userSnap.exists()) return false;
  const lastSeen = userSnap.val().lastSeen || 0;
  return Date.now() - lastSeen < ONLINE_WINDOW_MS;
}

// Clean up stale taken_names entries whose owners have been offline > PRESENCE_RETENTION_MS.
export async function cleanupStaleTakenNames() {
  const snap = await get(ref(db, TAKEN_NAMES_PATH));
  if (!snap.exists()) return;
  const names = snap.val();
  const now = Date.now();
  for (const [name, data] of Object.entries(names)) {
    if (data === session.userId) continue; // never delete our own claim
    const userSnap = await get(ref(db, `${ONLINE_USERS_PATH}/${data}`));
    const lastSeen = userSnap.exists() ? (userSnap.val().lastSeen || 0) : 0;
    if (now - lastSeen > PRESENCE_RETENTION_MS) {
      await remove(ref(db, `${TAKEN_NAMES_PATH}/${encodeName(name)}`)).catch(() => {});
    }
  }
}
// #endregion