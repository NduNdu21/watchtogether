importScripts("config.js", "connection.js", "frames.js");

const DEFAULT_URL = WTConfig.DEFAULT_SERVER_URL;
const conn = WTConnection.createConnection({
  makeSocket: (url) => new WebSocket(url),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id),
});

let lastStatus = { status: "idle", room: null, members: [], selfId: null, buffering: null };
// tabId -> {frameId, duration, area}: the one frame per tab that talks to us.
const tabs = new Map();
const tabsReady = chrome.storage.session
  ? chrome.storage.session.get("tabs").then((r) => {
      const saved = r.tabs;
      if (saved && !Array.isArray(saved)) for (const [id, e] of Object.entries(saved)) tabs.set(Number(id), e);
    }).catch(() => {})
  : Promise.resolve();

function saveTabs() {
  if (chrome.storage.session) chrome.storage.session.set({ tabs: Object.fromEntries(tabs) }).catch(() => {});
}

function toTabs(msg) {
  for (const [id, e] of [...tabs]) {
    chrome.tabs.sendMessage(id, msg, { frameId: e.frameId }).catch(() => {
      // frame/tab gone; clear its election (unless a newer frame took over) so the next hello wins
      if (tabs.get(id) === e || (tabs.get(id) && tabs.get(id).frameId === e.frameId)) {
        tabs.delete(id);
        saveTabs();
      }
    });
  }
}

conn.onStatus(async (s) => {
  lastStatus = s;
  await tabsReady;
  const msg = { type: "status", ...s };
  chrome.runtime.sendMessage(msg).catch(() => {}); // popup may be closed
  toTabs(msg);
});

conn.onEvent(async ({ from, event }) => {
  await tabsReady;
  toTabs({ type: "event", from, event });
});

// Free-tier hosting sleeps when idle and takes ~30-60 s to wake. Poke the relay over plain HTTP
// as soon as someone looks likely to join (popup opened, a video page checked in) so it is
// already waking by the time they press Join. At most once per WAKE_EVERY_MS per relay.
const WAKE_EVERY_MS = 5 * 60 * 1000;
const lastWake = new Map(); // wake URL -> ms timestamp
async function wakeRelay() {
  if (lastStatus.status === "connected") return;
  const { serverUrl } = await chrome.storage.local.get("serverUrl");
  const url = WTConfig.wakeUrl(serverUrl || DEFAULT_URL);
  if (!url) return;
  const now = Date.now();
  if (now - (lastWake.get(url) || 0) < WAKE_EVERY_MS) return;
  lastWake.set(url, now);
  fetch(url, { method: "GET", cache: "no-store" }).catch(() => {}); // only the wake-up matters
}

async function resume() {
  const since = conn.getEpoch();
  const s = await chrome.storage.local.get(["name", "room", "serverUrl", "joined"]);
  if (s.joined && s.room && s.name) conn.resume(since, s.serverUrl || DEFAULT_URL, s.room, s.name);
}

// The onStartup listener is what makes the browser wake this worker at launch;
// the top-level call covers every other worker start (wake-ups, reload).
// conn.resume() is a no-op if a connection is already active, so the duplicate is harmless.
chrome.runtime.onStartup.addListener(resume);
resume();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.to !== "bg") return;
  if (msg.type === "join") {
    const url = msg.serverUrl || DEFAULT_URL;
    chrome.storage.local
      .set({ name: msg.name, room: msg.room, serverUrl: url, joined: true })
      .then(() => { conn.connect(url, msg.room, msg.name); sendResponse(lastStatus); });
    return true;
  }
  if (msg.type === "leave") {
    chrome.storage.local.set({ joined: false }).then(() => { conn.leave(); sendResponse(lastStatus); });
    return true;
  }
  if (msg.type === "event") {
    if (!sender.tab) return;
    tabsReady.then(() => {
      const e = tabs.get(sender.tab.id);
      if (e && e.frameId === sender.frameId) conn.send(msg.event);
    });
  } else if (msg.type === "hello") {
    wakeRelay();
    if (!sender.tab) { sendResponse({ type: "demoted" }); return; }
    tabsReady.then(() => {
      const tabId = sender.tab.id;
      const cur = tabs.get(tabId) || null;
      const cand = { frameId: sender.frameId || 0, duration: msg.duration, area: msg.area };
      const r = WTFrames.elect(cur, cand);
      if (!r.won) {
        // The incumbent may be dead (iframe reloaded under a new frameId); if it doesn't answer, take over.
        chrome.tabs.sendMessage(tabId, { type: "ping" }, { frameId: cur.frameId }).then(
          () => sendResponse({ type: "demoted" }),
          () => {
            tabs.set(tabId, cand);
            saveTabs();
            sendResponse({ type: "status", ...lastStatus });
          }
        );
        return;
      }
      tabs.set(tabId, r.elected);
      saveTabs();
      if (r.demoted !== null) chrome.tabs.sendMessage(tabId, { type: "demoted" }, { frameId: r.demoted }).catch(() => {});
      sendResponse({ type: "status", ...lastStatus });
    });
    return true;
  } else if (msg.type === "status?") {
    wakeRelay();
    sendResponse({ type: "status", ...lastStatus });
  }
});

chrome.tabs.onRemoved.addListener((id) => {
  if (tabs.delete(id)) saveTabs();
});
