# Romantic Popup Note Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the shared romantic note card to both popup states on both installs.

**Architecture:** Keep the note as static markup outside the join and room view containers so popup state changes cannot hide it. Style it in the existing popup stylesheet; leave content-script overlays and synchronization untouched.

**Tech Stack:** Chromium MV3 extension, HTML, CSS, Node.js, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-23-romantic-popup-design.md`

## Global Constraints

- Display the same message in both join and connected views, on both people's installs.
- The exact message is: “I'm thinking of you, my love.”
- Keep the popup compact and readable in its 280px layout.
- The note stays in the popup and does not appear over the movie.
- Room controls and all synchronization behavior remain unchanged.

## Review Focus

- Fresh popup: note is visible while the join form is active; assert in `popup-e2e.js`.
- Joined popup: note remains visible when `#room-view` replaces `#join-view`; assert for both profiles.
- Peer consistency: both profiles render the exact approved copy; assert text on each.
- Popup reload: note remains visible after a joined popup reload; assert after `A.page.reload()`.
- Narrow layout: the rendered popup has no horizontal overflow; assert `scrollWidth <= clientWidth`.

---

### Task 1: Add the shared note card

**Files:**
- Modify: `extension/popup.html`
- Modify: `extension/popup.css`
- Test: `extension/test-page/e2e/popup-e2e.js`

**Interfaces:**
- Consumes: the existing `#join-view` and `#room-view` popup states.
- Produces: a static `aside#romantic-note` outside both state containers, with the exact message “I'm thinking of you, my love.”

- [ ] **Step 1: Add failing popup E2E assertions**

Add an `assertRomanticNote(page)` helper to `popup-e2e.js`. It asserts that `#romantic-note` is visible and has the exact approved text. Call it for both fresh profiles, after both profiles connect, and after `A.page.reload()`. Also assert that `document.documentElement.scrollWidth <= document.documentElement.clientWidth` for each popup.

- [ ] **Step 2: Run the popup E2E to confirm the regression**

Run: `cd extension/test-page/e2e && npm run popup`

Expected: FAIL because `#romantic-note` does not exist yet.

- [ ] **Step 3: Add the shared note markup and styling**

Place `aside#romantic-note` directly after the popup heading and before `#site-row`, outside both hidden state containers. Include one inline outline-heart SVG marked `aria-hidden="true"` and the exact message. Style it as a compact cream card (`#ead9d2`) with dark text (`#38282b`) and a restrained rose heart (`#a95770`). Make the primary Join button solid rose (`#d98799`) with dark text; preserve the ghost Leave button styling.

- [ ] **Step 4: Run the popup E2E to confirm the behavior**

Run: `cd extension/test-page/e2e && npm run popup`

Expected: both profiles show the note before joining, after joining, and after popup reload; no horizontal overflow; the existing reconnect/rejoin checks end with `E2E PASS`.

- [ ] **Step 5: Commit the focused change**

```bash
git add extension/popup.html extension/popup.css extension/test-page/e2e/popup-e2e.js
git commit -m "Add shared romantic popup note" \
  -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```
