# WatchTogether — follow-ups after the first build (2026-12-03)

Known minor issues from the reviews, ranked can-wait by the final review. None blocks use.

- Task 2: minor (deferred): remote play on paused follower doesn't seek when drift >= 2s (sync.js:93)
- Task 2: minor (deferred): stale echoes registered for actions that fire no local event (sync.js:124,138,105) — could swallow a real action within 800ms
- Task 2: minor (deferred): crossing opposite simultaneous events (A play / B pause) leave both followers → no heartbeat, permanent swap until next action — LIKELY WORTH FIXING
- Task 2: minor (deferred): remote seek with differing paused doesn't align play/pause (sync.js:109-116)
- Task 2: minor (deferred): weak last test (buffering never flips leader untested)
- Task 2: minor (deferred): request-state reply reports real paused while remoteBuffering (sync.js:114-117) — same class as fixed heartbeat bug
- Task 3: minor (deferred): watch() loadedmetadata re-pick and element-swap paths untested (fake addEventListener no-op)
- Task 3: minor (deferred): listened set retains removed videos' listeners until stop()
- Task 3: minor (deferred): pickVideo ignores visibility; hidden long preload could win (cinejoy-dependent)
- Task 3: minor (deferred): localhost allowed in shipped build; MutationObserver fake leaks on failing test; no observer debounce
- Task 4: minor (deferred): backoff attempt reset on open not on members → accept-then-close server retries every 1s
- Task 4: minor (deferred): leave test doesn't verify ping timer cleared; no single-socket-on-reconnect test
- Task 4: minor (deferred): members-before-welcome → selfId null; popup render(null) after leave assumes success; manifest reformat churn
- Task 4: minor (deferred): one failed tabs.sendMessage prunes tab until next hello — Task 5 must re-send hello on load
- Task 5: minor (deferred): demoted/lost-video frame with bufferingSent never sends ready → peer stuck remoteBuffering (content.js:186,276)
- Task 5: minor (deferred): ignoreSeeked counter can swallow simultaneous real user seek (content.js:249-251,289)
- Task 5: minor (deferred): pause while v.seeking silently dropped (content.js:284)
- Task 5: minor (deferred): overlay appended inside <video> if site fullscreens the video element itself (content.js:196) — check on cinejoy
- Task 5: minor (deferred): elected frame losing its video never tells bg, stays elected (content.js:366-369) — related to Important #2
- Task 5: minor (deferred): serve.js path traversal + binds all interfaces (dev tool)
- Task 5: minor (deferred): buffering e2e synthetic only, real throttling untested
- Task 5: minor (deferred): concurrent losing hellos vs dead incumbent → earlier winner not demoted (stays active, events dropped)
- Task 5: minor (deferred): ping proves frame alive, not video alive
- Task 6: minor (deferred): README says "Join" (button is "Join room"); doesn't mention "In room, waiting for a friend" pill when alone
- Final: parked — 1s window caps ack-based tie-break — Ruling: real but rare (needs >1s relay/SW delay); can-wait.
- Final: parked — stalled leader answers request-state paused:false — Ruling: real, self-corrects on leader's ready; can-wait.
- Final: parked — theoretical ping/activate ordering race — Ruling: depends on Chrome reordering; can-wait.
- Final: parked — serve.js NUL-byte crash, negative Content-Length past EOF — Ruling: localhost dev tool only; can-wait.
- Final: parked — e2e node_modules (19MB) sits inside extension/ — Ruling: Load unpacked still works (no "_" files); exclude it when zipping for the partner; can-wait.

## Still to do with the user
- Hands-on test on cinejoy.pk (frames, ad videos, fullscreen target, real seek latency).
- Deploy server/ to Render (render.yaml), then set the wss:// URL in extension/config.js.
- When zipping extension/ for the partner, leave out extension/test-page/ (it has 19 MB of test tooling).
