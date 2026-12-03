(function () {
  function formatTime(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }

  function createSync({
    now = Date.now,
    driftThreshold = 2,
    echoWindowMs = 800,
    selfId = null, // our server-assigned id; breaks ties between simultaneous actions
    simultaneousMs = 1000, // a remote action this close to our own counts as simultaneous
    durationTolerance = 5, // seconds; larger differences mean a different video
  } = {}) {
    let localTime = 0;
    let paused = false;
    let intendedPaused = false;
    let isLeader = false;
    let leaderViaReply = false; // leader only because we answered request-state
    let synced = false;
    let remoteBuffering = false;
    let localBuffering = false;
    let duration = null; // rounded seconds, null while unknown
    let lastUserActionAt = -Infinity;
    // Causality for tie-breaks: our user actions carry `seq`; `ack` is the last peer seq we had
    // applied. Seeded from the clock so a recreated controller keeps counting upwards.
    let seq = Math.floor(now());
    let mySeq = null; // seq of our latest user action
    let remoteSeq = null; // latest user-action seq received from the peer
    let warnedDifferent = false;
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
    const withDuration = (ev) => (duration === null ? ev : { ...ev, duration });
    const roomState = (p) => withDuration({ kind: "state", time: localTime, paused: p });

    function follow() {
      isLeader = false;
      leaderViaReply = false;
      synced = true;
    }

    function differentVideo(event) {
      return (
        duration !== null &&
        Number.isFinite(event.duration) &&
        Math.abs(event.duration - duration) > durationTolerance
      );
    }

    // Both pressed something at (nearly) the same time, each before seeing the other's action:
    // the lower id keeps its action. A peer that had already seen ours (ack) is just reacting.
    function weWinTie(event, fromId) {
      const sawOurs = Number.isFinite(event.ack) && mySeq !== null && event.ack >= mySeq;
      return (
        selfId !== null &&
        fromId !== undefined &&
        fromId !== null &&
        String(selfId) < String(fromId) &&
        now() - lastUserActionAt <= simultaneousMs &&
        !sawOurs
      );
    }
    function userAction(ev) {
      const out = withDuration({ ...ev, seq: mySeq });
      if (remoteSeq !== null) out.ack = remoteSeq;
      return out;
    }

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
      setDuration(d) {
        duration = Number.isFinite(d) && d > 0 ? Math.round(d) : null;
      },

      onLocal(kind, { time, paused: p } = {}) {
        if (kind === "buffering") {
          localBuffering = true;
          return withDuration({ kind });
        }
        if (kind === "ready") {
          localBuffering = false;
          return withDuration({ kind });
        }
        if (consumeEcho(kind, time)) return null;
        isLeader = true;
        leaderViaReply = false;
        synced = true;
        lastUserActionAt = now();
        mySeq = ++seq;
        localTime = time;
        if (kind === "play") {
          intendedPaused = false;
          return userAction({ kind: "play", time });
        }
        if (kind === "pause") {
          intendedPaused = true;
          return userAction({ kind: "pause", time });
        }
        intendedPaused = !!p;
        return userAction({ kind: "seek", time, paused: !!p });
      },

      onRemote(event, fromName, fromId) {
        if (!event) return [];
        const timed = event.kind === "play" || event.kind === "pause" || event.kind === "seek" || event.kind === "state";
        if (timed && !Number.isFinite(event.time)) return [];
        if (timed || event.kind === "buffering") {
          if (differentVideo(event)) {
            if (event.kind === "buffering") return [];
            if (event.kind === "state" && warnedDifferent) return [];
            warnedDifferent = true;
            return [toast(`${fromName} is on a different video`)];
          }
          if (timed) warnedDifferent = false;
        }
        const isAction = event.kind === "play" || event.kind === "pause" || event.kind === "seek";
        const wins = isAction && weWinTie(event, fromId);
        if (isAction && Number.isFinite(event.seq)) remoteSeq = event.seq;
        if (wins) {
          // Keep our action and leadership; make sure the peer ends up on our state.
          return [{ type: "reply", event: roomState(intendedPaused) }];
        }
        switch (event.kind) {
          case "play": {
            follow();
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
            follow();
            intendedPaused = true;
            return [
              act(paused ? "seek" : "pause", event.time),
              toast(`⏸ ${fromName} paused at ${formatTime(event.time)}`),
            ];
          }
          case "seek": {
            follow();
            intendedPaused = !!event.paused;
            return [
              act("seek", event.time),
              toast(`⏩ ${fromName} jumped to ${formatTime(event.time)}`),
            ];
          }
          case "state": {
            if (isLeader) {
              // Both of us answered each other's request-state: the higher id yields.
              const yieldToPeer =
                leaderViaReply && selfId !== null && fromId != null && String(selfId) > String(fromId);
              if (!yieldToPeer) return [];
              isLeader = false;
              leaderViaReply = false;
            }
            const actions = [];
            if (Math.abs(localTime - event.time) >= driftThreshold) {
              actions.push(act("seek", event.time));
            }
            // While we hold for a buffering peer, only its `ready` may resume us.
            if (!remoteBuffering && (!synced || paused !== event.paused)) {
              actions.push(act(event.paused ? "pause" : "play", event.time));
            }
            synced = true;
            intendedPaused = !!event.paused;
            return actions;
          }
          case "request-state": {
            // The asker just (re)connected, so any buffering we were waiting on is over.
            const wasHolding = remoteBuffering;
            remoteBuffering = false;
            if (!isLeader) {
              isLeader = true;
              leaderViaReply = true;
            }
            synced = true;
            const reported = wasHolding ? intendedPaused : paused;
            if (!wasHolding) intendedPaused = paused;
            const actions = [{ type: "reply", event: roomState(reported) }];
            if (wasHolding && !intendedPaused) actions.push(act("play", localTime));
            return actions;
          }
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
        if (!isLeader || localBuffering) return null;
        // While the peer buffers we pause ourselves; don't advertise that as the room state.
        return withDuration({ kind: "state", time, paused: remoteBuffering ? intendedPaused : !!p });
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
