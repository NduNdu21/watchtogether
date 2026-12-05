# "Sync on this site" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a popup switch that turns syncing on for the current tab's site, remembered per browser.

**Architecture:** the content script still runs everywhere. Instead of a hardcoded cinejoy check, it reads a `sites` list from `chrome.storage.local` and boots when the top site matches, or later when the site is added. The popup reads the active tab's URL and toggles that host in the list.

**Tech Stack:** Chrome MV3 extension, plain JS, `node --test`, Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-04-sync-on-this-site-design.md`

## Global Constraints
- Storage key `sites`: array of lowercase hostnames, leading `www.` stripped.
- A host matches when it equals an entry or ends with `"." + entry`. `cinejoy.pk` (and subdomains) and `localhost` are always allowed.
- Top site = last entry of `location.ancestorOrigins` when there is one, else `location.hostname` (unchanged rule).
- No manifest permission changes.
- Removing a site takes effect on the next page load.

## Review Focus
1. Lookalike hosts (`evilcinejoy.pk`, `example.com.evil.net` when `example.com` is on) must not match: unit test in Task 1.
2. An iframe player on another domain inside a switched-on site must boot: unit test in Task 1 (ancestorOrigins + sites).
3. Popup opened on `chrome://` or an extension page: no switch shown: covered by `siteForUrl` returning null in Task 1.
4. Switching on twice / an uppercase `WWW.Site.com` URL must store one normalized entry: unit test in Task 1.
5. Page opened before the site was switched on must start syncing without a reload: e2e in Task 2.

---

### Task 1: Site matching and content-script boot

**Files:**
- Modify: `extension/video-finder.js` (replace `hostAllowed`/`isCinejoyContext`)
- Modify: `extension/content.js:1-2` (async boot)
- Modify: `extension/manifest.json` only if script order needs it (it shouldn't)
- Test: `extension/video-finder.test.js`

**Interfaces:**
- Produces (on `WTFinder` / module exports):
  - `normalizeHost(hostname: string) -> string`: lowercase, strip one leading `www.`.
  - `hostAllowed(hostname: string, sites: string[] = []) -> boolean`
  - `isAllowedContext(loc = location, sites: string[] = []) -> boolean`: same ancestorOrigins rule as before. `isCinejoyContext` is removed.
  - `siteForUrl(url: string) -> string | null`: the normalized host for `http:`/`https:` URLs, else null.
  - `ALWAYS_ON(host: string) -> boolean`: true for cinejoy.pk/subdomains and localhost.

- [ ] **Step 1: Update/extend tests in `video-finder.test.js`**
  - Rename the existing `isCinejoyContext` tests to `isAllowedContext`, keeping their assertions (default `sites` = []).
  - `hostAllowed("www.Example.to", ["example.to"]) === true`; `hostAllowed("cdn.example.to", ["example.to"]) === true`; `hostAllowed("example.to.evil.net", ["example.to"]) === false`; `hostAllowed("badexample.to", ["example.to"]) === false`; `hostAllowed("example.to", []) === false`.
  - `isAllowedContext({ hostname: "player.cdn", ancestorOrigins: ["https://www.example.to"] }, ["example.to"]) === true`.
  - `normalizeHost("WWW.Site.com") === "site.com"`.
  - `siteForUrl("https://www.Site.com/watch/1") === "site.com"`; `siteForUrl("chrome://extensions") === null`; `siteForUrl("chrome-extension://abc/popup.html") === null`; `siteForUrl("not a url") === null`.
  - `ALWAYS_ON("www.cinejoy.pk") === true`; `ALWAYS_ON("site.com") === false`.
- [ ] **Step 2: Run `node --test "extension/*.test.js"`.** Expected: FAIL (new functions missing).
- [ ] **Step 3: Implement the interfaces in `video-finder.js`.**
- [ ] **Step 4: Async boot in `content.js`.** Wrap the existing body in `function boot()`. At the top: read `chrome.storage.local.get("sites")`; if `isAllowedContext(location, sites)` call `boot()`; otherwise add a `chrome.storage.onChanged` listener (area `local`, key `sites`) that calls `boot()` once when the context becomes allowed, then removes itself. Guard so `boot()` runs at most once.
- [ ] **Step 5: Run unit tests.** Expected: all pass. Run `WT_ONLY='late join|A pause' node sync-e2e.js` in `extension/test-page/e2e` (localhost stays always on). Expected: PASS.
- [ ] **Step 6: Commit** `feat(finder): user-enabled sites list; content script boots on enable`.

### Task 2: Popup switch and e2e

**Files:**
- Modify: `extension/popup.html` (row under `<h4>`, outside both views so it shows joined or not)
- Modify: `extension/popup.js`, `extension/popup.css`
- Modify: `extension/popup.html` script tags: add `video-finder.js` before `popup.js` (for `siteForUrl`, `normalizeHost`, `ALWAYS_ON`)
- Modify: `README.md` (one short section: "Other sites")
- Test: `extension/test-page/e2e/sync-e2e.js` (new scenario)

**Interfaces:**
- Consumes: `WTFinder.siteForUrl`, `WTFinder.ALWAYS_ON` from Task 1; storage key `sites`.
- Produces: DOM `#site-row` (hidden when no site), `#site-host` (text = host), `#site-toggle` (checkbox; disabled and checked when always on), `#site-note` (text "always on" when always on, "reload the page to stop" right after switching off, else empty).

- [ ] **Step 1: Write e2e scenario** `"sync on this site: 127.0.0.1 off by default, switch on from popup -> syncs without reload"`:
  - Two profiles; each page opens `http://127.0.0.1:8000/e2e/pages/index.html` (serve.js binds 127.0.0.1; not always on).
  - Both join room `room-site` (local relay). Wait 2 s; assert `pill(p) === null` on both.
  - For each profile: `page.bringToFront()`, `popup.reload()` (so `chrome.tabs.query({active:true,currentWindow:true})` returns the movie tab), assert `#site-host` text `127.0.0.1`, click `#site-toggle`.
  - Assert pills become `/Synced with/` on both within 8 s; A pauses -> B paused within 5 s.
- [ ] **Step 2: Run** `WT_ONLY='sync on this site' node sync-e2e.js`. Expected: FAIL (no `#site-host`).
- [ ] **Step 3: Implement popup row.** On init, query the active tab; `host = siteForUrl(tab.url)`; hide the row if null. Show "Sync on this site" label, the host, and a switch. On change, read `sites`, add/remove `host` (deduped), write back. Style it like `.wt-status` (dark rounded row), with the checkbox on the right.
- [ ] **Step 4: Run the scenario.** Expected: PASS. Then the full `node sync-e2e.js` and `node popup-e2e.js`. Expected: all PASS.
- [ ] **Step 5: README:** under "If something's off" or a new "Other sites" section: open the movie on the other site, click the icon, switch on "Sync on this site"; each of you does it in your own browser; switch off and reload if a site misbehaves.
- [ ] **Step 6: Commit** `feat(popup): "Sync on this site" switch`.
