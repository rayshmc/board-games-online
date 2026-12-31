// TYPE-DEBT: pre-existing checkJs errors (config/{}-typing, DOM casts) - tracked for cleanup; do not add new untyped code here.
// @ts-nocheck
// #region Firebase database URL resolution (environment-aware)
// Resolves the Realtime Database URL from runtime overrides, falling back to
// the production default. No apiKey / Authentication is used (database-only,
// see STRUCTURES.md §1 Firebase constraint).
export const PRODUCTION_DATABASE_URL = 'https://board-games-online-65a0c-default-rtdb.asia-southeast1.firebasedatabase.app';
export const EMULATOR_DATABASE_URL = 'http://127.0.0.1:9000';

const LOCALHOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function isLocalhost(hostname) {
  return LOCALHOSTS.has(hostname);
}

function metaContent(documentObject, name) {
  if (!documentObject || !documentObject.querySelector) return null;
  const el = documentObject.querySelector(`meta[name="${name}"]`);
  return el && el.content !== undefined ? el.content : null;
}

// Priority (highest first):
//   1. __FIREBASE_CONFIG__.databaseURL  (full config object override)
//   2. __FIREBASE_DATABASE_URL__        (simple global URL string override)
//   3. meta[name="firebase-database-url"] (build-injected override)
//   4. PRODUCTION_DATABASE_URL          (default)
export function resolveFirebaseDatabaseUrl({ globalObject, documentObject, locationObject } = {}) {
  const globalConfig = globalObject && globalObject.__FIREBASE_CONFIG__;
  if (globalConfig && typeof globalConfig.databaseURL === 'string' && globalConfig.databaseURL.trim()) {
    return globalConfig.databaseURL;
  }
  const globalUrl = globalObject && globalObject.__FIREBASE_DATABASE_URL__;
  if (typeof globalUrl === 'string' && globalUrl.trim()) {
    return globalUrl;
  }
  const metaUrl = metaContent(documentObject, 'firebase-database-url');
  if (metaUrl && metaUrl.trim()) {
    return metaUrl;
  }
  return PRODUCTION_DATABASE_URL;
}

export function resolveFirebaseConfig({ globalObject, documentObject, locationObject } = {}) {
  return {
    databaseURL: resolveFirebaseDatabaseUrl({ globalObject, documentObject, locationObject })
  };
}
// #endregion
