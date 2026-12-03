/* KeepStat tracking script: no cookies, nothing stored on the device. https://keepstat.vercel.app */
(function () {
  var s = document.currentScript, key = s && s.getAttribute("data-site");
  if (!key || navigator.webdriver || /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname) && !s.hasAttribute("data-local")) return;
  var api = s.src.replace(/\/k\.js(\?.*)?$/, "") + "/api/collect", last = "";
  function send(t) {
    var body = JSON.stringify({ s: key, t: t, u: location.href, r: document.referrer || null });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(api, body)) return;
    } catch (e) {}
    try { fetch(api, { method: "POST", body: body, keepalive: true, mode: "no-cors" }); } catch (e) {}
  }
  function view() {
    if (location.href === last) return;
    last = location.href;
    send("pageview");
  }
  // single-page apps: count client-side navigations too
  var push = history.pushState;
  history.pushState = function () { push.apply(this, arguments); setTimeout(view, 0); };
  addEventListener("popstate", view);
  addEventListener("pagehide", function () { send("end"); });
  if (document.visibilityState === "prerender") document.addEventListener("visibilitychange", view, { once: true });
  else view();
})();
