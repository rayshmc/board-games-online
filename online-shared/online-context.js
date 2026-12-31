// #region Shared Firebase app, session state and timing constants (parameterized)
// This module is configured by a game-specific ONLINE_CONFIG object.
// It provides a single Firebase app/database instance and the mutable session state
// every online module needs to share.
import { db } from '../shared/firebase-init.js';

// Firebase Database functions (modular SDK)
import {
  ref, get, set, update, remove, onValue, onDisconnect, runTransaction, push, query, limitToLast
} from 'firebase/database';

let _config = null;
let _session = null;

export async function initOnlineContext(config) {
  _config = config;

  // One mutable object shared by every online module. Mutate its fields directly
  // (e.g. `session.username = name`) so all modules see the same values.
  // Identity is the username plus a per-page-load userId; the database rules do
  // not require Firebase Authentication (see config/database.rules.json).
  function getOrCreateUserId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return 'user_' + window.crypto.randomUUID();
    }
    return 'user_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 10);
  }

  _session = {
    username: '',
    userId: getOrCreateUserId(),
    roomId: null,
    role: null,
    tabActive: true,
    spectatorEntryActive: false,
    spectatorJoinedAt: null,
    roomUnsubscribe: null
  };

  return { db, session: _session };
}

export function getDb() {
  if (!_config) throw new Error('online-context not initialized. Call initOnlineContext(config) first.');
  return db;
}

export function getSession() {
  if (!_session) throw new Error('online-context not initialized. Call initOnlineContext(config) first.');
  return _session;
}

export function getConfig() {
  if (!_config) throw new Error('online-context not initialized. Call initOnlineContext(config) first.');
  return _config;
}

// Timing constants (can be overridden in config)
export const ONLINE_WINDOW_MS = 20000;         // a user counts as "online" if seen within this window
export const PRESENCE_RETENTION_MS = 60000;    // keep the presence node longer so room retention can read lastSeen
export const ROOM_OWNER_GRACE_MS = 30000;      // a room stays while any participant was seen within 30s
export const ROOM_CREATE_GRACE_MS = 8000;      // don't delete a brand-new room before host presence syncs
export const ROOM_STALE_MS = 15000;            // room idle longer than this with no present participant is removed
// #endregion