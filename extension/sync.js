(function () {
  function formatTime(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }

  function createSync({ now = Date.now, driftThreshold = 2, echoWindowMs = 800 } = {}) {
    let localTime = 0;
    let paused = false;
    let intendedPaused = false;
    let isLeader = false;
    let synced = false;
    let remoteBuffering = false;
    let expected = [];

    function prune() {
      const t = now();
      expected = expected.filter((e) => t - e.at <= echoWindowMs);
    }

    function consumeEcho(kind, time) {
      prune();
      const i = expected.findIndex((e) => e.kind === kind && Math.abs(e.time - time) < 1);
      if (i === -1) return false;
      expected.splice(i, 1);
      return true;
    }

    // Build an action and register the local echo it will cause.
    function act(type, time) {
      expected.push({ kind: type, time, at: now() });
      return { type, time };
    }

    const toast = (text) => ({ type: "toast", text });

    const controller = {
      get isLeader() {
        return isLeader;
      },
      setLocalTime(t) {
        localTime = t;
      },
      setPaused(p) {
        paused = !!p;
      },

      onLocal(kind, { time, paused: p } = {}) {
        if (kind === "buffering" || kind === "ready") return { kind };
        if (consumeEcho(kind, time)) return null;
        isLeader = true;
        synced = true;
        localTime = time;
        if (kind === "play") {
          intendedPaused = false;
          return { kind: "play", time };
        }
        if (kind === "pause") {
          intendedPaused = true;
          return { kind: "pause", time };
        }
        intendedPaused = !!p;
        return { kind: "seek", time, paused: !!p };
      },

      onRemote(event, fromName) {
        switch (event.kind) {
          case "play": {
            isLeader = false;
            synced = true;
            intendedPaused = false;
            const actions = [];
            if (paused) actions.push(act("play", event.time));
            else if (Math.abs(localTime - event.time) >= driftThreshold) {
              actions.push(act("seek", event.time));
            }
            actions.push(toast(`▶ ${fromName} pressed play`));
            return actions;
          }
          case "pause": {
            isLeader = false;
            synced = true;
            intendedPaused = true;
            return [
              act(paused ? "seek" : "pause", event.time),
              toast(`⏸ ${fromName} paused at ${formatTime(event.time)}`),
            ];
          }
          case "seek": {
            isLeader = false;
            synced = true;
            intendedPaused = !!event.paused;
            return [
              act("seek", event.time),
              toast(`⏩ ${fromName} jumped to ${formatTime(event.time)}`),
            ];
          }
          case "state": {
            if (isLeader) return [];
            const actions = [];
            if (Math.abs(localTime - event.time) >= driftThreshold) {
              actions.push(act("seek", event.time));
            }
            if (!synced || paused !== event.paused) {
              actions.push(act(event.paused ? "pause" : "play", event.time));
            }
            synced = true;
            intendedPaused = !!event.paused;
            return actions;
          }
          case "request-state":
            return [
              { type: "reply", event: { kind: "state", time: localTime, paused } },
            ];
          case "buffering": {
            remoteBuffering = true;
            const actions = [];
            if (!intendedPaused) actions.push(act("pause", localTime));
            actions.push(toast(`Waiting for ${fromName} to load…`));
            return actions;
          }
          case "ready": {
            if (!remoteBuffering) return [];
            remoteBuffering = false;
            return intendedPaused ? [] : [act("play", localTime)];
          }
          default:
            return [];
        }
      },

      heartbeat({ time, paused: p }) {
        if (!isLeader) return null;
        // While the peer buffers we pause ourselves; don't advertise that as the room state.
        return { kind: "state", time, paused: remoteBuffering ? intendedPaused : !!p };
      },

      joinRequest() {
        return { kind: "request-state" };
      },
    };
    return controller;
  }

  const api = { createSync, formatTime };
  globalThis.WTSync = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
