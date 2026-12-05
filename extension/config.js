(function () {
  // The one place the default relay URL lives (loaded by background.js and popup.html).
  const DEFAULT_SERVER_URL = "wss://watchtogether-bj50.onrender.com";

  // The relay's plain-HTTP root for a ws(s) relay URL. A GET there wakes a sleeping free-tier
  // host before the WebSocket connect needs it. null if the URL isn't ws:// or wss://.
  function wakeUrl(wsUrl) {
    try {
      const u = new URL(wsUrl);
      if (u.protocol !== "ws:" && u.protocol !== "wss:") return null;
      return `${u.protocol === "wss:" ? "https:" : "http:"}//${u.host}/`;
    } catch {
      return null;
    }
  }

  const api = { DEFAULT_SERVER_URL, wakeUrl };
  globalThis.WTConfig = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
