(function () {
  // The one place the default relay URL lives (loaded by background.js and popup.html).
  const api = { DEFAULT_SERVER_URL: "wss://watchtogether-bj50.onrender.com" };
  globalThis.WTConfig = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
