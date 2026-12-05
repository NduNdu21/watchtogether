(function () {
  function normalizeHost(hostname) {
    return String(hostname || "").toLowerCase().replace(/^www\./, "");
  }

  function ALWAYS_ON(host) {
    const h = normalizeHost(host);
    return h === "cinejoy.pk" || h.endsWith(".cinejoy.pk") || h === "localhost";
  }

  function hostAllowed(hostname, sites = []) {
    const h = normalizeHost(hostname);
    if (ALWAYS_ON(h)) return true;
    return sites.some((s) => {
      const site = normalizeHost(s);
      return site !== "" && (h === site || h.endsWith("." + site));
    });
  }

  function isAllowedContext(loc = location, sites = []) {
    const ao = loc.ancestorOrigins;
    if (ao && ao.length > 0) {
      try {
        return hostAllowed(new URL(ao[ao.length - 1]).hostname, sites);
      } catch {
        return false;
      }
    }
    return hostAllowed(loc.hostname, sites);
  }

  function siteForUrl(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== "http:" && u.protocol !== "https:") return null;
      return normalizeHost(u.hostname) || null;
    } catch {
      return null;
    }
  }

  function pickVideo(videos) {
    const list = Array.from(videos || []);
    if (list.length === 0) return null;
    const finite = list.filter((v) => Number.isFinite(v.duration));
    const pool = finite.length > 0 ? finite : list;
    const area = (v) => (v.clientWidth || 0) * (v.clientHeight || 0);
    let best = pool[0];
    for (const v of pool.slice(1)) {
      const d = finite.length > 0 ? v.duration - best.duration : 0;
      if (d > 0 || (d === 0 && area(v) > area(best))) best = v;
    }
    return best;
  }

  function watch(doc, onVideo) {
    let current;
    let first = true;
    const listened = new Set();
    function check() {
      const videos = Array.from(doc.querySelectorAll("video"));
      for (const v of videos) {
        if (!listened.has(v)) {
          listened.add(v);
          v.addEventListener("loadedmetadata", check);
        }
      }
      const picked = pickVideo(videos);
      if (first || picked !== current) {
        first = false;
        current = picked;
        onVideo(picked);
      }
    }
    const observer = new MutationObserver(check);
    observer.observe(doc.documentElement || doc, { childList: true, subtree: true });
    check();
    return function stop() {
      observer.disconnect();
      for (const v of listened) v.removeEventListener("loadedmetadata", check);
      listened.clear();
    };
  }

  const api = { normalizeHost, hostAllowed, isAllowedContext, siteForUrl, ALWAYS_ON, pickVideo, watch };
  globalThis.WTFinder = api;
  if (typeof module !== "undefined") module.exports = api;
})();
