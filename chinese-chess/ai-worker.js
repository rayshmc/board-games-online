// #region AI Web Worker (Phase 3: no more UI freeze)
// Runs the Chinese Chess search off the main thread so the board stays
// interactive while the AI thinks ("電腦思考中…").
//
// Protocol:
//   in:  { id, board, color, difficulty, history }
//   out: { id, move }  on success (move may be null when checkmated/stalemated)
//        { id, error } on failure
//
// The request handler is exported as a pure function so tests can exercise
// the worker logic directly (Node/jsdom has no real Worker). The onmessage
// wiring below only registers inside an actual worker environment.
import { findBestMove } from './ai.js';

export async function handleAiRequest(payload) {
  if (!payload || !payload.board || !payload.color) {
    return { error: 'invalid request: board and color are required' };
  }
  try {
    // findBestMove searches on an internal copy — the transferred board is
    // never mutated. history carries BigInt Zobrist hashes (structured-clone
    // safe), used for repetition-aware search.
    const move = await findBestMove(
      payload.board,
      payload.color,
      payload.difficulty || 'medium',
      Array.isArray(payload.history) ? payload.history : [],
      { bannedMoves: Array.isArray(payload.bannedMoves) ? payload.bannedMoves : [] }
    );
    return { move };
  } catch (err) {
    return { error: err && err.message ? err.message : String(err) };
  }
}

// Wire the worker message loop only inside a real DedicatedWorkerGlobalScope.
// CODE GUARD: in Node/jsdom tests `self.postMessage` does not exist as a
// worker channel — guard prevents the import from throwing in tests and the
// main thread (where the controller uses the sync fallback instead).
const workerSelf = /** @type {any} */ (typeof self !== 'undefined' ? self : null);
const inWorkerScope =
  !!workerSelf &&
  typeof workerSelf.postMessage === 'function' &&
  typeof workerSelf.importScripts === 'function';

if (inWorkerScope) {
  self.onmessage = async (event) => {
    const { id } = event.data || {};
    const result = await handleAiRequest(event.data || {});
    self.postMessage({ id, ...result });
  };
}
// #endregion
