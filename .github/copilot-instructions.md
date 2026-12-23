# Copilot instructions

## Project layout

- `extension/` is an unbundled Manifest V3 Chromium extension. It has no build step or framework.
- `server/` is a small Node.js WebSocket relay. It uses CommonJS and the `ws` package.
- `extension/test-page/e2e/` contains Playwright end-to-end tests and its own `package.json`.
- `docs/superpowers/` contains design specifications and implementation plans for existing behavior.
- `render.yaml` defines the Render deployment; the service runs `npm start` from `server/`.

Read `README.md` before changing room, synchronization, or extension behavior; it explains the data flow and the known engineering constraints.

## Build and test

There is no extension build. Load `extension/` as an unpacked Chromium extension.

Install and run the relay:

```sh
cd server
npm install
npm start
```

Run the relay unit suite:

```sh
cd server
npm test
```

Run one relay test file or test name:

```sh
cd server
node --test server.test.js
node --test --test-name-pattern="join gives welcome" server.test.js
```

Run all extension unit tests:

```sh
node --test "extension/*.test.js"
```

Run one extension test file or test name:

```sh
node --test extension/sync.test.js
node --test --test-name-pattern="drift" extension/sync.test.js
```

There is no lint script or lint configuration.

Run the local test page:

```sh
node extension/test-page/serve.js
```

Its default URL is `http://127.0.0.1:8000`. Optional arguments are `port` and `folder`; set `SLOW_SEEK_MS` to simulate slow range-request seeks.

For Playwright end-to-end tests:

```sh
cd extension/test-page/e2e
npm install
npx playwright install chromium
npm run sync
npm run popup
```

The E2E scripts start their own local relay and test server and launch real Chromium profiles. They take several minutes and use their own dependencies from `extension/test-page/e2e/node_modules/`.

## Architecture

The runtime is split across four components:

1. `background.js` is the MV3 service worker. It owns the WebSocket connection, persists join settings in `chrome.storage.local`, stores the elected frame per tab in `chrome.storage.session`, and relays messages between popup/content scripts and the relay.
2. `content.js` runs in all frames because `manifest.json` declares `all_frames: true`. It finds one active video, hooks playback events, applies remote actions, and renders the in-page pill/toasts.
3. `sync.js` implements the leader/follower state machine, echo suppression, drift correction, buffering holds, late join state exchange, duration-based video mismatch detection, and simultaneous-action sequencing.
4. `server/server.js` is the stateless relay. It validates JSON, assigns client IDs, groups sockets into rooms, forwards `event` messages to peers, publishes member lists, and handles protocol heartbeats.

Cross-frame election is important: `background.js` uses `frames.js` to choose the best frame for each tab, based on video duration and visible area. Only the elected frame sends and receives room events. `video-finder.js` chooses the real video within a frame, preferring known finite duration and then larger visible area.

The WebSocket protocol is JSON with these relevant message types:

- `join`, `leave`: room membership.
- `welcome`, `members`: room state.
- `event`: playback or synchronization state.
- `ping`, `pong`: connection health.

Keep the relay protocol and client event shapes aligned across `connection.js`, `background.js`, `content.js`, and `sync.js`.

## Conventions

- Extension JavaScript is loaded as classic scripts and IIFEs. Browser globals use stable namespaces such as `WTSync`, `WTConnection`, `WTFinder`, `WTFrames`, and `WTConfig`.
- Files that must run under both Chrome and `node:test` expose the same API through `globalThis` and `module.exports` when present.
- `background.js` explicitly imports scripts with `importScripts("config.js", "connection.js", "frames.js")`; update that order and `manifest.json` when dependencies change.
- Content-script messages to the service worker use `{ to: "bg", ... }`. Tab/frame replies and popup status messages use the runtime message shape understood by `background.js` and `popup.js`.
- `chrome.storage` is the persistent state boundary: join configuration and enabled sites use `chrome.storage.local`; elected tabs use `chrome.storage.session` where available.
- Site activation is controlled by `video-finder.js`: `cinejoy.pk` and its subdomains, plus `localhost`, are always enabled; other hosts must be explicitly enabled in the popup.
- Replay and echo behavior is intentionally stateful. Applied remote actions must pass through `sync.js`, and seek echo handling in `content.js` may intentionally differ from ordinary play/pause/seek echo windows.
- Tests use Node's built-in `node:test` and `node:assert`/`node:assert/strict`; mocks should be injected where the implementation exposes timer, socket, or clock factories.
