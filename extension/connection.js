(function () {
  const PING_MS = 20000;
  const BASE_MS = 1000;
  const MAX_MS = 10000;
  const DEAD_MS = 10000; // no message this long after a ping: the socket is dead
  const JITTER = 0.2; // +-20% on reconnect delays so two clients don't retry in lockstep

  function createConnection({ makeSocket, setTimer, clearTimer, random = Math.random }) {
    let statusCbs = [];
    let eventCbs = [];
    let params = null; // {url, room, name} while we want to be connected
    let sock = null;
    let attempt = 0;
    let retryTimer = null;
    let pingTimer = null;
    let deadTimer = null;
    let state = idleState();
    let epoch = 0; // bumped by every explicit connect()/leave()

    function idleState() {
      return { status: "idle", room: null, members: [], selfId: null, buffering: null };
    }
    function emit() {
      const snap = { ...state, members: state.members.slice() };
      statusCbs.forEach((cb) => cb(snap));
    }
    function clearDead() {
      if (deadTimer !== null) { clearTimer(deadTimer); deadTimer = null; }
    }
    function stopPing() {
      if (pingTimer !== null) { clearTimer(pingTimer); pingTimer = null; }
      clearDead();
    }
    function startPing(s) {
      stopPing();
      const tick = () => {
        if (sock !== s || s.readyState !== 1) return;
        s.send(JSON.stringify({ type: "ping" }));
        pingTimer = setTimer(tick, PING_MS);
        clearDead();
        deadTimer = setTimer(() => {
          deadTimer = null;
          if (sock !== s) return;
          try { s.close(); } catch (e) {}
          lost(s); // don't wait for a close event that may take minutes on a dead link
        }, DEAD_MS);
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
        clearDead();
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
      s.onclose = () => lost(s);
      s.onerror = () => {};
    }

    function lost(s) {
      if (sock !== s) return;
      sock = null;
      stopPing();
      if (!params) return;
      state = { status: "connecting", room: params.room, members: [], selfId: null, buffering: null };
      emit();
      const base = Math.min(BASE_MS * 2 ** attempt, MAX_MS);
      const delay = Math.round(base * (1 - JITTER + 2 * JITTER * random()));
      attempt++;
      clearRetry();
      retryTimer = setTimer(() => { retryTimer = null; if (params) open(); }, delay);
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
