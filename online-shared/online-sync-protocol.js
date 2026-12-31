// #region Unified online sync protocol
// Defines a strict, versioned contract for online game state sync:
// serialize(), deserialize(), validateMove(), applyMove(), getStateVersion().
// Supports optimistic local updates with rollback and remote reconciliation.

export const ONLINE_SYNC_PROTOCOL_VERSION = 1;

const REQUIRED_METHODS = [
  'serialize',
  'deserialize',
  'validateMove',
  'applyMove',
  'getStateVersion'
];

/**
 * Validate and freeze a sync protocol definition.
 * @param {Record<string, any>} definition
 * @returns {any}
 */
export function createSyncProtocol(definition) {
  if (!definition || typeof definition !== 'object') {
    throw new Error('Sync protocol definition must be an object');
  }
  for (const method of REQUIRED_METHODS) {
    if (typeof definition[method] !== 'function') {
      throw new Error(`Sync protocol is missing required method: ${method}`);
    }
  }
  const version = definition.version ?? ONLINE_SYNC_PROTOCOL_VERSION;
  if (version !== ONLINE_SYNC_PROTOCOL_VERSION) {
    throw new Error(`Unsupported sync protocol version: ${version}`);
  }
  return Object.freeze({ ...definition, version });
}

function clone(value) {
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value); } catch (err) { /* fall through */ }
  }
  return JSON.parse(JSON.stringify(value));
}

/**
 * Compute a deterministic hash of a state object for fast conflict detection.
 * Uses a djb2-style hash of the JSON-serialized state.
 * @param {any} state
 * @returns {string} Hex string hash of the state.
 */
export function computeStateHash(state) {
  const canonical = JSON.stringify(state);
  let hash = 0;
  for (let i = 0; i < canonical.length; i++) {
    hash = ((hash << 5) - hash) + canonical.charCodeAt(i);
    hash = hash & hash; // Convert to 32-bit integer
  }
  return hash.toString(16);
}

function protocolVersionOf(protocol) {
  return protocol.version ?? ONLINE_SYNC_PROTOCOL_VERSION;
}

/**
 * Build a Firebase-safe envelope: game payload fields plus protocol metadata.
 * @param {any} controller
 * @param {any} protocol
 * @param {number} [versionOverride]
 */
export function createStateEnvelope(controller, protocol, versionOverride) {
  const state = protocol.serialize(controller);
  const stateVersion = versionOverride !== undefined
    ? versionOverride
    : protocol.getStateVersion(controller);
  return {
    ...state,
    protocolVersion: protocolVersionOf(protocol),
    stateVersion
  };
}

/**
 * Read a state version from an envelope or legacy payload.
 * @param {any} payload
 * @param {any} protocol
 */
export function getEnvelopeVersion(payload, protocol) {
  if (!payload) return 0;
  const explicit = Number(payload.stateVersion);
  if (Number.isFinite(explicit)) return explicit;
  try {
    const derived = Number(protocol.getStateVersion(payload));
    return Number.isFinite(derived) ? derived : 0;
  } catch (err) {
    return 0;
  }
}

/**
 * Decide how to reconcile a remote payload against local state.
 * - Legacy payloads (no version metadata) are applied for backwards compatibility.
 * - Older remote versions are ignored.
 * - Equal versions with different content are a conflict; the remote state is
 *   authoritative so both clients converge.
 * - Newer remote versions are applied.
 * @param {any} controller
 * @param {any} remote
 * @param {any} protocol
 */
export function reconcileRemoteState(controller, remote, protocol) {
  if (!remote || typeof remote !== 'object') {
    return { action: 'ignore', reason: 'empty' };
  }
  const expectedProtocol = protocolVersionOf(protocol);
  if (remote.protocolVersion !== undefined && remote.protocolVersion !== expectedProtocol) {
    return {
      action: 'reject',
      reason: 'protocol-version',
      protocolVersion: remote.protocolVersion,
      expectedProtocol
    };
  }

  const hasVersionMetadata = remote.protocolVersion !== undefined || remote.stateVersion !== undefined;
  if (!hasVersionMetadata) {
    return {
      action: 'apply',
      legacy: true,
      version: 0,
      state: protocol.deserialize(remote)
    };
  }

  const localVersion = Number(protocol.getStateVersion(controller)) || 0;
  const remoteVersion = typeof remote.stateVersion === 'number'
    ? remote.stateVersion
    : Number(protocol.getStateVersion(remote)) || 0;

  if (remoteVersion < localVersion) {
    return { action: 'ignore', reason: 'stale', version: remoteVersion };
  }

  const state = protocol.deserialize(remote);

  if (remoteVersion === localVersion) {
    let same = false;
    try {
      same = computeStateHash(protocol.serialize(controller)) === computeStateHash(state);
    } catch (err) {
      same = false;
    }
    if (same) {
      return { action: 'apply', version: remoteVersion, state, unchanged: true };
    }
    return {
      action: 'conflict',
      resolution: 'remote-authoritative',
      version: remoteVersion,
      state
    };
  }

  return { action: 'apply', version: remoteVersion, state };
}

function restoreLocal(controller, protocol, snapshot, version) {
  if (typeof protocol.restore === 'function') {
    protocol.restore(controller, snapshot, version);
    return;
  }
  if (typeof controller.restoreState === 'function') {
    controller.restoreState(snapshot);
  }
}

function setLocalVersion(controller, version) {
  controller._syncVersion = version;
  if (typeof controller.version === 'number') {
    controller.version = version;
  }
}

/**
 * Apply a move optimistically and persist it with a version check.
 * Rolls back local state on invalid move, conflict, abort, or transport error.
 * @param {{
 *   controller: any,
 *   protocol: any,
 *   from: any,
 *   to: any,
 *   persist: (envelope: any, previousVersion: number, nextVersion: number) => Promise<any>,
 *   validate?: boolean
 * }} options
 */
export async function commitOptimistic({ controller, protocol, from, to, persist, validate = true }) {
  if (validate && !protocol.validateMove(controller, from, to)) {
    return { committed: false, reason: 'invalid' };
  }

  const before = clone(protocol.serialize(controller));
  const previousVersion = Number(protocol.getStateVersion(controller)) || 0;

  let moveResult;
  try {
    moveResult = protocol.applyMove(controller, from, to);
  } catch (error) {
    restoreLocal(controller, protocol, before, previousVersion);
    return { committed: false, reason: 'error', error };
  }
  if (moveResult && moveResult.success === false) {
    restoreLocal(controller, protocol, before, previousVersion);
    return { committed: false, reason: 'invalid', result: moveResult };
  }

  const nextVersion = previousVersion + 1;
  setLocalVersion(controller, nextVersion);
  const envelope = createStateEnvelope(controller, protocol, nextVersion);

  try {
    const result = await persist(envelope, previousVersion, nextVersion);
    if (result && result.committed === false) {
      restoreLocal(controller, protocol, before, previousVersion);
      return {
        committed: false,
        reason: result.conflict ? 'conflict' : 'aborted',
        result
      };
    }
    return { committed: true, version: nextVersion, result, envelope };
  } catch (error) {
    restoreLocal(controller, protocol, before, previousVersion);
    return { committed: false, reason: 'error', error };
  }
}
// #endregion
