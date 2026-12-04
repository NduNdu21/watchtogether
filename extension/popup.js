const DEFAULT_URL = WTConfig.DEFAULT_SERVER_URL;
const $ = (id) => document.getElementById(id);

function render(s) {
  const joined = s && s.status && s.status !== "idle";
  $("join-view").hidden = joined;
  $("room-view").hidden = !joined;
  if (!joined) return;
  const connecting = s.status === "connecting";
  const dot = $("status-dot");
  const text = $("status-text");
  text.textContent = "";
  if (connecting) {
    dot.className = "dot amber";
    text.textContent = "Connecting… (the server may take ~30 s to wake up)";
  } else if (s.buffering) {
    dot.className = "dot amber";
    text.textContent = `Waiting for ${s.buffering} to load…`;
  } else {
    dot.className = "dot green";
    text.append("Synced · room ");
    const b = document.createElement("b");
    b.textContent = s.room;
    text.append(b);
  }
  const people = $("people");
  people.textContent = "";
  for (const m of s.members || []) {
    const row = document.createElement("div");
    const d = document.createElement("span");
    d.className = "dot " + (m.name === s.buffering ? "amber" : "green");
    row.append(d, document.createTextNode("  " + m.name + (m.id === s.selfId ? " (you)" : "")));
    if (m.name === s.buffering) row.append(document.createTextNode(" — buffering"));
    people.append(row);
  }
}

let siteHost = null;

async function readSites() {
  const { sites } = await chrome.storage.local.get("sites");
  return Array.isArray(sites) ? sites : [];
}

async function initSite() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  siteHost = tab && WTFinder.siteForUrl(tab.url);
  $("site-row").hidden = !siteHost;
  if (!siteHost) return;
  $("site-host").textContent = siteHost;
  const always = WTFinder.ALWAYS_ON(siteHost);
  $("site-toggle").checked = always || (await readSites()).includes(siteHost);
  $("site-toggle").disabled = always;
  $("site-note").textContent = always ? "always on" : "";
}

$("site-toggle").addEventListener("change", async () => {
  const on = $("site-toggle").checked;
  const rest = (await readSites()).filter((h) => h !== siteHost);
  await chrome.storage.local.set({ sites: on ? [...rest, siteHost] : rest });
  $("site-note").textContent = on ? "" : "reload the page to stop";
});

async function init() {
  initSite();
  const saved = await chrome.storage.local.get(["name", "room", "serverUrl"]);
  $("name").value = saved.name || "";
  $("room").value = saved.room || "";
  $("serverUrl").value = saved.serverUrl || DEFAULT_URL;
  try {
    render(await chrome.runtime.sendMessage({ to: "bg", type: "status?" }));
  } catch (e) { render(null); }
}

$("join-view").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = {
    to: "bg", type: "join",
    name: $("name").value.trim(),
    room: $("room").value.trim(),
    serverUrl: $("serverUrl").value.trim() || DEFAULT_URL,
  };
  if (!msg.name || !msg.room) return;
  render({ status: "connecting", room: msg.room, members: [] });
  await chrome.runtime.sendMessage(msg).catch(() => {});
});

$("leave").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ to: "bg", type: "leave" }).catch(() => {});
  render(null);
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "status") render(msg);
});

init();
