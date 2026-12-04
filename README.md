# WatchTogether

A small browser extension that keeps a movie in sync between two people. You both open the same movie on cinejoy.pk, join the same room, and when one of you plays, pauses or skips ahead, the other player follows. It's meant for movie nights over FaceTime. It runs in Chromium browsers (Vivaldi, Brave, Chrome).

## Install the extension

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
2. Both of you open the same movie on cinejoy.pk.
3. Both click the WatchTogether icon, enter your name and the same room code, and press **Join room**.
4. A pill appears in the corner of the video once you're connected (it stays hidden until then). It reads "In room, waiting for a friend" while you're alone, and "Synced with ..." once the other person joins. From now on, whoever presses play, pause or skips, the other player follows.

## The server

The extension talks to a tiny relay server. The address is in the popup under **Advanced**. It is `wss://watchtogether-bj50.onrender.com` (the free Render server); both of you need the same address. To use a server running on your own computer instead, put `ws://localhost:8787` there.

The free Render server goes to sleep when nobody uses it, so the first connection of the night can take about 30 seconds while it wakes up.

## If something's off

- **No pill at all:** reload the movie page and make sure you're on cinejoy.pk, or on a site you switched on with "Sync on this site" in the popup.
- **Pill says "In room, waiting for a friend":** the other person hasn't joined yet, or used a different room code.
- **Amber "Reconnecting…" pill:** the connection dropped; it comes back by itself.
- **"... is on a different video":** you two have different movies or episodes open, so syncing is paused until you're on the same one.
- **Stuck on "Connecting":** the server may still be waking up, so give it a minute. If it never connects, check the server address under Advanced.
- **Out of sync:** press pause, then play.

Tip: turn on Brave Shields (Brave) or the built-in ad blocker (Vivaldi: Settings → Privacy and Security → Tracker and Ad Blocking). It keeps pop-up ads from getting in the way of the player.

## Other sites

Sync works on cinejoy.pk out of the box. For another site, open the movie there, click the WatchTogether icon and switch on "Sync on this site". Each of you does this in your own browser. If a site misbehaves, switch it off and reload the page.

## For tinkering

Run the server on your own computer:

    cd server && npm install && npm start

Run the tests:

    cd server && npm test
    node --test "extension/*.test.js"

Try the extension without cinejoy.pk using the local test page (serves on port 8000 by default; optional arguments are a port and a folder):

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
