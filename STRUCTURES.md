# Project Structure & AI Editing Guidelines

This document describes the **current** structure of the `boardgamesonline`
project and the rules every AI (or human) editor must follow when changing it.

It reflects the **working tree**, including the in-progress Chinese Chess module
split (some of these files are currently untracked in Git).

---

## 1. What this project is

A **static, framework-free web app** for playing board games in the browser:

- **Chinese Chess (中國象棋)** — local hotseat, local vs AI (PvE), and online PvP
  via Firebase Realtime Database.
- **Gomoku (五子棋)** — local hotseat, and online PvP via Firebase Realtime Database.
- **Go (圍棋)** — placeholder only; disabled in the menu.
- UI text is **Traditional Chinese (zh-Hant)**.

**Firebase Realtime Database:**
`https://board-games-online-65a0c-default-rtdb.asia-southeast1.firebasedatabase.app`

There is **no build system, bundler, test runner, or `package.json`**.
The app is plain HTML + CSS + native ES modules, served as static files.
Firebase 10.8 is loaded from the Google CDN as ES modules.

Because ES modules are used, the app **must be served over HTTP(S)**, not opened
via `file://`. Example local server:

```powershell
python -m http.server 8000
# then open http://localhost:8000
```

---

## 2. Directory overview

```text
boardgamesonline/
├─ index.html                     # Single page: all views + modals
├─ main.js                        # Entry module: router, view switching, launches games
├─ style.css                      # CSS entry point: only @import lines
├─ css/
│  ├─ base.css                    # Reset, layout shell, buttons, modals
│  ├─ game.css                    # Shared game wrapper / board / controls
│  ├─ online.css                  # Lobby, room view, seats, spectators
│  ├─ chat.css                    # Chat panel, spectator lists
│  ├─ mobile.css                  # Small-screen (@media max-width 480px) overrides
│  ├─ record.css                  # Player name bar, move record panel
│  └─ gomoku.css                  # Gomoku-only layout overrides
├─ chinese-chess/
│  ├─ game.js                     # Public barrel (re-exports entry points)
│  ├─ game-controller.js          # Local hotseat + PvE controller
│  ├─ online-game-controller.js   # Online PvP controller (extends GameController)
│  ├─ rules.js                    # Board setup, movement, check/checkmate rules
│  ├─ ai.js                       # Board evaluation + alpha-beta search
│  ├─ board.js                    # Canvas renderer (BoardRenderer)
│  ├─ notation.js                 # Traditional Chinese move notation (中式記譜)
│  ├─ audio.js                    # Web Audio synthesized sound effects
│  ├─ toast.js                    # Shared non-blocking toast
│  ├─ chat.js                     # ChatPanel + SpectatorList widgets
│  ├─ firebase-normalizers.js     # Firebase object/array <-> plain array helpers
│  ├─ online.js                   # Online lobby entry: initOnlineLobby()
│  ├─ online-context.js           # Firebase app/db, shared session, timing constants
│  ├─ online-identity.js          # Username claim/release + presence
│  ├─ online-room-list.js         # Realtime room browser + room creation
│  ├─ online-rooms.js             # Room view, seating, leave/reset lifecycle
│  └─ online-navigation.js        # View navigation via window hooks
├─ gomoku/
│  ├─ game.js                     # Public barrel (re-exports entry points)
│  ├─ game-controller.js          # Local hotseat controller (GomokuGame)
│  ├─ online-game-controller.js   # Online PvP controller (extends GomokuGame)
│  ├─ board.js                    # Canvas renderer (BoardRenderer)
│  ├─ configurable-rules.js       # Board size, win detection, move helpers
│  ├─ audio.js                    # Web Audio sound effects
│  ├─ strings.js                  # Gomoku UI strings
│  ├─ chat.js                     # ChatPanel + SpectatorList widgets (gomoku-rooms paths)
│  ├─ firebase-normalizers.js     # Firebase object/array <-> plain array helpers
│  ├─ online.js                   # Online lobby entry: initOnlineLobby()
│  ├─ online-context.js           # Firebase app/db, shared session, timing constants
│  ├─ online-identity.js          # Username claim/release + presence
│  ├─ online-room-list.js         # Realtime room browser + room creation
│  ├─ online-rooms.js             # Room view, seating, leave/reset lifecycle
│  └─ online-navigation.js        # View navigation via window hooks
├─ go/
│  └─ go.js                       # Empty placeholder (game disabled)
├─ boardgames-offline-embed.txt   # GENERATED single-file offline build (do not hand-edit)
└─ .gitignore                     # Ignores config.yaml
```

Notes:

- `boardgames-offline-embed.txt` is a bundled single-file version of the app
  (inline CSS/JS, online PvP hidden). Treat it as a **generated artifact**.
- `go/go.js` is intentionally empty. Do not implement Go unless explicitly asked;
  the menu card is disabled.
- `jsconfig.json` and `section10.txt` are **deleted** in the current working tree;
  do not treat them as part of the project.

---

## 3. HTML structure (`index.html`)

`index.html` contains every "view" up front. Views are `<section>` or `<main>`
elements with class `view-section`, toggled by adding/removing `.hidden`
(`display: none !important`).

| Element ID              | Purpose                                              |
| ----------------------- | ---------------------------------------------------- |
| `game-menu`             | Main game selection lobby                            |
| `chess-mode-menu`       | Chinese Chess mode selection                         |
| `gomoku-mode-menu`      | Gomoku mode selection                                |
| `view-online-lobby`     | Online room list / lobby                             |
| `view-room-room`        | Inside an online room (seats, spectators, chat)      |
| `view-chinese-chess`    | Chinese Chess board view                             |
| `view-gomoku`           | Gomoku board view                                    |
| `session-modal`         | Restore previous online session prompt               |
| `username-modal`        | Username entry                                       |
| `request-modal`         | Opponent request (undo/restart/draw)                 |
| `ai-difficulty-modal`   | PvE difficulty selection                             |

The markup is annotated with `#region CELL n: ...` comments. Preserve these.

### Routing / view switching (`main.js`)

Navigation is manual; there is no URL router.

- `hideAllViews()` hides every view.
- `showMainLobby()`, `showChessModeMenu()`, `showGomokuModeMenu()`,
  `showOnlineLobby()`, `showRoomView()` display one view.
- Game entry points:
  - `launchChineseChessLocalPvP()`
  - `launchChineseChessLocalPvE(difficulty)`
  - `launchGomokuLocalPvP()`
  - `launchOnlineChess(roomData, userId, role)`
- `main.js` exposes navigation/launch functions on `window` so online modules can
  call them synchronously:
  `__showRoomRoute`, `__returnToOnlineLobby`, `__showOnlineLobby`,
  `__showChessModeMenu`, `__launchOnlineChess` (and lifecycle hooks
  `__teardownOnlineChess`, `__leaveOnlineRoom` set elsewhere).
- `chinese-chess/online-navigation.js` prefers these window hooks and only falls
  back to dynamic `import('../main.js')`.

---

## 4. Game module architecture

### 4.1 Chinese Chess

The public entry is `chinese-chess/game.js`, a **barrel**:

```js
export { GameController, initChessGame } from './game-controller.js';
export { initOnlineChessGame } from './online-game-controller.js';
export { showToast } from './toast.js';
```

Always import from `./game.js` when you only need the public API; import a
specific module only when you deliberately need its internals.

**Local controller** (`game-controller.js`)

- `class GameController` owns the shared `#chess-board` canvas, buttons, move
  record, status bar, sounds and local rules.
- `initChessGame()` creates the instance.
- Configuration methods: `configureHotseat()`, `configureAI({ aiColor,
  humanColor, difficulty })`.
- Lifecycle / behavior: `undo()`, `cancelPendingAI()`, `teardown()`,
  `renderMoveRecord()`, `copyMoves()`, `renderPlayerNames()`,
  `updatePlayerTurnHighlight()`, `setRestartAttention()`.

**Online controller** (`online-game-controller.js`)

- `initOnlineChessGame(roomData, userId, role)` defines and instantiates an
  `OnlineGameController` that **extends `GameController`**.
- It syncs moves/history/status to Firebase, locks input to the player's colour,
  shows the player name bar / spectator banner, and wires chat + spectator lists.
- It must call `super()` first and must not duplicate listeners already owned by
  the base controller.

**Supporting modules**

| File                       | Responsibility                                              |
| -------------------------- | ----------------------------------------------------------- |
| `rules.js`                 | Constants (`RED='r'`, `BLACK='b'`), initial 10x9 board, move validation, check/flying-general, legal moves |
| `ai.js`                    | `evaluateBoard`, `generateLegalMoves`, `getAIMove`, `findBestMove`; negamax + alpha-beta + quiescence |
| `board.js`                 | `BoardRenderer` — canvas drawing, input coordinate mapping |
| `notation.js`              | `moveToNotation(board, from, to)` in Traditional Chinese    |
| `audio.js`                 | `sounds` singleton (move/capture/check/win)                 |
| `toast.js`                 | `showToast(message, durationMs)`                            |
| `chat.js`                  | `ChatPanel` and `SpectatorList` classes                     |

**Online infrastructure**

| File                       | Responsibility                                              |
| -------------------------- | ----------------------------------------------------------- |
| `online-context.js`        | Single Firebase app/db, shared mutable `session`, timing constants |
| `online-identity.js`       | Username encoding/claim/release, presence updates           |
| `online-room-list.js`      | Realtime room list, stale-room cleanup, `createNewRoom()`   |
| `online-rooms.js`          | Room rendering, seat join/leave, heartbeat, match reset      |
| `online-navigation.js`     | `navigate`, `goToRoomView`, `goToOnlineLobby`               |
| `firebase-normalizers.js`  | Rebuild arrays from Firebase sparse objects                 |

Key shared state (`online-context.js`):

```js
export const session = {
  username, userId, roomId, role, tabActive,
  spectatorEntryActive, spectatorJoinedAt, roomUnsubscribe
};
```

Timing constants (`ONLINE_WINDOW_MS`, `PRESENCE_RETENTION_MS`,
`ROOM_OWNER_GRACE_MS`, `ROOM_CREATE_GRACE_MS`, `ROOM_STALE_MS`) control presence,
room retention and stale-room cleanup. Do not hardcode new magic timeouts; extend
or reuse these constants.

### 4.2 Gomoku

The public entry is `gomoku/game.js`, a **barrel**:

```js
export { GomokuGame, initGomokuGame } from './game-controller.js';
export { initOnlineGomokuGame } from './online-game-controller.js';
export { initOnlineLobby } from './online.js';
```

**Local controller** (`game-controller.js`, currently `game.js`)

- `class GomokuGame` owns the `#gomoku-board` canvas, buttons, move record,
  status bar, sounds and local rules.
- `initGomokuGame()` creates the instance.
- Lifecycle / behavior: `restart()`, `undo()`, `teardown()`, `render()`,
  `renderMoveRecord()`, `copyMoves()`, `updatePlayerTurnHighlight()`,
  `renderPlayerNames()`, `setRestartAttention()`, `triggerOverlay()`.

**Online controller** (`online-game-controller.js`)

- `initOnlineGomokuGame(roomData, userId, role)` defines and instantiates an
  `OnlineGomokuGame` that **extends `GomokuGame`**.
- It syncs moves/history/status to Firebase (under `gomoku-rooms/{roomId}`),
  locks input to the player's colour, shows the player name bar / spectator
  banner, and wires chat + spectator lists.
- It must call `super()` first and must not duplicate listeners already owned
  by the base controller.

**Supporting modules**

| File                       | Responsibility                                              |
| -------------------------- | ----------------------------------------------------------- |
| `configurable-rules.js`    | Constants (`BLACK='b'`, `WHITE='w'`), initial 15x15 board, move validation, win detection, notation |
| `board.js`                 | `BoardRenderer` — canvas drawing, input coordinate mapping |
| `audio.js`                 | `sounds` singleton (move/win)                               |
| `strings.js`               | `STRINGS` + `formatGomokuString`                            |
| `chat.js`                  | `ChatPanel` and `SpectatorList` classes (gomoku-rooms paths) |

**Online infrastructure**

| File                       | Responsibility                                              |
| -------------------------- | ----------------------------------------------------------- |
| `online-context.js`        | Single Firebase app/db, shared mutable `session`, timing constants |
| `online-identity.js`       | Username encoding/claim/release, presence updates           |
| `online-room-list.js`      | Realtime room list, stale-room cleanup, `createNewRoom()`   |
| `online-rooms.js`          | Room view, seat join/leave, heartbeat, match reset          |
| `online-navigation.js`     | `navigate`, `goToRoomView`, `goToOnlineLobby`               |
| `firebase-normalizers.js`  | Rebuild arrays from Firebase sparse objects                 |

Key shared state (`online-context.js`):

```js
export const session = {
  username, userId, roomId, role, tabActive,
  spectatorEntryActive, spectatorJoinedAt, roomUnsubscribe
};
```

Timing constants (`ONLINE_WINDOW_MS`, `PRESENCE_RETENTION_MS`,
`ROOM_OWNER_GRACE_MS`, `ROOM_CREATE_GRACE_MS`, `ROOM_STALE_MS`) control presence,
room retention and stale-room cleanup. Do not hardcode new magic timeouts; extend
or reuse these constants.

**Firebase data paths**

Gomoku uses a separate database tree to avoid conflicts with Chinese Chess:
- `gomoku-rooms/{roomId}` — room metadata (players, status, spectators)
- `gomoku-rooms/{roomId}/gameState` — board, turn, history, moves, result
- `gomoku-rooms/{roomId}/chat` — shared chat messages
- `gomoku-rooms/{roomId}/spectators` — spectator presence
- `gomoku-rooms/{roomId}/request` — undo/restart/draw requests

---

## 5. CSS architecture

`style.css` is an **entry point only**; it contains nothing but ordered `@import`
lines:

```css
@import url('css/base.css');
@import url('css/game.css');
@import url('css/online.css');
@import url('css/chat.css');
@import url('css/mobile.css');
@import url('css/record.css');
@import url('css/gomoku.css');
```

**This order is significant** because the cascade and responsive overrides depend
on it. Put new rules in the most specific existing file rather than appending to
`style.css`. If you genuinely need a new file, add it at the correct position and
explain why.

- `.hidden { display: none !important; }` is the universal visibility toggle.
- `body.online-chess` is used to scope online-only layout/button styles.
- Small-screen overrides belong in `css/mobile.css` (keep tap targets >= 44px).
- Colour palette: dark green shell (`#1e291d`, `#2b3a2a`, `#3b5039`, `#4a6348`),
  gold accents (`gold`/`#ffd700`), red for primary actions (`#d32f2f`).

---

## 6. Guidelines for every AI editor

Follow these rules unless the user explicitly instructs otherwise.

### 6.1 General workflow

1. **Read the relevant files before editing.** Understand the surrounding code,
   imports, and lifecycle before changing anything.
2. Make the **smallest correct change**. Do not refactor unrelated code, rename
   things, reformat whole files, or "clean up" beyond the task.
3. Keep changes **consistent with existing patterns** (naming, structure,
   comments, error handling).
4. **Never invent framework/build tooling.** Do not add `package.json`, a bundler,
   TypeScript, React, etc. unless the user explicitly asks.
5. **Do not add third-party dependencies** by default. The only CDN dependency is
   Firebase 10.8, already used by the online modules.
6. **Update `STRUCTURES.md` when structural changes are made.** If you add/remove
   files, change module boundaries, modify the directory tree, add new views,
   change Firebase data shapes, or alter controller lifecycles, update the
   corresponding sections in this document. **Do not delete large proportions of
   existing content** — only amend the relevant parts.
7. After editing, **verify the affected flow** manually (see 6.11). There is no
   automated test suite.

### 6.2 ES modules and imports

- Use native ES modules (`import` / `export`), `.js` extensions in relative
  import paths (required by the browser).
- Keep `chinese-chess/game.js` as a thin barrel; do not move game logic into it.
- Avoid circular imports. `main.js` is the app entry; game modules may reference
  it only through the `window.__*` hooks or dynamic import, never a static import.
- Use **dynamic import** for mode code that may not be needed immediately
  (`import('./chinese-chess/game.js')`), matching `main.js`.

### 6.3 Controller lifecycle and teardown (critical)

The Chinese Chess local and online controllers **share the same canvas and
buttons**. Failing to tear down causes duplicated click handlers (pieces move
twice) and leaked Firebase listeners.

- Whenever you replace or leave a controller, call `teardown()` (or the matching
  `window.__teardownOnlineChess()` / `window.__leaveOnlineRoom()` hook).
- Local handles live in `main.js` (`localChessGame`, `activeChessGame`,
  `localGomokuGame`, `activeGomokuGame`). Preserve this bookkeeping when adding
  new launch paths.
- Gomoku: always call `teardownGomoku()` before starting a new Gomoku match or
  leaving the Gomoku view.
- If you add a window event listener, canvas listener, interval, or Firebase
  `onValue` subscription, **remove it in `teardown()`**.
- Clear button handlers with `el.onclick = null` (as `main.js` does) before
  re-binding, or use named handlers you can remove.

### 6.4 Routing and views

- Add new screens as `.view-section` elements and include them in
  `hideAllViews()`.
- Switch views only through the existing `show*` functions.
- If an online module needs to navigate, call the appropriate `window.__*` hook
  (via `online-navigation.js`) rather than importing `main.js` directly.
- Keep `__showRoomRoute`, `__returnToOnlineLobby`, `__showOnlineLobby`,
  `__showChessModeMenu`, `__launchOnlineChess` exports/hooks in sync if you change
  names.

### 6.5 Canvas and rendering

- One `BoardRenderer` per canvas element; do not draw to the same canvas from two
  controllers simultaneously.
- Handle high-DPI scaling and resize in the renderer, not in feature code.
- Keep DOM ids used by JS stable. Before renaming or removing an id, grep for it
  across `index.html`, `main.js`, `chinese-chess/`, and `gomoku/`.

### 6.6 Firebase / online rules

- Reuse `db`, `session`, and the timing constants from `online-context.js`.
- Do **not** create a second Firebase app or duplicate `initializeApp` calls.
- Username is the real identity; `userId` is generated per page load. Do not
  share or persist `userId` across tabs (see comments in `online-context.js`).
- When reading room data, always pass it through
  `firebase-normalizers.js` (`normalizeBoard`, `normalizeHistory`,
  `normalizeMoves`) because Firebase strips `null`s and turns arrays into
  string-keyed objects.
- If you change the Firebase data shape, update **both** the writer and the
  reader/normalizer, and check the room list, room view, and match controllers
  together. Database security rules are not in this repo; mention external rule
  changes to the user rather than assuming they exist.
- Clean up listeners: keep exactly one room subscription (`session.roomUnsubscribe`)
  and unsubscribe when leaving a room.
- Preserve presence/room-cleanup behavior. Do not lower the grace windows without
  considering stale-room deletion and duplicated-tab edge cases.

### 6.7 HTML IDs, events and DOM

- Prefer `addEventListener` for persistent handlers; use direct `el.onclick`
  only for handlers that must be replaceable/cleared (existing pattern).
- Keep all required ids present in `index.html`; JS uses many direct
  `getElementById` lookups and silently guards missing elements. A missing id
  often means a feature silently stops working.
- Keep modals closed by default (`hidden` class).
- Do not move `script type="module" src="main.js"`; it must remain at the end of
  `<body>`.

### 6.8 CSS rules

- Add styles to the correct partial under `css/`, not to `style.css`.
- Do not reorder `@import` lines without a strong reason; order controls cascade.
- Use `.hidden` for visibility, and keep online-only styles under
  `body.online-chess` where the existing code does.
- Keep responsive behavior working down to small phones; verify both desktop and
  narrow layouts if you touch layout.
- Do not use `!important` unless toggling visibility (`.hidden`) or unavoidable.

### 6.9 Localization and encoding

- All user-facing text is **Traditional Chinese (zh-Hant)**. Keep it that way and
  match the existing tone/terms (e.g. 對局桌, 紅方, 黑方, 旁觀者, 悔棋).
- Save files as **UTF-8**. Do not let editors rewrite Chinese text into mojibake.
- Some files contain `// #region ...` / `// #endregion` markers. Keep them; they
  document structure.
- Comments may be English or Traditional Chinese; match the file's existing
  language.

### 6.10 Generated and placeholder files

- Do **not** hand-edit `boardgames-offline-embed.txt`. It is a generated bundle
  (inlined CSS/JS, online PvP hidden). If it must change, regenerate it and tell
  the user how.
- Leave `go/go.js` empty and the Go menu card disabled unless Go is explicitly
  requested.
- Do not resurrect deleted `jsconfig.json` / `section10.txt` unless asked.

### 6.11 Verification checklist

There is no test/lint command. Before declaring work done, serve the app and check
the affected path:

1. Start a static server (`python -m http.server 8000`) and open the app.
2. Main lobby renders; enable/disable states are correct.
3. Chinese Chess local hotseat: moves, flip toggle, undo, restart, move record,
   copy.
4. Chinese Chess PvE: difficulty modal, AI reply, cancel when leaving.
5. Chinese Chess online: lobby identity modal, create/join room, seating,
   spectator mode, chat, move sync between two tabs, leave/reset.
6. Gomoku local: moves, win detection, undo, restart, move record, copy.
7. Gomoku online: lobby identity modal, create/join room, seating,
   spectator mode, chat, move sync between two tabs, leave/reset, undo/restart/draw requests.
8. Navigating in/out repeatedly does **not** duplicate moves or leak listeners.
9. No new console errors; responsive layout still works on a narrow viewport.

### 6.12 Git and secrets

- Do not commit unless the user explicitly asks.
- Inspect `git status` / `git diff` before committing; stage only intended files.
- Never commit secrets or credentials. The Firebase config in `online-context.js`
  is public client configuration, not a secret; do not add private keys.
- Preserve the existing `.gitignore` intent (currently ignores `config.yaml`).

### 6.13 Code style conventions

- 2-space indentation, semicolons, mostly single quotes in JS.
- Prefer `const`/`let`; avoid `var`.
- Use named exports; use classes for stateful controllers/renderers/widgets and
  plain functions for helpers.
- Guard DOM lookups (`if (el) ...`) as the existing code does.
- Keep public entry points thin and put logic in the dedicated module.
- Do not add comments unless they explain non-obvious behavior; do not strip
  existing explanatory comments.

---

## 7. Quick reference: common tasks

| Task | Where to work |
| ---- | ------------- |
| Add a new screen | `index.html` view section + `main.js` show function + `hideAllViews` + CSS partial |
| Change Chinese Chess rules | `chinese-chess/rules.js` (keep `ai.js` move generation consistent) |
| Change AI strength | `chinese-chess/ai.js` (`getAIMove` / search depth / evaluation) |
| Change online room behavior | `online-rooms.js`, `online-room-list.js`, `online-context.js` timing |
| Change online identity/presence | `online-identity.js`, `online-context.js` |
| Change chat UI | `chinese-chess/chat.js` + `css/chat.css` |
| Change Gomoku rules/board size | `gomoku/configurable-rules.js` |
| Change Gomoku online room behavior | `gomoku/online-rooms.js`, `gomoku/online-room-list.js`, `gomoku/online-context.js` timing |
| Change Gomoku chat UI | `gomoku/chat.js` + `css/chat.css` |
| Change global layout/buttons | `css/base.css` |
| Change small-screen layout | `css/mobile.css` |
| Rebuild the offline bundle | Regenerate `boardgames-offline-embed.txt` (do not hand-edit) |

---

## 8. Golden rules (summary)

1. **No new build tooling or dependencies** without explicit permission.
2. **Tear down** every controller/listener when leaving a game or view.
3. **Serve over HTTP**; ES modules do not work from `file://`.
4. **Keep the barrel** (`chinese-chess/game.js`) and module boundaries intact.
5. **Normalize Firebase data**; never assume arrays survive the round-trip.
6. **Reuse `online-context.js`** session and timing constants.
7. **Add CSS to the right partial**; never reorder imports casually.
8. **Keep DOM ids and window hooks in sync.**
9. **Preserve Traditional Chinese UI and UTF-8 encoding.**
10. **Verify the full affected flow** in a browser before finishing.
