(function () {
  let booted = false;
  function boot() {
    if (booted) return;
    booted = true;
  const HEARTBEAT_MS = 3000;
  const TOAST_MS = 2000;
  const FADE_MS = 3000;
  const SEEK_PENDING_MS = 10000; // a programmatic seek on a slow stream can take seconds to finish

  let sync = WTSync.createSync({}); // recreated on each connect so no stale leader/buffering state survives
  let video = null;
  let detach = null;
  let heartbeatTimer = null;
  let st = { status: "idle", members: [], selfId: null, buffering: null };
  let joinRequested = false;
  let bufferingSent = false;
  let pendingSeek = null; // {time, until}: a seek we started; its `seeked` is not a user action
  let active = false; // only the bg-elected frame syncs and shows the overlay
  let wasConnected = false; // been in a room since the last leave: show "Reconnecting…" while connecting

  // ---------- messaging ----------
  function toBg(msg) {
    try {
      const p = chrome.runtime.sendMessage({ to: "bg", ...msg }, (res) => {
        void chrome.runtime.lastError;
        if (msg.type !== "hello") return;
        if (res && res.type === "status") activate(res);
        else deactivate();
      });
      if (p && p.catch) p.catch(() => {});
    } catch {
      // extension context invalidated (reloaded); nothing to do
    }
  }
  const sendEvent = (event) => active && event && toBg({ type: "event", event });

  // ---------- overlay ----------
  let root, pill, pillText, toastEl, toastTimer, fadeTimer;

  function buildOverlay() {
    root = document.createElement("div");
    root.className = "wt-root";
    pill = document.createElement("div");
    pill.className = "wt-pill";
    pill.hidden = true;
    const dot = document.createElement("span");
    dot.className = "wt-dot";
    pillText = document.createElement("span");
    pillText.className = "wt-pill-text";
    pill.append(dot, pillText);
    toastEl = document.createElement("div");
    toastEl.className = "wt-toast";
    toastEl.hidden = true;
    root.append(pill, toastEl);
    mount();
  }

  function activate(status) {
    active = true;
    if (!root) buildOverlay();
    handleStatus(status);
  }

  function deactivate() {
    // Don't leave the partner paused waiting for a `ready` this frame will never send.
    if (active && bufferingSent && video && st.status === "connected") sendEvent(sync.onLocal("ready", snap()));
    active = false;
    joinRequested = false;
    bufferingSent = false;
    clearTimeout(toastTimer);
    clearTimeout(fadeTimer);
    if (root) {
      root.remove();
      root = pill = pillText = toastEl = null;
    }
  }

  function mount() {
    const host = document.fullscreenElement || document.body || document.documentElement;
    if (host && root.parentNode !== host) host.appendChild(root);
  }

  function showToast(text) {
    if (!root) return;
    toastEl.textContent = text;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, TOAST_MS);
  }

  function wakePill() {
    if (!pill) return;
    pill.classList.remove("wt-faded");
    clearTimeout(fadeTimer);
    if (document.fullscreenElement) {
      fadeTimer = setTimeout(() => pill.classList.add("wt-faded"), FADE_MS);
    }
  }

  function renderPill() {
    if (!pill) return;
    if (st.status === "connecting" && wasConnected) {
      pill.hidden = false;
      pill.classList.add("wt-buffering");
      pillText.textContent = "Reconnecting…";
      wakePill();
      return;
    }
    if (st.status !== "connected") {
      pill.hidden = true;
      return;
    }
    const others = st.members.filter((m) => m.id !== st.selfId).map((m) => m.name);
    const buffering = !!st.buffering || bufferingSent;
    pill.hidden = false;
    pill.classList.toggle("wt-buffering", buffering);
    pillText.textContent = others.length ? `Synced with ${others.join(", ")}` : "In room, waiting for a friend";
    wakePill();
  }

  document.addEventListener("fullscreenchange", () => {
    if (!root) return;
    mount();
    wakePill();
  });
  document.addEventListener("mousemove", wakePill, true);

  // ---------- video ----------
  const snap = () => ({ time: video.currentTime, paused: video.paused });

  // Seek on our own behalf. The resulting `seeked` is swallowed however long the seek takes
  // (the 800 ms echo window in sync.js is too short for streaming seeks).
  function programmaticSeek(t) {
    pendingSeek = { time: t, until: Date.now() + SEEK_PENDING_MS };
    video.currentTime = t;
  }

  function applyActions(actions) {
    for (const a of actions) {
      if (a.type === "toast") showToast(a.text);
      else if (a.type === "reply") sendEvent(a.event);
      else if (a.type === "seek") {
        programmaticSeek(a.time);
      } else if (a.type === "play" || a.type === "pause") {
        // Keep the echo time within sync's tolerance without producing an unexpected seek event.
        if (Math.abs(video.currentTime - a.time) >= 0.5) programmaticSeek(a.time);
        if (a.type === "play") {
          const p = video.play();
          if (p && p.catch) p.catch(() => {});
        } else {
          video.pause();
        }
      }
    }
  }

  function sendHello() {
    if (!video) return;
    toBg({
      type: "hello",
      duration: Number.isFinite(video.duration) ? video.duration : null,
      area: (video.clientWidth || 0) * (video.clientHeight || 0),
    });
  }

  function attach(v) {
    if (active && bufferingSent && video && st.status === "connected") sendEvent(sync.onLocal("ready", snap()));
    if (detach) detach();
    video = v;
    if (!v) return;
    bufferingSent = false;
    pendingSeek = null;
    const local = (kind) => { if (active && st.status === "connected") sendEvent(sync.onLocal(kind, snap())); };
    const on = {
      timeupdate: () => { sync.setLocalTime(v.currentTime); sync.setPaused(v.paused); },
      play: () => { sync.setPaused(false); sync.setLocalTime(v.currentTime); local("play"); },
      pause: () => {
        sync.setPaused(true);
        sync.setLocalTime(v.currentTime);
        if (v.seeking || v.ended) return;
        local("pause");
      },
      seeked: () => {
        sync.setLocalTime(v.currentTime);
        const p = pendingSeek;
        pendingSeek = null;
        // Ours, unless the user seeked elsewhere meanwhile (the browser merges the two seeks).
        if (p && Date.now() < p.until && Math.abs(v.currentTime - p.time) < 1) return;
        if (!active) return;
        local("seek");
      },
      waiting: () => {
        if (!active || st.status !== "connected" || bufferingSent || v.seeking) return;
        bufferingSent = true;
        local("buffering");
        renderPill();
      },
      hello: () => { sync.setDuration(v.duration); sendHello(); },
      ready: () => {
        if (!bufferingSent) return;
        bufferingSent = false;
        local("ready");
        renderPill();
      },
    };
    v.addEventListener("timeupdate", on.timeupdate);
    v.addEventListener("play", on.play);
    v.addEventListener("pause", on.pause);
    v.addEventListener("seeked", on.seeked);
    v.addEventListener("waiting", on.waiting);
    v.addEventListener("playing", on.ready);
    v.addEventListener("canplay", on.ready);
    v.addEventListener("loadedmetadata", on.hello);
    v.addEventListener("durationchange", on.hello);
    sync.setLocalTime(v.currentTime);
    sync.setPaused(v.paused);
    sync.setDuration(v.duration);
    heartbeatTimer = setInterval(() => {
      if (st.status === "connected") sendEvent(sync.heartbeat(snap()));
    }, HEARTBEAT_MS);
    detach = () => {
      v.removeEventListener("timeupdate", on.timeupdate);
      v.removeEventListener("play", on.play);
      v.removeEventListener("pause", on.pause);
      v.removeEventListener("seeked", on.seeked);
      v.removeEventListener("waiting", on.waiting);
      v.removeEventListener("playing", on.ready);
      v.removeEventListener("canplay", on.ready);
      v.removeEventListener("loadedmetadata", on.hello);
      v.removeEventListener("durationchange", on.hello);
      clearInterval(heartbeatTimer);
      detach = null;
    };
  }

  // ---------- bg messages ----------
  function handleStatus(msg) {
    st = {
      status: msg.status,
      members: msg.members || [],
      selfId: msg.selfId,
      buffering: msg.buffering || null,
    };
    if (st.status === "connected") {
      wasConnected = true;
      if (!joinRequested) {
        joinRequested = true;
        sync = WTSync.createSync({ selfId: st.selfId || null });
        bufferingSent = false;
        if (video) {
          sync.setLocalTime(video.currentTime);
          sync.setPaused(video.paused);
          sync.setDuration(video.duration);
        }
        sendEvent(sync.joinRequest());
      }
    } else {
      joinRequested = false;
      if (st.status === "idle") wasConnected = false;
    }
    renderPill();
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "ping") {
      // Only a live, synced frame keeps its election; staying silent lets bg pick a new one.
      if (video && active) sendResponse(true);
      return;
    }
    if (!video || !msg) return;
    if (msg.type === "demoted") deactivate();
    else if (msg.type === "status") activate(msg);
    else if (msg.type === "event" && msg.event && active) {
      // The user's own seek is still loading (streams take seconds): a leader heartbeat now would
      // see "drift" and seek us back, cancelling it. Its `seeked` will report it instead.
      if (msg.event.kind === "state" && video.seeking && !pendingSeek) return;
      sync.setLocalTime(video.currentTime);
      sync.setPaused(video.paused);
      applyActions(sync.onRemote(msg.event, (msg.from && msg.from.name) || "Someone", msg.from && msg.from.id));
    }
  });

  WTFinder.watch(document, (v) => {
    if (!v) deactivate(); // before detaching, so a pending `ready` can still be sent
    attach(v);
    if (v) sendHello();
  });
  }

  function start(sites) {
    if (WTFinder.isAllowedContext(location, sites)) {
      boot();
      return;
    }
    const onChanged = (changes, area) => {
      if (area !== "local" || !changes.sites) return;
      const next = changes.sites.newValue;
      if (!WTFinder.isAllowedContext(location, Array.isArray(next) ? next : [])) return;
      chrome.storage.onChanged.removeListener(onChanged);
      boot();
    };
    chrome.storage.onChanged.addListener(onChanged);
  }

  try {
    chrome.storage.local.get("sites", (r) => {
      void chrome.runtime.lastError;
      const stored = r && r.sites;
      start(Array.isArray(stored) ? stored : []);
    });
  } catch {}
})();
