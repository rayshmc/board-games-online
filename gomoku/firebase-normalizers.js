// #region Gomoku Firebase normalizers - thin wrapper around shared module
import { BOARD_SIZE } from './configurable-rules.js';
import { normalizeBoard as sharedNormalizeBoard, normalizeHistory, normalizeMoves } from '../online-shared/firebase-normalizers.js';

export function normalizeBoard(firebaseBoard) {
  return sharedNormalizeBoard(firebaseBoard, BOARD_SIZE);
}

export { normalizeHistory, normalizeMoves };
// #endregion