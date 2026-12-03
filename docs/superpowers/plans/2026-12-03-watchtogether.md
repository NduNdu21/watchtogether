# WatchTogether Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Chromium extension + tiny WebSocket relay that keeps play/pause/seek in sync between two laptops watching the same movie on cinejoy.pk.

**Architecture:** A content script in every frame finds the movie `<video>` (only when the top page is cinejoy.pk), feeds local events into a pure sync controller (`sync.js`), and applies the controller's actions. A background service worker owns the WebSocket to a Node `ws` relay that forwards messages between members of a room. The popup joins/leaves rooms and shows status.

**Tech Stack:** Chrome Manifest V3 (plain JS, no bundler), Node 20+ (local: v24), `ws`, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-03-watchtogether-design.md`

## Global Constraints

- Targets Vivaldi and Brave (Chromium), MV3, installed via "Load unpacked". No build step.
- Content script is dormant unless the top-level page hostname is `cinejoy.pk` or ends with `.cinejoy.pk`.
- Drift threshold: 2 seconds. Heartbeat every 3 seconds. Socket ping every 20 seconds.
- Toast shows ~2 seconds, only for the *other* person's actions. Copy: `⏸ <name> paused at H:MM:SS`, `▶ <name> pressed play`, `⏩ <name> jumped to H:MM:SS`.
- Popup visual style: dark (`#1c1b22`), pink→purple gradient accent (`#ff6b8b → #a46bff`), per the mockup at `.superpowers/brainstorm/*/content/ui-overview.html`.
- Server keeps no playback state; listens on `$PORT` (default 8787); `GET /` → `200 ok`.
- Nothing deployed to Render without the user's explicit go-ahead.
- `extension/sync.js` must load both as a classic content script (sets `globalThis.WTSync`) and via `require()` in Node tests.

## Review Focus

1. **Ad clip or player swap before the movie** — the controlled video must be the movie (longest finite duration), and a replaced `<video>` element must be re-picked. → test in Task 3.
2. **Partner joins mid-movie** — the joiner jumps to the current time/paused state. → test in Task 2.
3. **Both press pause/seek at nearly the same moment** — no ping-pong loop; settles in one round. → test in Task 2.
4. **Wi-Fi drops mid-movie** — the worker reconnects and rejoins the same room without the user reopening the popup. → test in Task 4.
5. **Render cold start (~30 s)** — popup shows "Connecting…" (not an error) while the socket retries. → manual check in Task 4.

---

### Task 1: Project setup + relay server

**Files:**
- Create: `.gitignore` (`node_modules/`, `.superpowers/`, `.DS_Store`)
- Create: `server/package.json` (`"type": "commonjs"`, dep `ws@^8`, script `"test": "node --test"`, `"start": "node server.js"`)
- Create: `server/server.js`
- Test: `server/server.test.js`

**Interfaces:**
- Produces: `createServer({ port }) → Promise<{ port: number, close(): Promise<void> }>` exported from `server/server.js`; running `node server.js` starts it on `process.env.PORT || 8787`.
- Wire protocol (all JSON):
  - client→server: `{type:"join", room, name}`, `{type:"leave"}`, `{type:"event", event:{...}}`, `{type:"ping"}`
  - server→client: `{type:"welcome", id}`, `{type:"members", members:[{id,name}]}`, `{type:"event", from:{id,name}, event:{...}}`, `{type:"pong"}`

- [ ] **Step 1:** `git init`, write `.gitignore`, `cd server && npm init -y && npm i ws` then set the package.json fields above.
- [ ] **Step 2: Write failing tests** in `server/server.test.js` using real `ws` clients against `createServer({port:0})`:
  - `GET /` returns status 200 body `ok`.
  - `join` → client receives `welcome` with a string id, then `members` with itself.
  - two clients join `"movienight"` → both receive `members` of length 2 with both names.
  - client A sends `event {kind:"pause", time:12}` → B receives `{type:"event", from:{id:A.id, name:"A"}, event:{kind:"pause", time:12}}`; A receives nothing.
  - client in room `"other"` never receives events from `"movienight"`.
  - A closes socket → B receives `members` of length 1. Empty rooms are deleted.
  - `ping` → `pong`.
  - malformed JSON is ignored (server stays up; next valid message works).
- [ ] **Step 3:** Run `cd server && npm test` — expect failures (module missing).
- [ ] **Step 4:** Implement `server/server.js`: `http.createServer` for `/`, `WebSocketServer({ server })`, rooms as `Map<string, Set<ws>>`, ids via `crypto.randomUUID()`. A socket in one room at a time; re-`join` moves it.
- [ ] **Step 5:** Run `npm test` — all pass.
- [ ] **Step 6:** Commit `feat: websocket room relay server`.

### Task 2: Sync controller (pure logic)

**Files:**
- Create: `extension/sync.js`
- Test: `extension/sync.test.js` (run with `node --test extension/`)

**Interfaces:**
- Produces `WTSync.createSync({ now = Date.now, driftThreshold = 2, echoWindowMs = 800 }) → controller`:
  - `controller.onLocal(kind, {time, paused}) → OutEvent | null` — kind ∈ `"play"|"pause"|"seek"|"buffering"|"ready"`. Returns the event to broadcast, or `null` if it is an echo of an action we just applied.
  - `controller.onRemote(event, fromName) → Action[]` — `Action` is `{type:"play", time}`, `{type:"pause", time}`, `{type:"seek", time}`, or `{type:"toast", text}`.
  - `controller.heartbeat({time, paused}) → OutEvent | null` — returns `{kind:"state", time, paused}` only when this side is leader.
  - `controller.joinRequest() → OutEvent` — `{kind:"request-state"}`.
  - `controller.isLeader → boolean`.
  - `controller.setLocalTime(time)`, `controller.setPaused(bool)` — content script keeps these current from `timeupdate`/`play`/`pause`.
  - Action union also includes `{type:"reply", event: OutEvent}` (send this event back to the room).
- `OutEvent` shapes: `{kind:"play", time}`, `{kind:"pause", time}`, `{kind:"seek", time, paused}`, `{kind:"buffering"}`, `{kind:"ready"}`, `{kind:"state", time, paused}`, `{kind:"request-state"}`.
- Also exports `WTSync.formatTime(seconds) → "H:MM:SS"` (`3733 → "1:02:13"`, `65 → "0:01:05"`).
- Rule: every Action of type play/pause/seek that `onRemote` returns registers an expected local echo; a matching `onLocal` (same kind, `|time diff| < 1`) within `echoWindowMs` returns `null` and is consumed once.

- [ ] **Step 1: Write failing tests** (inject a fake `now`):
  - `formatTime` cases above.
  - local user pause → returns `{kind:"pause", time:10}`, `isLeader === true`.
  - remote pause at 10 → actions `[{type:"pause",time:10},{type:"toast",text:"⏸ Sam paused at 0:00:10"}]`, `isLeader === false`; subsequent `onLocal("pause",{time:10})` → `null`; a second identical `onLocal` → non-null (consumed once).
  - echo expires: same as above but `now` advanced 1000 ms → `onLocal` returns non-null.
  - remote seek to 600 (paused:false) → includes `{type:"seek",time:600}` and toast `"⏩ Sam jumped to 0:10:00"`; local `seek` at 600 echo suppressed.
  - **simultaneous pause (Review Focus 3):** A: `onLocal("pause",{time:10})` → out event. Then A: `onRemote({kind:"pause",time:10.3},"Sam")` while `setPaused(true)` → returns `[{type:"seek",time:10.3},{type:"toast",...}]` (already paused, so no pause action); the resulting local `seek` at 10.3 → `null`. A emits nothing further.
  - drift: follower with `setLocalTime(97)` receives `state {time:100, paused:false}` → `[{type:"seek", time:100}]`, no toast. With `setLocalTime(99)` → `[]`.
  - leader ignores incoming `state` (returns `[]`).
  - `heartbeat` returns null for follower, `state` for leader.
  - **late joiner (Review Focus 2):** side with `setLocalTime(300)`, `setPaused(false)`: `onRemote({kind:"request-state"})` → `[{type:"reply", event:{kind:"state", time:300, paused:false}}]`. A fresh controller (never synced) receiving that `state` → `[{type:"seek",time:300},{type:"play",time:300}]`.
  - buffering: remote `buffering` while playing → `[{type:"pause", time}, {type:"toast", text:"Waiting for Sam to load…"}]`, `isLeader` unchanged; then remote `ready` → `[{type:"play", time}]`. If intended state was paused, `ready` → `[]`.
  - local `buffering`/`ready` return `{kind:"buffering"}` / `{kind:"ready"}` and never change leader.
- [ ] **Step 2:** `node --test extension/` — fails.
- [ ] **Step 3:** Implement `extension/sync.js` as an IIFE assigning `globalThis.WTSync` and, if `typeof module !== "undefined"`, `module.exports`. Track: `localTime`, `paused`, `intendedPaused`, `isLeader`, `synced` (false until first state/user event), `remoteBuffering` (bool), `expected` list of `{kind,time,at}`.
- [ ] **Step 4:** Tests pass.
- [ ] **Step 5:** Commit `feat: pure sync controller`.

### Task 3: Find the movie video (spike on cinejoy.pk first)

**Files:**
- Create: `extension/manifest.json`, `extension/video-finder.js`
- Create: `extension/test-page/index.html` (a page with a 10 s and a long `<video>` using any public sample MP4, plus a button that swaps the long video element)
- Test: `extension/video-finder.test.js`

**Interfaces:**
- Produces `WTFinder.isCinejoyContext(loc = location) → boolean` — true if `loc.hostname` (top frame) or `loc.ancestorOrigins[last]` hostname is `cinejoy.pk`/`*.cinejoy.pk`. Also true for `localhost` (for the test page).
- Produces `WTFinder.pickVideo(videos: HTMLVideoElement[]) → HTMLVideoElement | null` — longest finite `duration`; ties → largest `clientWidth*clientHeight`; ignores `NaN`/`Infinity` durations unless nothing else exists.
- Produces `WTFinder.watch(doc, onVideo: (video|null) => void) → stop()` — MutationObserver + `loadedmetadata` listener; calls `onVideo` when the picked element changes.
- Manifest (MV3): `name "WatchTogether"`, `permissions ["storage"]`, `host_permissions ["<all_urls>"]`, `background.service_worker "background.js"`, `action.default_popup "popup.html"`, `content_scripts: [{matches:["<all_urls>"], all_frames:true, js:["sync.js","video-finder.js","content.js"], run_at:"document_idle"}]`. Create empty `background.js`, `content.js`, `popup.html` stubs so it loads.

- [ ] **Step 1: Spike (manual, throwaway).** Temporary `content.js` logs `isCinejoyContext()`, frame URL, and found videos' durations. Load unpacked in Vivaldi, open a movie on cinejoy.pk, check the console of each frame. **Record in the commit message:** which frame origin holds the video, and whether ads use separate `<video>` elements. If no frame can see the video (e.g. closed shadow DOM, canvas player, or `ancestorOrigins` empty), stop and report to the user before continuing.
- [ ] **Step 2: Write failing tests** for `pickVideo` with plain objects `{duration, clientWidth, clientHeight}`: picks 5400 over 15 (**Review Focus 1**); ignores NaN; returns null for `[]`; for `isCinejoyContext` with fake locations: `cinejoy.pk` true, `www.cinejoy.pk` true, iframe with `ancestorOrigins:["https://cinejoy.pk"]` true, `evilcinejoy.pk` false, `example.com` false.
- [ ] **Step 3:** Run — fails. Implement `video-finder.js` (same dual-export pattern as sync.js). Run — passes.
- [ ] **Step 4:** Commit `feat: video finder` (include spike findings).

### Task 4: Background worker + popup

**Files:**
- Create: `extension/background.js`, `extension/popup.html`, `extension/popup.js`, `extension/popup.css`, `extension/icons/icon-128.png` (simple gradient square)
- Create: `extension/connection.js` (pure reconnect/state logic, testable) — loaded in background via `importScripts("connection.js")`
- Test: `extension/connection.test.js`

**Interfaces:**
- `chrome.storage.local` keys: `name`, `room`, `serverUrl` (default `"ws://localhost:8787"` until deployed), `joined` (bool).
- Runtime messages (content/popup → background): `{to:"bg", type:"join", room, name}`, `{to:"bg", type:"leave"}`, `{to:"bg", type:"event", event}`, `{to:"bg", type:"status?"}`.
- Background → popup/content (`chrome.runtime.sendMessage` to popup; `chrome.tabs.sendMessage(tabId, msg)` to all frames of tabs that registered via `{to:"bg", type:"hello"}`): `{type:"status", status:"idle"|"connecting"|"connected", room, members:[{id,name}], selfId}`, `{type:"event", from, event}`.
- `WTConnection.createConnection({ makeSocket(url) , setTimer, clearTimer }) → { connect(url, room, name), leave(), send(event), onStatus(cb), onEvent(cb) }` — backoff 1s, 2s, 4s, max 10s; on (re)open sends `join`; pings every 20 s.

- [ ] **Step 1: Write failing tests** with a fake socket/timers: connect → status `connecting` → on open sends `{type:"join",room,name}` → `members` message → status `connected` with members. **Socket closes unexpectedly (Review Focus 4)** → status `connecting`, reconnect scheduled at 1000 ms, then 2000 ms on second failure; on reopen re-sends `join` with same room. `leave()` closes and does *not* reconnect. Ping sent every 20000 ms while open.
- [ ] **Step 2:** Run — fails. Implement `connection.js`. Run — passes.
- [ ] **Step 3:** Implement `background.js`: on startup, if `joined` in storage, reconnect. Track registered tabs; forward events from content scripts to the socket and server events to tabs.
- [ ] **Step 4:** Implement popup per mockup states: *not joined* (name, room code, Join, "Advanced" `<details>` with server URL), *connecting* (amber dot, "Connecting… (the server may take ~30 s to wake up)" — **Review Focus 5**), *connected* (green dot, "Synced · room X", member list, Leave). Amber "Waiting for X to load…" state is driven by a `buffering` event relayed to the popup.
- [ ] **Step 5: Manual check:** `cd server && npm start`; load unpacked in two Vivaldi profiles; join same room in both → both show 2 members. Stop the server → both show Connecting…; restart → both reconnect to the same room without touching the popup.
- [ ] **Step 6:** Commit `feat: background connection and popup`.

### Task 5: Content script wiring + overlay

**Files:**
- Create: `extension/content.js` (replace spike), `extension/overlay.css` (add to manifest `content_scripts.css`)

**Interfaces:**
- Consumes: `WTSync.createSync`, `WTFinder.isCinejoyContext/watch`, background messages from Task 4.

- [ ] **Step 1:** Implement `content.js`: exit immediately unless `isCinejoyContext()`. When `watch` yields a video, send `{to:"bg",type:"hello"}`, attach listeners: `play`/`pause`/`seeked`/`waiting`/`playing`/`canplay`/`timeupdate` → `setLocalTime`/`setPaused` + `onLocal(...)` → if non-null send to bg. Every 3 s, `heartbeat()` → send if non-null. On bg `event` → `onRemote(event, from.name)` → apply actions (`video.currentTime = t`, `video.play()`, `video.pause()`, `reply` → send, `toast` → show). On status `connected` with a newly joined self, send `joinRequest()`.
- [ ] **Step 2:** Overlay: corner pill "Synced with <other member name>" (green dot; amber while buffering; hidden when not in a room), centre toast for 2 s. Mount inside `document.fullscreenElement || document.body` and re-parent on `fullscreenchange` so it shows in fullscreen; pill fades after 3 s of no mouse movement while fullscreen. All styles prefixed `wt-` to avoid clashing with the site.
- [ ] **Step 3: Manual end-to-end on the test page** (two profiles, local server): pause/play/seek on either side mirrors within ~1 s with a toast on the other side only; throttle one profile's network in DevTools to trigger buffering → other side pauses with "Waiting for…" and resumes; join the second profile 30 s into playback → it jumps to the right spot; both hit pause together → no flapping.
- [ ] **Step 4:** Repeat Step 3's checks on cinejoy.pk.
- [ ] **Step 5:** Commit `feat: content script sync and overlay`.

### Task 6: Deploy + setup guide

**Files:**
- Create: `README.md`, `render.yaml` (web service, `rootDir: server`, `buildCommand: npm install`, `startCommand: npm start`, plan free)
- Modify: `extension/background.js` default `serverUrl` → deployed `wss://…onrender.com`

- [ ] **Step 1:** Ask the user before deploying. On yes, deploy the `server/` folder to Render free web service (via the Render connector, from a GitHub repo the user chooses). Verify `curl https://<service>.onrender.com/` → `ok`.
- [ ] **Step 2:** Update default `serverUrl`; re-run the Task 5 Step 3 checks against the deployed server.
- [ ] **Step 3:** Write `README.md`: what it is; partner setup in plain steps for Brave (download folder → `brave://extensions` → Developer mode → Load unpacked → pin icon → enter name + same room code); movie-night routine; "first connection can take ~30 s"; how to run the server locally; how to change things.
- [ ] **Step 4:** Commit `docs: setup guide and render deploy`.
