# WatchTogether — Design

Date: 2026-12-03

## Intent

Two people in a long-distance relationship watch movies together on cinejoy.pk while on FaceTime. Today they sync by hand ("3, 2, 1, play"), which is tedious and drifts. Paid watch-party apps exist; the goal is a free, self-owned tool they can change whenever they like.

Success: on movie night, both join a room once, and from then on play / pause / seek on either laptop is mirrored on the other without thinking about it.

## Goals

- Mirror play, pause and seek between two laptops watching the same cinejoy.pk movie.
- Handle buffering: if one side stalls, both pause; resume together when both are ready.
- Correct drift: keep the two players within ~2 seconds automatically.
- One-click rejoin: name, room code and server URL remembered.
- Clear feedback on the video (status pill, "Partner paused at 1:02:13" toast).
- Free to run.

## Non-goals (v1)

- Chat, voice or video (FaceTime covers it).
- Accounts / login.
- More than two people (the protocol shouldn't preclude it, but it's only designed and tested for two).
- Sites other than cinejoy.pk.
- Safari / Firefox support, mobile.
- Streaming the video file itself between users.

## Anti-goals

- Fighting the user: two players "correcting" each other in a loop, or a remote command echoing back and re-triggering itself.
- Breaking the site's normal playback when not in a room.
- Anything that costs money or needs an app store.

## Constraints

- Browsers: Vivaldi (user) and Brave (partner) — both Chromium. Target Chrome Manifest V3; install as an unpacked extension ("Load unpacked").
- Both on laptops.
- cinejoy.pk likely plays video inside an embedded player iframe on a different origin. The extension must find and control a `<video>` element inside cross-origin iframes.
- Free hosting.

## Approaches considered

1. **Tiny WebSocket relay on Render free tier (chosen).** ~50–100 lines of Node. Both clients connect to `wss://…/` and join a room by code; server forwards messages to others in the room. Reliable on all networks; the user owns it. Trade-off: free instances sleep when idle, so the first connection of the night takes ~30 s.
2. **Peer-to-peer WebRTC via PeerJS's public broker.** No server to host, but fails on some NATs without a TURN server and depends on a free third-party service.
3. **Relay on the user's laptop via a tunnel (Tailscale/ngrok).** Fully local, but the laptop must be on and running it every movie night.

Chosen: (1), for reliability and ownership. The server URL is a setting, so (3) remains possible later with no code changes.

## Design

### Components

```
extension/        Chromium MV3 extension
  manifest.json
  popup.html/js   join/leave UI, status
  background.js   service worker: owns the WebSocket, relays to/from content script
  content.js      runs in every frame; finds the <video>, applies/sends sync events, draws overlay
  sync.js         pure sync logic (testable without a browser)
server/           Node + `ws` relay
  server.js
  package.json
README.md         setup guide (including for the partner)
```

### UI (as shown in the approved mockup)

- **Popup**, dark theme with pink→purple accent. States: *not joined* (name, room code, Join), *connected* (status line, member list with green dots, Leave), *waiting* (amber dot, "Waiting for Partner to load…"). An "Advanced" fold holds the server URL.
- **Overlay on the video**: corner pill "Synced with <partner>" (fades after a few seconds in fullscreen, reappears on mouse move); a centre toast for ~2 s whenever the *other* person plays, pauses or seeks ("⏸ Partner paused at 1:02:13").

### Finding the video

- Content script is injected into all frames (`all_frames: true`) on all URLs, but stays dormant unless the top-level page is cinejoy.pk (checked via `location.ancestorOrigins` in iframes, or `location.hostname` in the top frame).
- Pick the `<video>` with the longest finite duration (skips short ad clips); re-scan via `MutationObserver` when the player swaps elements.
- Only the frame holding the chosen video talks to the background worker.

### Connection

- Background service worker owns one WebSocket to the server; reconnects with backoff. Popup and content script talk to it via `chrome.runtime` messaging.
- MV3 workers can be suspended; keep the socket alive with a periodic ping (every ~20 s) while in a room, which also keeps the worker alive.

### Protocol (JSON over WebSocket)

Client → server: `join {room, name}`, `leave`, and `event {...}`.
Server → client: `members [{id, name}]`, and forwarded `event` from others (with sender id/name).

Event kinds: `play {time}`, `pause {time}`, `seek {time, paused}`, `buffering`, `ready`, `state {time, paused}` (periodic heartbeat, every 3 s), `request-state` (sent by a new joiner).

The server keeps no playback state: it only tracks room membership and forwards messages.

### Sync rules

- **Echo suppression:** when applying a remote command, mark it as expected; the resulting local `play/pause/seeked` event is swallowed instead of re-broadcast.
- **Late joiner** sends `request-state`; whoever is already there replies with `state`, and the joiner jumps to it.
- **Leader for drift:** whoever performed the last user action is the leader. Only the follower corrects drift: if `|local − (leaderTime + elapsed since message)| > 2 s`, it seeks. This prevents the two sides correcting each other in a loop.
- **Buffering:** on `waiting`, send `buffering`; others pause (without that counting as a user action). When the stalled side fires `canplay`/`playing`, send `ready`; if the intended state is playing, everyone resumes from the same time.

### Server

- Node 20 + `ws`. Rooms are an in-memory `Map<code, Set<socket>>`. Responds to HTTP GET `/` with "ok" (Render health check). Listens on `$PORT`.
- Deployed to Render free web service. Deployment happens only after the user confirms (it's their Render account).

### Testing

- Unit tests for `sync.js` (echo suppression, leader/drift decision, buffering state machine) and the server's room relay (Node's built-in test runner).
- Manual end-to-end: two browser profiles on one machine against a local server, first on a plain test page with a `<video>` element, then on cinejoy.pk.
- An early spike task: confirm on cinejoy.pk that the content script can reach the video inside the player iframe. If it can't, revisit before building the rest.

## Left to the builder

- Exact visual polish within the mockup's style.
- Reconnect/backoff timings, toast durations.
- Whether to gitignore `.superpowers/`. (Yes.)
