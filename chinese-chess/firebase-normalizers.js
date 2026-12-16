// #region Chinese Chess Firebase normalizers - thin wrapper around shared module
import { getInitialBoard } from './rules.js';
import { normalizeBoardChineseChess, normalizeHistory, normalizeMoves } from '../online-shared/firebase-normalizers.js';

export function normalizeBoard(rawBoard) {
  return normalizeBoardChineseChess(rawBoard, getInitialBoard);
}

export { normalizeHistory, normalizeMoves };
// #endregion