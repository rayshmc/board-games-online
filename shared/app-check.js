// TYPE-DEBT: pre-existing checkJs errors (config/{}-typing, DOM casts) - tracked for cleanup; do not add new untyped code here.
// @ts-nocheck
// #region Firebase App Check configuration and safe initialization
// Reads App Check config from a global object or build-injected meta tags,
// decides whether App Check should be enabled, exposes the debug token on
// localhost, and initializes the App Check SDK with failures swallowed so
// the app still boots.
const LOCALHOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function isLocalhost(hostname) {
  return LOCALHOSTS.has(hostname);
}

function appCheckFromGlobal(globalObject) {
  if (!globalObject) return null;
  const ac = globalObject.__FIREBASE_APP_CHECK__;
  return ac && typeof ac === 'object' ? ac : null;
}

function metaContent(documentObject, name) {
  if (!documentObject || !documentObject.querySelector) return null;
  const el = documentObject.querySelector(`meta[name="${name}"]`);
  return el && el.content !== undefined ? el.content : null;
}

export function getAppCheckConfig({ globalObject, documentObject } = {}) {
  const globalAc = appCheckFromGlobal(globalObject);
  const siteKey = globalAc ? globalAc.siteKey : metaContent(documentObject, 'firebase-app-check-site-key');
  const provider = globalAc ? globalAc.provider : metaContent(documentObject, 'firebase-app-check-provider');
  const debugToken = globalAc ? globalAc.debugToken : metaContent(documentObject, 'firebase-app-check-debug-token');
  const allowLocalhost = globalAc ? globalAc.allowLocalhost : false;
  const enabled = !!(siteKey && siteKey.trim());
  return {
    enabled,
    siteKey: siteKey || '',
    provider: provider || '',
    debugToken: debugToken || '',
    allowLocalhost: !!allowLocalhost
  };
}

export function shouldEnableAppCheck(config, { hostname } = {}) {
  if (!config || !config.enabled) return false;
  // Missing site key never enables App Check.
  if (!config.siteKey || !config.siteKey.trim()) return false;
  if (isLocalhost(hostname)) {
    return !!(config.debugToken || config.allowLocalhost);
  }
  return true;
}

export function applyAppCheckDebugToken(target, { debugToken } = {}, { hostname } = {}) {
  if (!debugToken || !debugToken.trim()) return null;
  // Debug tokens are a localhost development feature.
  if (isLocalhost(hostname)) {
    if (target) target.FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
    return debugToken;
  }
  return null;
}

export async function initializeAppCheckForApp(app, { config, sdk, globalObject, locationObject, logger } = {}) {
  if (!config || !config.enabled) return null;
  if (!sdk || !sdk.initializeAppCheck) return null;

  const ProviderClass = config.provider === 'v3' ? sdk.ReCaptchaV3Provider : sdk.ReCaptchaEnterpriseProvider;
  const provider = new ProviderClass(config.siteKey || '');

  const hostname = locationObject && locationObject.hostname;
  if (config.debugToken && isLocalhost(hostname)) {
    if (globalObject) globalObject.FIREBASE_APPCHECK_DEBUG_TOKEN = config.debugToken;
  }

  // SDK failures are logged and swallowed so the app still boots.
  try {
    return sdk.initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: true });
  } catch (e) {
    if (logger && logger.warn) {
      logger.warn(`App Check initialization failed: ${e.message}`);
    }
    return null;
  }
}
// #endregion
