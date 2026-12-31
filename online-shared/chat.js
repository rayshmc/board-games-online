// #region ChatPanel + SpectatorList (parameterized by game config)
// These two widgets are shared by BOTH the room view and the live board view.
// Each widget owns its own Firebase listeners and can be destroyed when its view closes.
import { getDatabase, ref, onValue, push, query, limitToLast } from 'firebase/database';
import { getDb, getConfig } from './online-context.js';

const MAX_MESSAGE_LENGTH = 120;
const MAX_RENDERED_MESSAGES = 60;
const DEFAULT_STALE_MS = 15000;

// Allowlist of valid CSS class suffixes for chat roles (used in className)
// These are the only class names that can appear in 'chat-role <suffix>'
// Values MUST match the return values of config.roleClass() for each game
const VALID_ROLE_CLASSES = new Set([
  'red', 'black', 'white',      // Chess, Gomoku
  'landlord', 'farmer',         // Dou Dizhu
  'unseated', 'spectator'       // All games
]);

// Username validation: allow alphanumeric, spaces, and common Unicode chars
// Max 12 chars (matching username input maxlength)
const USERNAME_MAX_LENGTH = 12;
const USERNAME_REGEX = /^[\p{L}\p{N}\p{M}\s_\-\.]{1,12}$/u;

function sanitizeRoleClass(roleClass) {
  // Explicit allowlist: only return the roleClass if it's in our valid set
  return VALID_ROLE_CLASSES.has(roleClass) ? roleClass : 'spectator';
}

function sanitizeUsername(name) {
  if (typeof name !== 'string') return '匿名玩家';
  const trimmed = name.trim();
  if (!trimmed) return '匿名玩家';
  // Allow safe chars only; sanitize BEFORE truncating so long names cannot
  // bypass the character filter.
  const sanitized = trimmed.replace(/[^\p{L}\p{N}\p{M}\s_\-\.]/gu, '').trim();
  if (!sanitized) return '匿名玩家';
  return sanitized.slice(0, USERNAME_MAX_LENGTH);
}

export function createChatWidgets(config) {
  const { paths, roleNames, roleShort, roleClass } = config;

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  // ChatPanel: ONE shared channel for the whole room
  class ChatPanel {
    /**
     * @param {{ roomId?: string | null, userId?: string, username?: string, role?: string }} [options]
     */
    constructor({ roomId, userId, username, role = 'spectator' } = {}) {
      this.roomId = roomId || null;
      this.userId = userId || '';
      this.username = username || '匿名玩家';
      this.role = role || 'spectator';

      this.messages = [];
      this._unsubscribers = [];
      this.root = null;
      this.messagesEl = null;
      this.inputEl = null;
      this.hintEl = null;
      this._lastMessageTime = 0;
      this._messageCooldownMs = 2000; // 2 second cooldown between messages
    }

    mount(rootEl, roomId) {
      if (roomId) this.roomId = roomId;
      if (!this.roomId || !rootEl) return;
      this.destroy();
      this.root = rootEl;
      rootEl.classList.add('chat-panel');
      rootEl.innerHTML = '';
      this._buildDom(rootEl);
      this._subscribe();
      this._renderMessages();
      this._updateComposer();
    }

    destroy() {
      this._unsubscribers.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } });
      this._unsubscribers = [];
      if (this.root) {
        this.root.innerHTML = '';
        this.root.classList.remove('chat-panel');
        this.root = null;
      }
      this.messagesEl = null;
      this.inputEl = null;
      this.hintEl = null;
      this.messages = [];
    }

    _buildDom(rootEl) {
      const title = document.createElement('div');
      title.className = 'chat-title';
      title.textContent = '聊天室';
      rootEl.appendChild(title);

      const list = document.createElement('div');
      list.className = 'chat-messages';
      this.messagesEl = list;
      rootEl.appendChild(list);

      const row = document.createElement('form');
      row.className = 'chat-input-row';
      row.addEventListener('submit', (e) => {
        e.preventDefault();
        this.send();
      });

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'chat-input';
      input.name = 'chat-message';
      input.maxLength = MAX_MESSAGE_LENGTH;
      input.autocomplete = 'off';
      input.placeholder = '輸入訊息...';
      this.inputEl = input;
      row.appendChild(input);

      const sendBtn = document.createElement('button');
      sendBtn.type = 'submit';
      sendBtn.className = 'chat-send';
      sendBtn.textContent = '送出';
      row.appendChild(sendBtn);

      rootEl.appendChild(row);

      const hint = document.createElement('div');
      hint.className = 'chat-hint';
      this.hintEl = hint;
      rootEl.appendChild(hint);
    }

    _subscribe() {
      const db = getDb();
      const chatRef = query(
        ref(db, `${paths.rooms}/${this.roomId}/chat`),
        limitToLast(MAX_RENDERED_MESSAGES)
      );

      const unsub = onValue(chatRef, (snap) => {
        const list = [];
        snap.forEach(child => {
          const v = child.val() || {};
          if (typeof v.text !== 'string' || !v.text) return;
          list.push({
            id: child.key,
            uid: v.uid || '',
            name: v.name || '匿名玩家',
            role: v.role || 'spectator',
            text: v.text,
            ts: v.ts || 0
          });
        });
        this.messages = list;
        this._renderMessages();
      }, (err) => {
        console.error('讀取聊天訊息失敗：', err);
      });

      this._unsubscribers.push(unsub);
    }

    _renderMessages() {
      const listEl = this.messagesEl;
      if (!listEl) return;

      // Preserve input focus state and value during re-render
      const inputEl = this.inputEl;
      const hadFocus = inputEl && document.activeElement === inputEl;
      const inputValue = inputEl ? inputEl.value : '';

      listEl.innerHTML = '';

      if (this.messages.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'chat-empty';
        empty.textContent = '目前還沒有訊息，快來開個話題吧！';
        listEl.appendChild(empty);
      } else {
        this.messages.forEach(m => {
          const row = document.createElement('div');
          row.className = 'chat-msg' + (m.uid && m.uid === this.userId ? ' me' : '');

          const badge = document.createElement('span');
          // Sanitize roleClass through allowlist to prevent XSS via CSS class injection
          const safeRoleClass = sanitizeRoleClass(roleClass(m.role));
          badge.className = 'chat-role ' + safeRoleClass;
          // roleShort output is used as textContent (safe), but we still validate role
          badge.textContent = roleShort(m.role);
          row.appendChild(badge);

          const author = document.createElement('span');
          author.className = 'chat-author';
          // Sanitize username: limit length, allow safe chars only
          author.textContent = sanitizeUsername(m.name);
          row.appendChild(author);

          const text = document.createElement('span');
          text.className = 'chat-text';
          text.textContent = m.text;
          row.appendChild(text);

          const time = formatTime(m.ts);
          if (time) {
            const timeEl = document.createElement('span');
            timeEl.className = 'chat-time';
            timeEl.textContent = time;
            row.appendChild(timeEl);
          }

          listEl.appendChild(row);
        });
      }

      listEl.scrollTop = listEl.scrollHeight;

      // Restore focus and value if input had focus
      if (hadFocus && inputEl) {
        inputEl.value = inputValue;
        // Use setTimeout to ensure focus happens after DOM updates
        setTimeout(() => inputEl.focus(), 0);
      }
    }

    setRole(role) {
      this.role = role || 'spectator';
      this._updateComposer();
    }

    _updateComposer() {
      if (!this.hintEl) return;
      this.hintEl.textContent = this.role === 'unseated'
        ? '您尚未入座，選擇陣營即可加入對戰；訊息會顯示給房內所有人。'
        : `您目前是${roleNames(this.role)}，訊息會顯示給房內所有人。`;
    }

    send() {
      if (!this.inputEl) return;
      const raw = (this.inputEl.value || '').trim();
      if (!raw) return;

      // Client-side rate limiting: 2 second cooldown between messages
      const now = Date.now();
      if (now - this._lastMessageTime < this._messageCooldownMs) {
        if (this.hintEl) {
          const waitSec = Math.ceil((this._messageCooldownMs - (now - this._lastMessageTime)) / 1000);
          this.hintEl.textContent = '請等待 ' + waitSec + ' 秒後再發送訊息';
        }
        return;
      }
      this._lastMessageTime = now;

      const text = raw.slice(0, MAX_MESSAGE_LENGTH);
      this.inputEl.value = '';

      const db = getDb();
      push(ref(db, `${paths.rooms}/${this.roomId}/chat`), {
        uid: this.userId,
        name: sanitizeUsername(this.username),
        role: this.role,
        text,
        ts: Date.now()
      }).catch(err => {
        console.error('發送聊天訊息失敗：', err);
        if (this.hintEl) this.hintEl.textContent = '訊息發送失敗，請確認 Firebase 寫入規則後再試。';
      });

      if (typeof this.inputEl.focus === 'function') this.inputEl.focus();
    }
  }

  // SpectatorList: realtime subscription, filter stale entries, mark self
  class SpectatorList {
    /**
     * @param {{ roomId?: string | null, userId?: string, staleMs?: number }} [options]
     */
    constructor({ roomId, userId, staleMs = DEFAULT_STALE_MS } = {}) {
      this.roomId = roomId || null;
      this.userId = userId || '';
      this.staleMs = staleMs;
      this.emptyText = '目前沒有旁觀者';
      this.listEl = null;
      this.countEl = null;
      this._onChange = null;
      this._unsubscribers = [];
    }

    /**
     * @param {{ listEl?: HTMLElement | null, countEl?: HTMLElement | null, emptyText?: string, onChange?: (entries: any[]) => void, roomId?: string }} [options]
     */
    mount({ listEl, countEl, emptyText, onChange, roomId } = {}) {
      if (roomId) this.roomId = roomId;
      if (!this.roomId) return;
      this.destroy();

      this.listEl = listEl || null;
      this.countEl = countEl || null;
      if (emptyText) this.emptyText = emptyText;
      this._onChange = typeof onChange === 'function' ? onChange : null;

      const db = getDb();
      const specsRef = ref(db, `${paths.rooms}/${this.roomId}/spectators`);
      const unsub = onValue(specsRef, (snap) => {
        const specs = snap.val() || {};
        const now = Date.now();
        const entries = [];

        Object.keys(specs).forEach(uid => {
          const s = specs[uid];
          if (!s) return;
          if (now - (s.lastSeen || 0) > this.staleMs) return;
          entries.push({
            uid,
            name: sanitizeUsername(s.name || '匿名玩家'),
            joinedAt: s.joinedAt || 0,
            me: uid === this.userId
          });
        });

        entries.sort((a, b) => a.joinedAt - b.joinedAt);

        this._render(entries);
        if (this._onChange) this._onChange(entries);
      }, (err) => {
        console.error('讀取旁觀名單失敗：', err);
      });

      this._unsubscribers.push(unsub);
    }

    destroy() {
      this._unsubscribers.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } });
      this._unsubscribers = [];
      if (this.listEl) this.listEl.innerHTML = '';
      this._onChange = null;
    }

    _render(entries) {
      if (this.countEl) this.countEl.textContent = String(entries.length);
      if (!this.listEl) return;

      this.listEl.innerHTML = '';
      if (entries.length === 0) {
        const empty = document.createElement('span');
        empty.className = 'spectator-empty';
        empty.textContent = this.emptyText;
        this.listEl.appendChild(empty);
        return;
      }

      entries.forEach(entry => {
        const chip = document.createElement('span');
        chip.className = 'spectator-chip' + (entry.me ? ' me' : '');
        chip.textContent = entry.name + (entry.me ? '（你）' : '');
        this.listEl.appendChild(chip);
      });
    }
  }

  return { ChatPanel, SpectatorList };
}
// #endregion