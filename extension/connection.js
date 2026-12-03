(function () {
  const PING_MS = 20000;
  const BASE_MS = 1000;
  const MAX_MS = 10000;

  function createConnection({ makeSocket, setTimer, clearTimer }) {
    let statusCbs = [];
    let eventCbs = [];
    let params = null; // {url, room, name} while we want to be connected
    let sock = null;
    let attempt = 0;
    let retryTimer = null;
    let pingTimer = null;
    let state = idleState();
    let epoch = 0; // bumped by every explicit connect()/leave()

    function idleState() {
      return { status: "idle", room: null, members: [], selfId: null, buffering: null };
    }
    function emit() {
      const snap = { ...state, members: state.members.slice() };
      statusCbs.forEach((cb) => cb(snap));
    }
    function stopPing() {
      if (pingTimer !== null) { clearTimer(pingTimer); pingTimer = null; }
    }
    function startPing(s) {
      stopPing();
      const tick = () => {
        if (sock !== s || s.readyState !== 1) return;
        s.send(JSON.stringify({ type: "ping" }));
        pingTimer = setTimer(tick, PING_MS);
      };
      pingTimer = setTimer(tick, PING_MS);
    }
    function clearRetry() {
      if (retryTimer !== null) { clearTimer(retryTimer); retryTimer = null; }
    }

    function open() {
      const s = makeSocket(params.url);
      sock = s;
      s.onopen = () => {
        if (sock !== s) return;
        attempt = 0;
        s.send(JSON.stringify({ type: "join", room: params.room, name: params.name }));
        startPing(s);
      };
      s.onmessage = (ev) => {
        if (sock !== s) return;
        let msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (msg.type === "welcome") {
          state.selfId = msg.id;
        } else if (msg.type === "members") {
          state.members = msg.members || [];
          state.status = "connected";
          if (state.buffering && !state.members.some((m) => m.name === state.buffering)) state.buffering = null;
          emit();
        } else if (msg.type === "event") {
          const kind = msg.event && msg.event.kind;
          const who = msg.from && msg.from.name;
          if (kind === "buffering") { state.buffering = who || null; emit(); }
          else if (kind === "ready" && state.buffering === who) { state.buffering = null; emit(); }
          eventCbs.forEach((cb) => cb({ from: msg.from, event: msg.event }));
        }
      };
      s.onclose = () => {
        if (sock !== s) return;
        sock = null;
        stopPing();
        if (!params) return;
        state = { status: "connecting", room: params.room, members: [], selfId: null, buffering: null };
        emit();
        const delay = Math.min(BASE_MS * 2 ** attempt, MAX_MS);
        attempt++;
        clearRetry();
        retryTimer = setTimer(() => { retryTimer = null; if (params) open(); }, delay);
      };
      s.onerror = () => {};
    }

    function teardown() {
      clearRetry();
      stopPing();
      const s = sock;
      sock = null;
      if (s) {
        try { if (s.readyState === 1) s.send(JSON.stringify({ type: "leave" })); } catch (e) {}
        try { s.close(); } catch (e) {}
      }
    }

    return {
      getEpoch() { return epoch; },
      // Connect only if nothing (join/leave/another resume) happened since `since` was read.
      resume(since, url, room, name) {
        if (since !== epoch || params) return false;
        this.connect(url, room, name);
        return true;
      },
      connect(url, room, name) {
        epoch++;
        teardown();
        params = { url, room, name };
        attempt = 0;
        state = { status: "connecting", room, members: [], selfId: null, buffering: null };
        emit();
        open();
      },
      leave() {
        epoch++;
        params = null;
        teardown();
        state = idleState();
        emit();
      },
      send(event) {
        if (sock && sock.readyState === 1) sock.send(JSON.stringify({ type: "event", event }));
      },
      getStatus() { return { ...state, members: state.members.slice() }; },
      onStatus(cb) { statusCbs.push(cb); },
      onEvent(cb) { eventCbs.push(cb); },
    };
  }

  const api = { createConnection };
  globalThis.WTConnection = api;
  if (typeof module !== "undefined") module.exports = api;
})();
