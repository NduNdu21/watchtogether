# WatchTogether

A Chromium browser extension and a small WebSocket relay that keep a video in sync between two people. Each person streams the video on their own laptop. When one presses play, pauses or skips ahead, the other player follows within a fraction of a second. I built it for long-distance movie nights over FaceTime.

![Ann presses play and jumps ahead, Bob pauses; both players stay in step](docs/media/sync-demo.gif)

<p>
  <img src="docs/media/popup-join.png" alt="Popup: enter a name and a room code" width="280">
  <img src="docs/media/popup-room.png" alt="Popup: synced in room movienight with Ann and Bob" width="280">
</p>

**Stack:** JavaScript (Manifest V3 extension, no framework, no build step), Node.js with `ws` for the relay, `node:test` for unit tests, Playwright for end-to-end tests, Render for hosting.

## How it works

```mermaid
flowchart LR
  subgraph A["Ann's browser"]
    PA[Popup] <--> BA[Background<br/>service worker]
    BA <--> CA[Content script<br/>on the video page]
  end
  subgraph B["Bob's browser"]
    PB[Popup] <--> BB[Background<br/>service worker]
    BB <--> CB[Content script<br/>on the video page]
  end
  BA <-- WebSocket --> R[(Relay server<br/>Node.js on Render)]
  BB <-- WebSocket --> R
```

- **Content script:** finds the movie on the page, listens to the `<video>` element's play, pause and seek events, and applies what the other person did. It also draws the status pill and toasts.
- **Background service worker:** owns the single WebSocket connection, so the connection survives page reloads and the popup closing. It passes messages between the popup, the page and the relay.
- **Relay:** a stateless room server of about 100 lines. It forwards each message to the other people in the room and tells everyone who is present. It never sees the video, only small JSON events such as `{kind: "pause", time: 185.2}`.

## Engineering notes

Keeping two independent players in step is harder than forwarding "play" and "pause":

- **Echo suppression.** Applying a remote pause fires a local `pause` event, which would be sent back and bounce forever. Each applied action is recorded and its echo is consumed within a short window.
- **Simultaneous actions.** If both people press something at the same moment, each message carries a sequence number and the last peer action it had seen. A true tie goes to the lower client id. A message sent in reaction to the other person's action is applied as normal.
- **Drift correction.** The current leader sends a heartbeat every 3 s. A follower more than 2 s off seeks to catch up. Slow seeks on a streaming site are protected so the next heartbeat doesn't undo them, a bug that only showed up on a real site.
- **Buffering.** When one player stalls, the other holds until it reports ready, so nobody races ahead.
- **Late joiners and reconnects.** A client that (re)connects asks for the room's state and jumps to it. Dropped connections retry with exponential backoff and ±20% jitter. Dead sockets are detected with application-level pings in the extension and protocol pings on the relay.
- **Finding the real video.** Streaming pages often hold several videos (ads, previews) spread across iframes. The extension picks the longest video with a known duration, using on-screen size to break ties, and chooses between frames the same way. Two people on different videos (say, different episodes) are detected by comparing durations, and syncing pauses until they match.
- **Hardened relay.** Message size, name and room lengths are capped, and sockets that stop answering pings are dropped.

## Testing

- **81 unit tests** (`node:test`) cover the sync state machine, the connection's reconnect, timeout and jitter behaviour, video and frame selection, and the relay.
- **End-to-end tests** launch two real Chromium profiles with the unpacked extension, a local relay and a test video server that can throttle range requests to imitate a slow streaming site. They cover play, pause, seek, buffering, late join, different video, slow seek, relay restart and rejoin.
- The extension was also tested by hand during a real movie night on a live streaming site.

## Design notes

The design specs and implementation plans written before each feature are in [`docs/superpowers/`](docs/superpowers/). Start with the [original design](docs/superpowers/specs/2026-12-03-watchtogether-design.md).

### Install the extension

1. Get the `extension` folder. The partner gets it as a zip from the other person (AirDrop, Drive, whatever is easy) and unzips it.
2. Open the extensions page:
   - Vivaldi: type `vivaldi://extensions` in the address bar
   - Brave: type `brave://extensions` in the address bar
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the `extension` folder.
5. Click the puzzle-piece icon in the toolbar and pin WatchTogether so it's always visible.

Keep the unzipped folder where it is afterwards. The browser loads the extension from that folder on disk, so if you move or delete it, the extension stops working.

## Movie night

1. Start FaceTime.
2. Both of you open the same movie on a site where sync is switched on.
3. Both click the WatchTogether icon, enter your name and the same room code, and press **Join room**.
4. A pill appears in the corner of the video once you're connected (it stays hidden until then). It reads "In room, waiting for a friend" while you're alone, and "Synced with ..." once the other person joins. From now on, whoever presses play, pause or skips, the other player follows.

## The server

The extension talks to a tiny relay server. The address is in the popup under **Advanced**. It is `wss://watchtogether-bj50.onrender.com` (the free Render server); both of you need the same address. To use a server running on your own computer instead, put `ws://localhost:8787` there.

The free Render server goes to sleep when nobody uses it and takes 30–60 seconds to wake. To hide most of that wait, the extension starts waking it as soon as you open the popup or a movie page, before you press **Join room**.

## If something's off

- **No pill at all:** reload the movie page and make sure you're on a site you switched on with "Sync on this site" in the popup.
- **Pill says "In room, waiting for a friend":** the other person hasn't joined yet, or used a different room code.
- **Amber "Reconnecting…" pill:** the connection dropped; it comes back by itself.
- **"... is on a different video":** you two have different movies or episodes open, so syncing is paused until you're on the same one.
- **Stuck on "Connecting":** the server may still be waking up, so give it a minute. If it never connects, check the server address under Advanced.
- **Out of sync:** press pause, then play.

Tip: turn on Brave Shields (Brave) or the built-in ad blocker (Vivaldi: Settings → Privacy and Security → Tracker and Ad Blocking). It keeps pop-up ads from getting in the way of the player.

## Choosing a site

One site, cinejoy.pk, is switched on out of the box because that's where the extension was built and tested. For any other site, open the movie there, click the WatchTogether icon and switch on "Sync on this site". Each of you does this in your own browser. If a site misbehaves, switch it off and reload the page.

## For tinkering

Run the server on your own computer:

    cd server && npm install && npm start

Run the tests:

    cd server && npm test
    node --test "extension/*.test.js"

Try the extension without a streaming site using the local test page (serves on port 8000 by default; optional arguments are a port and a folder):

    node extension/test-page/serve.js

Run the end-to-end tests. They open real browser windows with the extension loaded, start the server and the test page themselves, and take a few minutes. Playwright is installed only in that folder:

    cd extension/test-page/e2e && npm install && npx playwright install chromium
    node sync-e2e.js    # play/pause/seek/buffering/late join/different video/slow seek/reconnect
    node popup-e2e.js   # popup join, server restart, rejoin

What's in `extension/`:

- `manifest.json`: the extension's settings and permissions
- `background.js`: keeps the connection to the server and passes messages between the popup and the pages
- `config.js`: the default server address
- `connection.js`: the WebSocket connection, with reconnecting and keep-alive pings
- `content.js`: runs on the movie page, hooks the video, shows the pill and toasts
- `video-finder.js`: checks the site is allowed and picks the real movie video (not an ad)
- `frames.js`: decides which frame of the page holds the movie
- `sync.js`: the sync logic (who leads, how to catch up, time formatting)
- `popup.html`, `popup.css`, `popup.js`: the small window where you join a room
- `overlay.css`: styling for the on-page pill and toasts
- `*.test.js`: tests
- `test-page/`: a local page with sample videos for testing; `test-page/e2e/` holds the end-to-end tests
- `icons/`: toolbar icons

`render.yaml` describes the free Render web service that runs `server/`.

## License

[MIT](LICENSE)
