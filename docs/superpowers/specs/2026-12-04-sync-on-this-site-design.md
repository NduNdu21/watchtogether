# "Sync on this site" button: design

**Why:** the user's partner may watch on a movie site other than cinejoy.pk. Each of them should be able to switch syncing on for a site from the popup, without a code change and a live test per site. It's on trust: a site that misbehaves gets switched off again.

**Goals:** a popup switch for the current tab's site. Switching on works without reloading the page. The choice is remembered per browser.
**Non-goals:** sharing the list between the two browsers; checking a site automatically; narrowing manifest permissions (a later step if the Chrome Web Store is ever pursued).
**Anti-goal:** breaking cinejoy.pk, which stays always on, or iframe players on switched-on sites.

## Approaches
- **Popup switch with a stored list (chosen).** The content script keeps running everywhere, as it does today, and boots when the top site is in the stored list. Cheap, and no new permissions.
- **Optional permissions plus registered content scripts.** The cleaner fit for store review, but more moving parts and a permission prompt. Not needed now.
- **A list of known sites in the code.** Rejected: it's exactly what the user wants to avoid.

## Design
- `chrome.storage.local` key `sites`: an array of hostnames with a leading `www.` stripped. A host matches when it equals an entry or is a subdomain of one. cinejoy.pk and localhost are always allowed.
- `video-finder.js`: `hostAllowed(hostname, sites)` and `isAllowedContext(loc, sites)`. The top site comes from `ancestorOrigins`, as before.
- `content.js`: reads `sites`, boots if allowed, otherwise waits on `storage.onChanged` and boots when the site is added. Removing a site takes effect on the next page load.
- Popup: a row under the title, "Sync on this site · <host>", with a switch. For cinejoy/localhost it shows "always on" with no switch. Hidden for non-web pages (`chrome://`, the extension's own pages). It reads the tab URL through `chrome.tabs.query` (the `<all_urls>` host permission exposes it).
- Tests: unit tests for matching; an e2e test that loads the test page as `127.0.0.1`, checks there's no pill, switches the site on from the popup, and checks it syncs.

**Builder's calls:** exact copy and styling (match the existing popup); helper names.
