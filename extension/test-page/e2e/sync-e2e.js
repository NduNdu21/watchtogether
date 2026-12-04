// End-to-end sync test: real Chromium profiles with the unpacked extension, the local relay and
// the Range test server. Usage (from this folder, after `npm install`): node sync-e2e.js
// Optional: WT_EXT=<path to an extension folder> to test another build (e.g. an older commit),
// WT_ONLY=<regex> to run a subset of scenarios.
// Opens visible browser windows (extensions don't load headless). Takes ~4 minutes.
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const os = require("os");
const assert = require("assert");

const REPO = path.resolve(__dirname, "../../..");
const EXT = path.resolve(process.env.WT_EXT || path.join(REPO, "extension"));
const SRV = path.join(REPO, "server");
const SERVE = path.join(REPO, "extension/test-page/serve.js");
const PAGES = "http://localhost:8000/e2e/pages";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const run = (cmd, args, opts = {}) => { const p = spawn(cmd, args, { stdio: "ignore", ...opts }); procs.push(p); return p; };
let relay;
const startRelay = async () => { relay = run("node", ["server.js"], { cwd: SRV }); await sleep(800); };
const stopRelay = () => new Promise((r) => { relay.once("exit", r); relay.kill("SIGKILL"); });

async function profile(tag, url = `${PAGES}/index.html`) {
  const ctx = await chromium.launchPersistentContext(path.join(os.tmpdir(), `wt-sync-${tag}-${Date.now()}`), {
    headless: false,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--autoplay-policy=no-user-gesture-required"],
  });
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  const id = sw.url().split("/")[2];
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  const page = await ctx.newPage();
  await page.goto(url);
  await page.evaluate(() => {
    const v = document.getElementById("long"); if (!v) return;
    window.__n = { play: 0, pause: 0, seeked: 0 };
    for (const k of Object.keys(window.__n)) v.addEventListener(k, () => window.__n[k]++);
    // record how long each seek takes (seeking -> seeked)
    window.__seekMs = [];
    let t0 = 0;
    v.addEventListener("seeking", () => { t0 = performance.now(); });
    v.addEventListener("seeked", () => { if (t0) window.__seekMs.push(Math.round(performance.now() - t0)); t0 = 0; });
    // every toast ever shown (the toast element is reused)
    window.__toasts = [];
    new MutationObserver(() => {
      const e = document.querySelector(".wt-toast");
      if (e && !e.hidden && window.__toasts[window.__toasts.length - 1] !== e.textContent) window.__toasts.push(e.textContent);
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  return { ctx, popup, page };
}
// The default server is the deployed Render relay; tests use the local one they start.
const useLocalRelay = (popup) => popup.evaluate(() => { document.getElementById("serverUrl").value = "ws://localhost:8787"; });
async function join(p, name, room = "movienight") {
  await p.popup.fill("#name", name); await p.popup.fill("#room", room); await useLocalRelay(p.popup); await p.popup.click("text=Join room");
  await p.popup.locator("#room-view").waitFor();
}
const st = (p) => p.page.evaluate(() => { const v = document.getElementById("long"); return { t: v.currentTime, paused: v.paused }; });
const counts = (p) => p.page.evaluate(() => ({ ...window.__n }));
const toast = (p) => p.page.evaluate(() => { const e = document.querySelector(".wt-toast"); return e && !e.hidden ? e.textContent : null; });
const toasts = (p) => p.page.evaluate(() => window.__toasts.slice());
const clearToasts = (p) => p.page.evaluate(() => { window.__toasts = []; });
const pill = (p) => p.page.evaluate(() => { const e = document.querySelector(".wt-pill"); return e && !e.hidden ? e.textContent + (e.classList.contains("wt-buffering") ? " [amber]" : "") : null; });
async function until(fn, label, ms = 5000) {
  const t0 = Date.now();
  for (;;) { const r = await fn(); if (r) return Date.now() - t0; if (Date.now() - t0 > ms) throw new Error("timeout: " + label); await sleep(50); }
}
const results = [];
// WT_ONLY=<regex> runs only matching scenarios (A/B setup still runs).
const only = process.env.WT_ONLY ? new RegExp(process.env.WT_ONLY) : null;
async function scenario(name, fn) {
  if (only && !only.test(name)) return;
  try { const note = await fn(); results.push(["PASS", name, note || ""]); console.log("PASS", name, note || ""); }
  catch (e) { results.push(["FAIL", name, e.message]); console.log("FAIL", name, e.message); }
}
const ev = (p, f, arg) => p.page.evaluate(f, arg);
const pause = () => document.getElementById("long").pause();
const play = () => document.getElementById("long").play();
const fire = (type) => document.getElementById("long").dispatchEvent(new Event(type));

(async () => {
  await startRelay();
  for (const port of ["8000", "8001"]) run("node", [SERVE, port]);
  run("node", [SERVE, "8002"], { env: { ...process.env, SLOW_SEEK_MS: "3000" } });
  await sleep(1200);
  console.log("extension under test:", EXT);
  const A = await profile("a"), B = await profile("b");
  await join(A, "Ann");
  await A.page.bringToFront();
  await sleep(1000);

  // late join: A is playing at ~30 s, then B joins
  await scenario("late join jumps to right spot", async () => {
    await ev(A, () => { const v = document.getElementById("long"); v.currentTime = 30; return v.play(); });
    await sleep(1500);
    await join(B, "Bob");
    const ms = await until(async () => { const s = await st(B); return s.t > 29 && !s.paused; }, "B at ~30s playing", 8000);
    const [a, b] = [await st(A), await st(B)];
    await until(async () => (await pill(A)) && (await pill(B)), "pills");
    return `A=${a.t.toFixed(1)} B=${b.t.toFixed(1)} after ${ms}ms; pillA="${await pill(A)}" pillB="${await pill(B)}"`;
  });

  const mirror = async (src, dst, action, expectPaused, toastRe, extra) => {
    await ev(src, action);
    const ms = await until(async () => { const s = await st(dst); return s.paused === expectPaused && (!extra || extra(s)); }, "mirror");
    await until(async () => { const t = await toast(dst); return t && toastRe.test(t); }, "toast on other", 2000);
    assert.equal(await toast(src), null, "no toast on originator");
    return ms;
  };
  const seek = () => { document.getElementById("long").currentTime = 120; };

  await scenario("A pause -> B pauses + toast only on B", async () => `${await mirror(A, B, pause, true, /⏸ Ann paused at 0:0/)}ms`);
  await sleep(2200);
  await scenario("A play -> B plays + toast only on B", async () => `${await mirror(A, B, play, false, /▶ Ann pressed play/)}ms`);
  await sleep(2200);
  await scenario("A seek -> B seeks + toast only on B", async () => `${await mirror(A, B, seek, false, /⏩ Ann jumped to 0:02:0/, (s) => s.t > 119)}ms`);
  await sleep(2200);
  await scenario("B pause -> A pauses + toast only on A", async () => `${await mirror(B, A, pause, true, /⏸ Bob paused/)}ms`);
  await sleep(2200);
  await scenario("B play -> A plays + toast only on A", async () => `${await mirror(B, A, play, false, /▶ Bob pressed play/)}ms`);
  await sleep(2200);
  await scenario("B seek -> A seeks + toast only on A", async () => `${await mirror(B, A, () => { document.getElementById("long").currentTime = 200; }, false, /⏩ Bob jumped to 0:03:2/, (s) => s.t > 199)}ms`);
  await sleep(2200);

  await scenario("follower buffering (synthetic waiting/playing on A, B leads) -> B pauses, then resumes", async () => {
    await ev(A, fire, "waiting");
    await until(async () => (await st(B)).paused, "B paused");
    const tt = await toast(B);
    assert(/Waiting for Ann/.test(tt || ""), "toast: " + tt);
    const amber = await pill(B);
    assert(/amber/.test(amber || ""), "pill not amber: " + amber);
    await ev(A, fire, "playing");
    await until(async () => !(await st(B)).paused, "B resumed");
    await sleep(500);
    assert.equal((await st(A)).paused, false, "A still playing");
    return `toast="${tt}" pill="${amber}"`;
  });
  await sleep(2200);

  await scenario("#1 leader buffering (synthetic waiting on B, who acted last) -> A stays paused through heartbeats, resumes on ready", async () => {
    await ev(B, () => { document.getElementById("long").currentTime = 150; }); // B is now the leader
    await until(async () => (await st(A)).t > 149, "A followed B's seek");
    await sleep(2200);
    await ev(B, fire, "waiting");
    await until(async () => (await st(A)).paused, "A paused");
    // two heartbeat periods: before the fix A resumed within 3 s and rubber-banded
    for (let i = 0; i < 14; i++) { await sleep(500); assert.equal((await st(A)).paused, true, `A resumed while B buffering (after ${(i + 1) * 0.5}s)`); }
    await ev(B, fire, "playing");
    await until(async () => !(await st(A)).paused, "A resumed after ready");
    await sleep(4000);
    const [a, b] = [await st(A), await st(B)];
    assert(!a.paused && !b.paused && Math.abs(a.t - b.t) < 2.5, `in sync after: A=${a.t.toFixed(1)} B=${b.t.toFixed(1)}`);
    return `A held paused 7 s; after ready A=${a.t.toFixed(1)} B=${b.t.toFixed(1)}`;
  });
  await sleep(2200);

  await scenario("both pause together -> no flapping", async () => {
    await ev(A, play); await ev(B, play); await sleep(1500);
    const c0 = [await counts(A), await counts(B)];
    await Promise.all([ev(A, pause), ev(B, pause)]);
    await sleep(6000);
    const [sa, sb] = [await st(A), await st(B)];
    assert(sa.paused && sb.paused, "both paused");
    const c1 = [await counts(A), await counts(B)];
    await sleep(4000);
    const c2 = [await counts(A), await counts(B)];
    assert.deepEqual(c1, c2, "event counts settled");
    return `deltas A=${JSON.stringify(c1[0])} vs ${JSON.stringify(c0[0])}, B=${JSON.stringify(c1[1])} vs ${JSON.stringify(c0[1])}; settled`;
  });
  await sleep(2200);

  await scenario("#5 opposite-kind simultaneous press (A pauses, B presses play) -> converge on one state, one leader", async () => {
    await ev(A, play);
    await until(async () => !(await st(B)).paused, "B playing");
    await sleep(2500);
    // B "presses play" while already playing (a synthetic play event is what the content script sees)
    await Promise.all([ev(A, pause), ev(B, fire, "play")]);
    await sleep(5000);
    const [a, b] = [await st(A), await st(B)];
    assert.equal(a.paused, b.paused, `diverged: A paused=${a.paused} B paused=${b.paused}`);
    const c1 = [await counts(A), await counts(B)];
    await sleep(4000);
    const [a2, b2] = [await st(A), await st(B)];
    assert.equal(a2.paused, b2.paused, "diverged later");
    assert.deepEqual([await counts(A), await counts(B)], c1, "event counts settled");
    if (!a2.paused) assert(Math.abs(a2.t - b2.t) < 2.5, `drift A=${a2.t} B=${b2.t}`);
    return `both ${a2.paused ? "paused" : "playing"}; A=${a2.t.toFixed(1)} B=${b2.t.toFixed(1)}`;
  });
  await sleep(2200);

  await scenario("iframe video stays passive (single synced frame, no overlay in iframe)", async () => {
    const info = [];
    for (const p of [A, B]) {
      const fr = p.page.frames().find((f) => f.url().includes("8001"));
      assert(fr, "iframe present");
      const r = await fr.evaluate(() => { const v = document.getElementById("fv"); return { t: v.currentTime, paused: v.paused, overlay: !!document.querySelector(".wt-root") }; });
      assert(r.paused && r.t === 0 && !r.overlay, "iframe active: " + JSON.stringify(r));
      assert(await p.page.evaluate(() => !!document.querySelector(".wt-root")), "top overlay present");
      info.push(JSON.stringify(r));
    }
    return info.join(" ");
  });

  await scenario("watching/seeking BEFORE joining, then joining at ~30 s -> jumps to partner", async () => {
    const C = await profile("c"), D = await profile("d");
    await join(C, "Cat", "room2");
    await ev(D, () => { const v = document.getElementById("long"); v.currentTime = 100; return v.play(); });
    await sleep(1500);
    await ev(C, () => { const v = document.getElementById("long"); v.currentTime = 30; return v.play(); });
    await sleep(1500);
    await join(D, "Dan", "room2");
    const ms = await until(async () => { const s = await st(D); return s.t > 29 && s.t < 40 && !s.paused; }, "D jumps to C", 8000);
    const [c, d] = [await st(C), await st(D)];
    await sleep(7000);
    const [c2, d2] = [await st(C), await st(D)];
    assert(Math.abs(c2.t - d2.t) < 2.5, `stayed in sync C=${c2.t} D=${d2.t}`);
    await C.ctx.close(); await D.ctx.close();
    return `C=${c.t.toFixed(1)} D=${d.t.toFixed(1)} after ${ms}ms; later C=${c2.t.toFixed(1)} D=${d2.t.toFixed(1)}`;
  });

  await scenario("iframe player recreated (new frameId) -> new frame elected and syncs", async () => {
    const url = `${PAGES}/player.html`;
    const E = await profile("e", url), F = await profile("f", url);
    const fv = (p) => p.page.frames().filter((f) => f.url().includes("8001")).pop();
    const fst = (p) => fv(p).evaluate(() => { const v = document.getElementById("fv"); return { t: v.currentTime, paused: v.paused }; });
    await join(E, "Eve", "room3"); await join(F, "Fay", "room3");
    await sleep(1500);
    const reload = (p) => p.page.evaluate(() => { document.getElementById("slot").innerHTML = '<iframe id="inner" src="http://localhost:8001/e2e/pages/frame.html" style="width:320px;height:180px;border:0"></iframe>'; });
    await reload(E); await reload(F);
    await sleep(2500);
    await fv(E).evaluate(() => document.getElementById("fv").play());
    await until(async () => !(await fst(F)).paused, "F plays after E plays in new frame");
    await fv(F).evaluate(() => document.getElementById("fv").pause());
    await until(async () => (await fst(E)).paused, "E pauses after F pauses");
    await E.ctx.close(); await F.ctx.close();
    return "play and pause mirrored via recreated iframe";
  });

  await scenario("#3 different videos (5 min vs 10 s) -> no jumps, toast 'is on a different video'", async () => {
    const G = await profile("g"), H = await profile("h", `${PAGES}/other-video.html`);
    await join(G, "Gus", "room5");
    await ev(G, () => { const v = document.getElementById("long"); v.currentTime = 60; return v.play(); });
    await sleep(1500);
    await join(H, "Hal", "room5");
    await until(async () => (await toasts(H)).some((t) => /Gus is on a different video/.test(t)), "toast on H", 6000);
    await ev(G, pause);
    await sleep(1500);
    await ev(G, () => { document.getElementById("long").currentTime = 5; });
    await sleep(4000); // includes a heartbeat
    const h = await st(H), g = await st(G);
    assert(h.paused && h.t < 1, `H moved: ${JSON.stringify(h)}`);
    const th = await toasts(H);
    assert(!th.some((t) => /paused at|jumped to|pressed play/.test(t)), "H showed sync toasts: " + th);
    assert(g.t > 4 && g.t < 6, `G moved: ${JSON.stringify(g)}`);
    assert(!(await toasts(G)).some((t) => /Hal/.test(t) && !/different video/.test(t)), "G got sync toasts from H");
    await G.ctx.close(); await H.ctx.close();
    return `H stayed at ${h.t.toFixed(1)} paused; H toasts=${JSON.stringify(th)}`;
  });

  await scenario("#2 slow seeks (SLOW_SEEK_MS=3000) -> no bounce back, no false 'jumped' toast", async () => {
    const url = "http://localhost:8002/e2e/pages/index.html";
    const I = await profile("i", url), J = await profile("j", url);
    await join(I, "Ivy", "room6");
    await ev(I, play);
    await sleep(1500);
    await join(J, "Jon", "room6");
    await until(async () => !(await st(J)).paused, "J joined and playing", 8000);
    await sleep(2000);
    await clearToasts(I); await clearToasts(J);
    await ev(I, () => { document.getElementById("long").currentTime = 240; });
    await until(async () => (await st(J)).t > 239, "J reached 240", 10000);
    const t0 = Date.now(); let minI = Infinity;
    while (Date.now() - t0 < 6000) { minI = Math.min(minI, (await st(I)).t); await sleep(100); }
    const seekMs = await J.page.evaluate(() => window.__seekMs.slice());
    const [i, j] = [await st(I), await st(J)];
    const ti = await toasts(I);
    assert(Math.max(...seekMs) > 800, `seek was not slow (${seekMs}); test is not exercising the bug`);
    assert(minI > 239, `I bounced back to ${minI.toFixed(1)}`);
    assert(!ti.some((t) => /jumped to/.test(t)), "false toast on I: " + ti);
    assert(Math.abs(i.t - j.t) < 2.5, `out of sync I=${i.t} J=${j.t}`);
    await I.ctx.close(); await J.ctx.close();
    return `J seek durations ${JSON.stringify(seekMs)}ms; I min=${minI.toFixed(1)}; I=${i.t.toFixed(1)} J=${j.t.toFixed(1)}; I toasts=${JSON.stringify(ti)}`;
  });

  // Seen live on cinejoy.pk: the follower's own seek takes seconds on a stream, the leader's
  // heartbeat lands before `seeked`, and the follower was yanked back to the leader's time.
  await scenario("#2b follower slow seek (SLOW_SEEK_MS=3000) -> not undone by leader heartbeat; leader follows", async () => {
    const url = "http://localhost:8002/e2e/pages/index.html";
    const K = await profile("k", url), L = await profile("l", url);
    await join(K, "Kim", "room6b");
    await ev(K, play);
    await sleep(1500);
    await join(L, "Lee", "room6b");
    await until(async () => !(await st(L)).paused, "L joined and playing", 8000);
    await sleep(2000);
    // L is the follower (K pressed play last); L seeks itself.
    await ev(L, () => { document.getElementById("long").currentTime = 240; });
    await until(async () => (await st(K)).t > 239, "K followed L to 240", 15000);
    const t0 = Date.now(); let minL = Infinity;
    while (Date.now() - t0 < 6000) { minL = Math.min(minL, (await st(L)).t); await sleep(100); }
    const seekMs = await L.page.evaluate(() => window.__seekMs.slice());
    const [k, l] = [await st(K), await st(L)];
    assert(minL > 239, `L was pulled back to ${minL.toFixed(1)}`);
    assert(Math.abs(k.t - l.t) < 2.5, `out of sync K=${k.t} L=${l.t}`);
    await K.ctx.close(); await L.ctx.close();
    return `L seek durations ${JSON.stringify(seekMs)}ms; L min=${minL.toFixed(1)}; K=${k.t.toFixed(1)} L=${l.t.toFixed(1)}`;
  });

  await scenario("sync on this site: 127.0.0.1 off by default, switch on from popup -> syncs without reload", async () => {
    const url = "http://127.0.0.1:8000/e2e/pages/index.html";
    const S = await profile("siteA", url), T = await profile("siteB", url);
    await join(S, "Sia", "room-site"); await join(T, "Tom", "room-site");
    await sleep(2000);
    assert((await pill(S)) === null && (await pill(T)) === null, "pill shown before the switch is on");
    for (const p of [S, T]) {
      await p.page.bringToFront();
      await p.popup.reload();
      await p.popup.locator("#site-host").waitFor();
      assert((await p.popup.textContent("#site-host")) === "127.0.0.1", "site-host text");
      await p.popup.click("#site-toggle");
    }
    await until(async () => /Synced with/.test((await pill(S)) || "") && /Synced with/.test((await pill(T)) || ""), "pills synced after switch", 8000);
    await ev(S, pause);
    await until(async () => (await st(T)).paused, "T paused after S paused", 5000);
    await S.ctx.close(); await T.ctx.close();
  });

  await scenario("#13 relay down -> amber 'Reconnecting…' pill; back up -> 'Synced with'", async () => {
    await stopRelay();
    await until(async () => /Reconnecting…/.test((await pill(A)) || "") && /amber/.test((await pill(A)) || ""), "reconnecting pill", 5000);
    const during = await pill(A);
    await startRelay();
    await until(async () => /Synced with Bob/.test((await pill(A)) || "") && /Synced with Ann/.test((await pill(B)) || ""), "synced again", 20000);
    return `during="${during}" after="${await pill(A)}"`;
  });

  console.log("\n" + results.map((r) => r.join(" | ")).join("\n"));
  const failed = results.some((r) => r[0] === "FAIL");
  await A.ctx.close(); await B.ctx.close(); procs.forEach((p) => p.kill());
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("E2E ERROR", e); procs.forEach((p) => p.kill()); process.exit(2); });
