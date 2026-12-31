// TYPE-DEBT: pre-existing checkJs errors (config/{}-typing, DOM casts) - tracked for cleanup; do not add new untyped code here.
// @ts-nocheck
/**
 * Centralized registry of active game controllers.
 *
 * Each game type (chess, gomoku, doudizhu) holds at most one active
 * controller. Registering a replacement for the same game type tears down
 * the previous controller so only one game runs at a time.
 */
export class GameRegistry {
  constructor({ onError } = {}) {
    this._entries = new Map(); // gameType -> { controller, gameType, mode, disposed, onTeardown }
    this._onError =
      typeof onError === 'function' ? onError : (err, ctx) => console.error(`[${ctx}]`, err);
  }

  /** Dispose a single entry, running its controller teardown and onTeardown hook. */
  _dispose(gameType, entry) {
    if (!entry || entry.disposed) return;
    entry.disposed = true;
    try {
      if (entry.controller && typeof entry.controller.teardown === 'function') {
        try {
          entry.controller.teardown();
        } catch (n) {
          this._onError(n, `GameRegistry.teardown(${gameType})`);
        }
      }
    } finally {
      if (typeof entry.onTeardown === 'function') {
        try {
          entry.onTeardown(entry.controller);
        } catch (n) {
          this._onError(n, `GameRegistry.onTeardown(${gameType})`);
        }
      }
    }
  }

  /**
   * Register a controller for a game type.
   * Tears down any existing controller for the same game type first.
   */
  register(controller, { gameType, mode, onTeardown } = {}) {
    const type = gameType || controller?.gameType;
    if (!type) throw new Error('GameRegistry.register: gameType is required');

    const existing = this._entries.get(type);
    if (existing) this._dispose(type, existing);

    const entry = {
      controller,
      gameType: type,
      mode: mode || (controller?.roomId ? 'online' : 'local'),
      disposed: false,
      onTeardown,
    };
    this._entries.set(type, entry);
    return controller;
  }

  /** Unregister by game type (string) or controller object. Returns true if removed. */
  unregister(target, { teardown = true } = {}) {
    let entry;
    if (typeof target === 'string') {
      entry = this._entries.get(target);
      if (!entry) return false;
      if (teardown !== false) this._dispose(target, entry);
      this._entries.delete(target);
      return true;
    }
    for (const [type, e] of this._entries) {
      if (e.controller === target) {
        entry = e;
        if (teardown !== false) this._dispose(type, e);
        this._entries.delete(type);
        return true;
      }
    }
    return false;
  }

  /** Get the active controller for a game type, or null. */
  get(gameType) {
    return this._entries.get(gameType)?.controller || null;
  }

  /** Get the full entry object for a game type, or null. */
  getEntry(gameType) {
    return this._entries.get(gameType) || null;
  }

  /** Whether a game type is currently registered. */
  has(gameType) {
    return this._entries.has(gameType);
  }

  /** Whether the active controller for a game type is online (has roomId). */
  isOnline(gameType) {
    const controller = this.get(gameType);
    return !!(controller && controller.roomId);
  }

  /** List all registered game types. */
  gameTypes() {
    return [...this._entries.keys()];
  }

  /**
   * Switch active context to a game type: tear down every other game,
   * leaving the target alive. Returns the target controller.
   */
  switchTo(gameType) {
    for (const [type, entry] of [...this._entries]) {
      if (type !== gameType) {
        this._dispose(type, entry);
        this._entries.delete(type);
      }
    }
    return this.get(gameType);
  }

  /** Tear down a single game type. Returns true if an entry was removed. */
  teardown(gameType) {
    const entry = this._entries.get(gameType);
    if (!entry) return false;
    this._dispose(gameType, entry);
    this._entries.delete(gameType);
    return true;
  }

  /** Tear down every registered game. */
  teardownAll() {
    for (const [type, entry] of [...this._entries]) {
      this._dispose(type, entry);
      this._entries.delete(type);
    }
  }
}
