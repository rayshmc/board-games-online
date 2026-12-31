// #region Firebase modular shim for esbuild IIFE bundle (LAZY)
// Provides modular Firebase API (firebase/app, firebase/database, firebase/auth)
// using the modular SDK from CDN via importmap. Uses lazy getters so it works
// even when modular scripts load asynchronously after bundle execution.
// This is a proper ES module that exports the shims.

let _firebaseApp = null;
let _firebaseDatabase = null;
let _firebaseAuth = null;

// Single shared initialization promise so concurrent callers never trigger
// duplicate dynamic imports, and callers can await initFirebase() before using
// the shims. This fixes the race condition where ensureFirebaseModules() was
// fire-and-forget and the lazy getters threw immediately if the modules had
// not finished loading yet.
// CODE GUARD: do not access firebaseApp/firebaseDatabase/firebaseAuth before
// awaiting initFirebase() (or ensureFirebaseModules()). The getters below
// throw a clear error if the modules are not ready — callers must call
// await initFirebase() first (ISSUES.md: Firebase Shim lazy initialization
// race condition).
// Additionally, isFirebaseReady() can be checked at any time (no await needed)
// to know whether Firebase modules successfully loaded — this fixes the issue
// where ensureFirebaseModules().catch() only logged a warning, leaving callers
// with no way to detect Firebase initialization failure (ISSUES.md:
// "Uncaught error in ensureFirebaseModules leaves shims broken").
let _initPromise = null;
let _firebaseReady = false;

async function ensureFirebaseModules() {
  if (_firebaseApp && _firebaseDatabase && _firebaseAuth) {
    _firebaseReady = true;
    return;
  }
  if (_initPromise) return _initPromise;

  // Dynamic import of modular Firebase SDK
  _initPromise = (async () => {
    const [appMod, dbMod, authMod] = await Promise.all([
      import('firebase/app'),
      import('firebase/database'),
      import('firebase/auth'),
    ]);
    _firebaseApp = appMod;
    _firebaseDatabase = dbMod;
    _firebaseAuth = authMod;
    _firebaseReady = true;
  })();

  return _initPromise;
}

// Callers MUST await this before using firebaseApp/firebaseDatabase/firebaseAuth.
// Returns once the modular Firebase SDK is loaded, or throws if loading fails.
export async function initFirebase() {
  await ensureFirebaseModules();
  if (!_firebaseApp || !_firebaseDatabase || !_firebaseAuth) {
    _firebaseReady = false;
    throw new Error('Firebase shim: modules failed to load');
  }
  _firebaseReady = true;
}

/** Returns true if Firebase modules have successfully loaded. */
export function isFirebaseReady() {
  return _firebaseReady;
}

function getFirebaseApp() {
  if (!_firebaseApp) {
    throw new Error('Firebase app module not loaded. Ensure ensureFirebaseModules() is called first.');
  }
  return _firebaseApp;
}

function getFirebaseDatabase() {
  if (!_firebaseDatabase) {
    throw new Error('Firebase database module not loaded. Ensure ensureFirebaseModules() is called first.');
  }
  return _firebaseDatabase;
}

function getFirebaseAuth() {
  if (!_firebaseAuth) {
    throw new Error('Firebase auth module not loaded. Ensure ensureFirebaseModules() is called first.');
  }
  return _firebaseAuth;
}

// Shim for firebase/app - lazy access to modular SDK
export const firebaseApp = {
  get initializeApp() {
    return getFirebaseApp().initializeApp.bind(getFirebaseApp());
  },
  get getApps() {
    return () => getFirebaseApp().getApps();
  },
  get getApp() {
    return (name) => getFirebaseApp().getApp(name);
  },
  get DEFAULT_APP_NAME() { return '[DEFAULT]'; },
  get SDK_VERSION() { return getFirebaseApp().SDK_VERSION; }
};

// Shim for firebase/database - lazy access to modular SDK
export const firebaseDatabase = {
  get ref() { return getFirebaseDatabase().ref.bind(getFirebaseDatabase()); },
  get get() { return getFirebaseDatabase().get.bind(getFirebaseDatabase()); },
  get set() { return getFirebaseDatabase().set.bind(getFirebaseDatabase()); },
  get update() { return getFirebaseDatabase().update.bind(getFirebaseDatabase()); },
  get remove() { return getFirebaseDatabase().remove.bind(getFirebaseDatabase()); },
  get onValue() { return getFirebaseDatabase().onValue.bind(getFirebaseDatabase()); },
  get onDisconnect() { return getFirebaseDatabase().onDisconnect.bind(getFirebaseDatabase()); },
  get runTransaction() { return getFirebaseDatabase().runTransaction.bind(getFirebaseDatabase()); },
  get push() { return getFirebaseDatabase().push.bind(getFirebaseDatabase()); },
  get query() { return getFirebaseDatabase().query.bind(getFirebaseDatabase()); },
  get limitToLast() { return getFirebaseDatabase().limitToLast.bind(getFirebaseDatabase()); },
  get orderByChild() { return getFirebaseDatabase().orderByChild.bind(getFirebaseDatabase()); },
  get orderByKey() { return getFirebaseDatabase().orderByKey.bind(getFirebaseDatabase()); },
  get orderByValue() { return getFirebaseDatabase().orderByValue.bind(getFirebaseDatabase()); },
  get startAt() { return getFirebaseDatabase().startAt.bind(getFirebaseDatabase()); },
  get endAt() { return getFirebaseDatabase().endAt.bind(getFirebaseDatabase()); },
  get limitToFirst() { return getFirebaseDatabase().limitToFirst.bind(getFirebaseDatabase()); },
  get getDatabase() { return (app) => getFirebaseDatabase().getDatabase(app); },
  get goOnline() { return getFirebaseDatabase().goOnline.bind(getFirebaseDatabase()); },
  get goOffline() { return getFirebaseDatabase().goOffline.bind(getFirebaseDatabase()); },
  get serverTimestamp() { return getFirebaseDatabase().serverTimestamp.bind(getFirebaseDatabase()); },
  get increment() { return (n) => getFirebaseDatabase().increment(n); }
};

// Shim for firebase/auth - lazy access to modular SDK
export const firebaseAuth = {
  get getAuth() {
    return (app) => getFirebaseAuth().getAuth(app);
  },
  get signInAnonymously() {
    return (auth) => getFirebaseAuth().signInAnonymously(auth);
  },
  get onAuthStateChanged() {
    return (auth, callback) => getFirebaseAuth().onAuthStateChanged(auth, callback);
  },
  get signOut() {
    return (auth) => getFirebaseAuth().signOut(auth);
  }
};

// Initialize Firebase modules when shim loads
ensureFirebaseModules().catch(err => {
  console.warn('[firebase-shim] Failed to initialize Firebase modules:', err);
  _firebaseReady = false;
});

// For backward compatibility: assign to globalThis
if (typeof globalThis !== 'undefined') {
  globalThis.__FIREBASE_APP_SHIM__ = firebaseApp;
  globalThis.__FIREBASE_DATABASE_SHIM__ = firebaseDatabase;
  globalThis.__FIREBASE_AUTH_SHIM__ = firebaseAuth;
}
// #endregion