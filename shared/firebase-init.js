// #region Firebase initialization (modular API)
// Initializes the Firebase Realtime Database app and exports the modular SDK
// for online modules. No Authentication is used, so no apiKey is required.

import { initializeApp, getApps, getApp } from 'firebase/app';
import { getDatabase } from 'firebase/database';

// Firebase Realtime Database config (production). No apiKey needed because
// we only use the database, not Authentication.
// The databaseURL can be overridden at runtime via the __FIREBASE_DATABASE_URL__
// global (set from the firebase-database-url meta tag in index.html, or injected
// by the build). This allows deploying to different Firebase projects without
// modifying source code.
const metaEl = typeof document !== 'undefined' && document.querySelector
  ? document.querySelector('meta[name="firebase-database-url"]')
  : null;
const metaUrl = metaEl ? metaEl.getAttribute('content') : null;
// __FIREBASE_DATABASE_URL__ is set from the index.html meta tag before
// main.js loads; fall back to the production default otherwise.
const globalUrl = typeof window !== 'undefined' ? window['__FIREBASE_DATABASE_URL__'] : undefined;
const firebaseConfig = {
  databaseURL: typeof globalUrl === 'string' && globalUrl
    ? globalUrl
    : (metaUrl || 'https://board-games-online-65a0c-default-rtdb.asia-southeast1.firebasedatabase.app')
};

// Initialize Firebase app once, reuse on subsequent calls
let app;
try {
  app = getApp();
} catch (e) {
  app = initializeApp(firebaseConfig);
}
const db = getDatabase(app);

export { initializeApp, getApps, getApp };
export { getDatabase, ref, get, set, update, remove, onValue, onDisconnect, runTransaction, push, query, limitToLast } from 'firebase/database';

export { app, db };
// #endregion
