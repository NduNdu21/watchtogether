importScripts("connection.js");

const DEFAULT_URL = "ws://localhost:8787";
const conn = WTConnection.createConnection({
  makeSocket: (url) => new WebSocket(url),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id),
});

let lastStatus = { status: "idle", room: null, members: [], selfId: null, buffering: null };
let tabs = new Set();
const tabsReady = chrome.storage.session
  ? chrome.storage.session.get("tabs").then((r) => { (r.tabs || []).forEach((t) => tabs.add(t)); }).catch(() => {})
  : Promise.resolve();

function saveTabs() {
  if (chrome.storage.session) chrome.storage.session.set({ tabs: [...tabs] }).catch(() => {});
}

function toTabs(msg) {
  for (const id of [...tabs]) {
    chrome.tabs.sendMessage(id, msg).catch(() => {
      // tab gone or no content script; forget it
      tabs.delete(id);
      saveTabs();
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
    conn.send(msg.event);
  } else if (msg.type === "hello") {
    if (sender.tab) {
      tabsReady.then(() => { tabs.add(sender.tab.id); saveTabs(); });
    }
    sendResponse({ type: "status", ...lastStatus });
  } else if (msg.type === "status?") {
    sendResponse({ type: "status", ...lastStatus });
  }
});

chrome.tabs.onRemoved.addListener((id) => {
  if (tabs.delete(id)) saveTabs();
});
