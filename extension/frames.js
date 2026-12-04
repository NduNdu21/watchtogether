(function () {
  const score = (c) => ({
    d: Number.isFinite(c.duration) ? c.duration : -1,
    a: c.area || 0,
  });

  // True if candidate beats current: longer finite duration wins, tie goes to larger area.
  function better(cand, cur) {
    const c = score(cand);
    const o = score(cur);
    return c.d > o.d || (c.d === o.d && c.a > o.a);
  }

  // cur: {frameId, duration, area} or null; cand: same shape.
  // Returns {elected: <entry or cur>, won: bool, demoted: <frameId|null>}.
  function elect(cur, cand) {
    if (!cur) return { elected: cand, won: true, demoted: null };
    if (cur.frameId === cand.frameId) return { elected: cand, won: true, demoted: null };
    if (better(cand, cur)) return { elected: cand, won: true, demoted: cur.frameId };
    return { elected: cur, won: false, demoted: null };
  }

  const api = { better, elect };
  globalThis.WTFrames = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
