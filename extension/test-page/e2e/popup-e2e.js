const { chromium } = require("playwright");
const { spawn } = require("child_process");
// Popup e2e: join from two profiles, kill the relay, check "Connecting", restart, check rejoin.
// Usage (from this folder, after `npm install`): node popup-e2e.js
const path = require("path");
const REPO = path.resolve(__dirname, "../../..");
const EXT = path.resolve(process.env.WT_EXT || path.join(REPO, "extension"));
const SRV = path.join(REPO, "server");
const assert = require("assert");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server;
const startServer = () => { server = spawn("node", ["server.js"], { cwd: SRV, stdio: "inherit" }); return sleep(800); };
const stopServer = () => new Promise((r) => { server.once("exit", r); server.kill("SIGKILL"); });

async function profile(tag) {
  const ctx = await chromium.launchPersistentContext(require("os").tmpdir() + `/wt-e2e-${tag}-${Date.now()}`, {
    headless: false,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  let sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  const id = sw.url().split("/")[2];
  const page = await ctx.newPage();
  await page.goto(`chrome-extension://${id}/popup.html`);
  return { ctx, page };
}
const text = (p) => p.locator("#room-view").innerText().catch(() => "");
async function waitText(p, re, label) {
  for (let i = 0; i < 60; i++) { const t = await text(p); if (re.test(t)) return t; await sleep(500); }
  throw new Error(`timeout ${label}: ${await text(p)}`);
}
async function assertRomanticNote(page) {
  const note = page.locator("#romantic-note");
  assert.equal(await note.isVisible(), true);
  assert.equal(await note.innerText(), "I'm thinking of you, my love.");
  assert.equal(await page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth
  ), true);
}

(async () => {
  await startServer();
  const A = await profile("a"), B = await profile("b");
  for (const p of [A.page, B.page]) await assertRomanticNote(p);
  for (const [p, n] of [[A.page, "Ann"], [B.page, "Bob"]]) {
    // The default server is the deployed Render relay; use the local one this test starts.
    await p.fill("#name", n); await p.fill("#room", "movienight");
    await p.evaluate(() => { document.getElementById("serverUrl").value = "ws://localhost:8787"; });
    await p.click("text=Join room");
  }
  for (const p of [A.page, B.page]) {
    const t = await waitText(p, /Synced[\s\S]*Ann[\s\S]*Bob|Synced[\s\S]*Bob[\s\S]*Ann/, "2 members");
    console.log("CONNECTED:", t.replace(/\n/g, " | "));
    assert.equal(await p.locator("#people > div").count(), 2);
    await assertRomanticNote(p);
  }
  await stopServer();
  for (const p of [A.page, B.page]) console.log("AFTER KILL:", (await waitText(p, /Connecting/, "connecting")).replace(/\n/g, " | "));
  await sleep(3000);
  await startServer();
  for (const p of [A.page, B.page]) {
    const t = await waitText(p, /Synced · room\s*movienight[\s\S]*(Ann|Bob)[\s\S]*(Ann|Bob)/, "reconnected");
    assert.equal(await p.locator("#people > div").count(), 2);
    console.log("RECONNECTED:", t.replace(/\n/g, " | "));
  }
  // popup reopen shows state from storage/background
  await A.page.reload();
  await assertRomanticNote(A.page);
  console.log("REOPENED:", (await waitText(A.page, /Synced/, "reopen")).replace(/\n/g, " | "));
  console.log("E2E PASS");
  await A.ctx.close(); await B.ctx.close(); server.kill();
})().catch((e) => { console.error("E2E FAIL", e); server && server.kill(); process.exit(1); });
