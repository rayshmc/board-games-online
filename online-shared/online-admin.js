// #region 管理後台模組：存取控制、房間與使用者管理
// 依賴 Firebase Realtime Database（本專案不使用 Firebase Authentication，見 STRUCTURES.md §1）。
// 管理員白名單儲存在 /admins 節點，以信箱（經 Firebase key 編碼）作為節點鍵名。
// 預設擁有者：raysoncheng01@gmail.com（於首次進入後台時自動寫入）。
// 實際的存取控制由管理後台的信箱白名單檢查於客戶端執行（僅供個人/小規模專案使用）。
import {
  ref, get, set, remove, update
} from 'firebase/database';
import { getDb } from './online-context.js';
import { encodeName } from './online-identity.js';

// Firebase 節點鍵名不能包含 . # $ [ ] / — 將信箱編碼為安全的鍵名。
export function encodeAdminKey(email) {
  return encodeURIComponent(email.trim().toLowerCase().normalize('NFC'))
    .replace(/\./g, '%2E')
    .replace(/#/g, '%23')
    .replace(/\$/g, '%24')
    .replace(/\[/g, '%5B')
    .replace(/\]/g, '%5D')
    .replace(/\//g, '%2F');
}

// 解碼 Firebase 節點鍵名回信箱。
function decodeAdminKey(key) {
  return decodeURIComponent(key
    .replace(/%2E/g, '.')
    .replace(/%23/g, '#')
    .replace(/%24/g, '$')
    .replace(/%5B/g, '[')
    .replace(/%5D/g, ']')
    .replace(/%2F/g, '/'));
}

// 系統預設擁有者（僅此帳號為初始管理員，之後可於後台新增其他管理員）。
export const ADMIN_OWNER_EMAIL = 'raysoncheng01@gmail.com';

// 確保擁有者已寫入 admins 節點（若不存在則建立，若已存在則不覆寫）。
export async function ensureOwnerSeeded() {
  const db = getDb();
  const key = encodeAdminKey(ADMIN_OWNER_EMAIL);
  const snapshot = await get(ref(db, `admins/${key}`));
  if (!snapshot.exists()) {
    await set(ref(db, `admins/${key}`), {
      name: '擁有者',
      addedBy: 'system',
      addedAt: Date.now()
    });
  }
}

// 取得所有管理員（陣列，每筆含 email/name/addedBy/addedAt）。
export async function listAdmins() {
  const db = getDb();
  const snapshot = await get(ref(db, 'admins'));
  if (!snapshot.exists()) return [];
  const admins = [];
  snapshot.forEach(child => {
    const data = child.val() || {};
    admins.push({
      email: decodeAdminKey(child.key),
      name: data.name || '',
      addedBy: data.addedBy || '',
      addedAt: data.addedAt || 0
    });
  });
  return admins;
}

// 檢查指定信箱是否為管理員。
export async function isAdmin(email) {
  if (!email) return false;
  const db = getDb();
  const key = encodeAdminKey(email);
  const snapshot = await get(ref(db, `admins/${key}`));
  return snapshot.exists();
}

// 新增管理員。
export async function addAdmin(email, name, addedBy) {
  const db = getDb();
  const key = encodeAdminKey(email);
  await set(ref(db, `admins/${key}`), {
    name: name || email,
    addedBy,
    addedAt: Date.now()
  });
}

// 移除管理員（不能移除系統擁有者）。
export async function removeAdmin(email) {
  if (!email || email.toLowerCase() === ADMIN_OWNER_EMAIL.toLowerCase()) {
    throw new Error('不能移除系統擁有者');
  }
  const db = getDb();
  const key = encodeAdminKey(email);
  await remove(ref(db, `admins/${key}`));
}

// ----- 房間管理 -----

// 取得所有對局房間（rooms 節點，跨全部遊戲）。
export async function listAllRooms() {
  const db = getDb();
  const snapshot = await get(ref(db, 'rooms'));
  if (!snapshot.exists()) return [];
  const rooms = [];
  snapshot.forEach(child => {
    const room = child.val() || {};
    const seatLabels = ['redPlayer', 'blackPlayer', 'whitePlayer', 'landlordPlayer', 'farmer1Player', 'farmer2Player'];
    const players = seatLabels
      .map(key => room[key])
      .filter(p => p && p.id && p.name);
    const spectators = room.spectators || {};
    rooms.push({
      id: child.key,
      roomName: room.roomName || '(無名稱)',
      game: room.game || 'chess',
      hostId: room.hostId || '',
      status: room.status || 'waiting',
      lastInteraction: room.lastInteraction || 0,
      players,
      spectatorCount: Object.keys(spectators).length
    });
  });
  return rooms;
}

// 刪除指定房間。
export async function deleteRoom(roomId) {
  const db = getDb();
  await remove(ref(db, `rooms/${roomId}`));
}

// ----- 使用者管理（強制登出 / 踢出） -----

// 取得所有線上使用者（online_users 節點）。
export async function listOnlineUsers() {
  const db = getDb();
  const snapshot = await get(ref(db, 'online_users'));
  if (!snapshot.exists()) return [];
  const users = [];
  snapshot.forEach(child => {
    const data = child.val() || {};
    users.push({
      id: child.key,
      username: data.username || '(未知)',
      status: data.status || 'online',
      lastSeen: data.lastSeen || 0
    });
  });
  return users;
}

// 強制登出一位使用者：
// 1. 移除其在線狀態 (online_users/{uid})
// 2. 釋放其暱稱 (taken_names/{encodedName})
// 3. 將其從所有房間的座位與旁觀者中移除
export async function kickUser(userId) {
  const db = getDb();

  // 1. 讀取使用者暱稱（用於釋放 taken_names）
  let username = '';
  try {
    const userSnap = await get(ref(db, `online_users/${userId}`));
    if (userSnap.exists()) {
      username = userSnap.val().username || '';
    }
  } catch (e) {
    // 忽略讀取失敗，繼續進行其他清理
  }

  // 2. 移除在線狀態
  await remove(ref(db, `online_users/${userId}`)).catch(() => {});

  // 3. 釋放暱稱
  if (username) {
    await remove(ref(db, `taken_names/${encodeName(username)}`)).catch(() => {});
  }

  // 4. 將使用者從所有房間的座位與旁觀者中移除
  const roomsSnap = await get(ref(db, 'rooms')).catch(() => null);
  if (roomsSnap && roomsSnap.exists()) {
    const updates = {};
    let changed = false;
    roomsSnap.forEach(child => {
      const room = child.val() || {};
      const roomId = child.key;
      // 座位
      const seatLabels = ['redPlayer', 'blackPlayer', 'whitePlayer', 'landlordPlayer', 'farmer1Player', 'farmer2Player'];
      for (const seatKey of seatLabels) {
        const seat = room[seatKey];
        if (seat && seat.id === userId) {
          updates[`rooms/${roomId}/${seatKey}`] = null;
          changed = true;
        }
      }
      // 旁觀者
      const spectators = room.spectators || {};
      if (spectators[userId]) {
        updates[`rooms/${roomId}/spectators/${userId}`] = null;
        changed = true;
      }
    });
    if (changed) {
      await update(ref(db, 'rooms'), updates).catch(() => {});
    }
  }

  return username;
}
// #endregion
