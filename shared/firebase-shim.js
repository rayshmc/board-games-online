// #region Firebase modular shim for esbuild IIFE bundle (LAZY)
// Provides modular Firebase API (firebase/app, firebase/database, firebase/auth)
// from the global `firebase` compat object. Uses lazy getters so it works
// even when compat scripts load asynchronously after bundle execution.

function getFirebase() {
  if (typeof firebase === 'undefined') {
    throw new Error('Firebase compat SDK not loaded yet. Ensure <script src="firebase-*-compat.js"> loads before bundle execution.');
  }
  return firebase;
}

// Shim for firebase/app - lazy access to firebase global
const firebaseApp = {
  get initializeApp() { return getFirebase().initializeApp.bind(getFirebase()); },
  get getApps() { return () => getFirebase().apps || []; },
  get getApp() { return getFirebase().app.bind(getFirebase()); },
  get DEFAULT_APP_NAME() { return '[DEFAULT]'; },
  get SDK_VERSION() { return getFirebase().SDK_VERSION; }
};

// Shim for firebase/database - lazy access to firebase.database
const firebaseDatabase = {
  get ref() { return getFirebase().database.ref.bind(getFirebase().database); },
  get get() { return getFirebase().database.get.bind(getFirebase().database); },
  get set() { return getFirebase().database.set.bind(getFirebase().database); },
  get update() { return getFirebase().database.update.bind(getFirebase().database); },
  get remove() { return getFirebase().database.remove.bind(getFirebase().database); },
  get onValue() { return getFirebase().database.onValue.bind(getFirebase().database); },
  get onDisconnect() { return getFirebase().database.onDisconnect.bind(getFirebase().database); },
  get runTransaction() { return getFirebase().database.runTransaction.bind(getFirebase().database); },
  get push() { return (ref) => ref.push(); },
  get query() { return getFirebase().database.query.bind(getFirebase().database); },
  get limitToLast() { return getFirebase().database.limitToLast.bind(getFirebase().database); },
  get orderByChild() { return getFirebase().database.orderByChild.bind(getFirebase().database); },
  get orderByKey() { return getFirebase().database.orderByKey.bind(getFirebase().database); },
  get orderByValue() { return getFirebase().database.orderByValue.bind(getFirebase().database); },
  get startAt() { return getFirebase().database.startAt.bind(getFirebase().database); },
  get endAt() { return getFirebase().database.endAt.bind(getFirebase().database); },
  get limitToFirst() { return getFirebase().database.limitToFirst.bind(getFirebase().database); },
  get getDatabase() { return getFirebase().database.bind(getFirebase()); },
  get goOnline() { return getFirebase().database.goOnline.bind(getFirebase().database); },
  get goOffline() { return getFirebase().database.goOffline.bind(getFirebase().database); },
  get serverTimestamp() { return getFirebase().database.ServerValue.TIMESTAMP; },
  get increment() { return getFirebase().database.increment.bind(getFirebase().database); }
};

// Shim for firebase/auth - lazy access to firebase.auth
const firebaseAuth = {
  get getAuth() { return () => getFirebase().auth(); },
  get signInAnonymously() { return getFirebase().auth().signInAnonymously.bind(getFirebase().auth()); },
  get onAuthStateChanged() { return getFirebase().auth().onAuthStateChanged.bind(getFirebase().auth()); },
  get signOut() { return getFirebase().auth().signOut.bind(getFirebase().auth()); }
};

// Make shims available as globals for esbuild external imports
if (typeof globalThis !== 'undefined') {
  globalThis.__FIREBASE_APP_SHIM__ = firebaseApp;
  globalThis.__FIREBASE_DATABASE_SHIM__ = firebaseDatabase;
  globalThis.__FIREBASE_AUTH_SHIM__ = firebaseAuth;
}
// #endregion