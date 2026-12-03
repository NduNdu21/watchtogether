(function () {
  // The one place the default relay URL lives (loaded by background.js and popup.html).
  const api = { DEFAULT_SERVER_URL: "ws://localhost:8787" };
  globalThis.WTConfig = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
