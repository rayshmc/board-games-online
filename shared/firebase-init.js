// #region Firebase initialization (modular API)
// Initializes the Firebase Realtime Database app and exports the modular SDK
// for online modules. No Authentication is used, so no apiKey is required.

import { initializeApp, getApps, getApp } from 'firebase/app';
import { getDatabase } from 'firebase/database';

// Firebase Realtime Database config (production). No apiKey needed because
// we only use the database, not Authentication.
const firebaseConfig = {
  databaseURL: 'https://board-games-online-65a0c-default-rtdb.asia-southeast1.firebasedatabase.app'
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