// #region Shared Firebase app, session state and timing constants for Gomoku
// Mirrors chinese-chess/online-context.js so both games can coexist without
// conflicting in the same Firebase project. Uses the same Firebase app but
// separate database paths (gomoku-rooms vs rooms).
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const firebaseConfig = {
  databaseURL: "https://board-games-online-65a0c-default-rtdb.asia-southeast1.firebasedatabase.app"
};

const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);

// Game-specific Firebase path prefixes to separate Chinese Chess and Gomoku systems
export const GAME_PREFIX = 'gomoku';
export const ONLINE_USERS_PATH = `${GAME_PREFIX}_online_users`;
export const TAKEN_NAMES_PATH = `${GAME_PREFIX}_taken_names`;
export const GOMOKU_ROOMS_ROOT = 'gomoku-rooms';

// Identify the player. This MUST be unique per page load / tab. Storing it in
// localStorage shares one id across the whole profile, and even sessionStorage
// can be COPIED when a tab is duplicated — either way two tabs end up with the
// same id, which collapses the online-presence count to 1 and lets the same
// username slip through. Generating a fresh unique id on every page load makes
// two tabs always distinct online players. (Username is the real identity and
// is restored separately from localStorage.)
export function getOrCreateUserId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return 'user_' + window.crypto.randomUUID();
  }
  return 'user_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 10);
}

// One mutable object shared by every online module. Mutate its fields directly
// (e.g. `session.username = name`) so all modules see the same values.
export const session = {
  username: '',
  userId: getOrCreateUserId(),
  roomId: null,
  role: null,
  tabActive: true,
  spectatorEntryActive: false,
  spectatorJoinedAt: null,
  roomUnsubscribe: null
};

export const ONLINE_WINDOW_MS = 20000;         // a user counts as "online" (badge) if seen within this window
export const PRESENCE_RETENTION_MS = 60000;    // keep the presence node longer so room retention can read lastSeen
export const ROOM_OWNER_GRACE_MS = 30000;      // a room stays while any participant was seen within 30s
export const ROOM_CREATE_GRACE_MS = 8000;      // don't delete a brand-new room before host presence syncs
export const ROOM_STALE_MS = 30000;            // room idle longer than this with no present participant is removed
// #endregion