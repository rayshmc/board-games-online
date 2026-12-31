// #region Unified Firebase paths & game discriminator helpers
// All games share one presence/username/room namespace. Rooms are partitioned
// by the `game` field (config.gamePrefix) instead of separate Firebase roots.
export const UNIFIED_PATHS = Object.freeze({
  onlineUsers: 'online_users',
  takenNames: 'taken_names',
  rooms: 'rooms'
});

// Legacy rooms under the original `rooms` node (chess only) predate the
// `game` field; treat them as chess rooms for migration compatibility.
export function roomBelongsToGame(room, gamePrefix) {
  if (!room || typeof room !== 'object') return false;
  const roomGame = room.game || 'chess';
  return roomGame === gamePrefix;
}
// #endregion
