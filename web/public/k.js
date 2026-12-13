/* KeepStat tracking script: no cookies, nothing stored on the device. https://keepstat.vercel.app */
(function () {
  var s = document.currentScript, key = s && s.getAttribute("data-site");
  if (!key || navigator.webdriver || /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname) && !s.hasAttribute("data-local")) return;
  var api = s.src.replace(/\/k\.js(\?.*)?$/, "") + "/api/collect", last = "";
  function send(t, k) {
    var o = { s: key, t: t, u: location.href, r: document.referrer || null };
    if (k) o.k = k;
    var body = JSON.stringify(o);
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
  // clicks: anything marked data-keepstat="Label", links to other sites, downloads, email and phone links.
  // Only the label or the link's host / file name is sent, never the full URL (it can hold personal data).
  var FILE = /\.(pdf|zip|rar|7z|gz|dmg|exe|msi|pkg|apk|csv|xlsx?|docx?|pptx?|mp3|mp4|mov|epub)$/i;
  function label(el) {
    for (; el && el !== document; el = el.parentNode) {
      if (el.nodeType !== 1) continue;
      var tag = el.getAttribute("data-keepstat");
      if (tag) return tag.slice(0, 100);
      if (el.tagName === "A" && el.href) {
        var a = el, p = a.protocol;
        if (p === "mailto:") return "Email link";
        if (p === "tel:") return "Phone link";
        if (!/^https?:$/.test(p)) return null;
        var file = (a.pathname.split("/").pop() || "");
        if (a.hasAttribute("download") || FILE.test(file)) return "Download: " + (decodeURIComponentSafe(file) || a.hostname);
        if (a.hostname && a.hostname !== location.hostname) return "Outbound: " + a.hostname.replace(/^www\./, "");
        return null;
      }
    }
    return null;
  }
  function decodeURIComponentSafe(v) { try { return decodeURIComponent(v); } catch (e) { return v; } }
  function click(e) {
    if (e.type === "auxclick" && e.button !== 1) return; // middle click opens a link too
    var k = label(e.target);
    if (k) send("click", k);
  }
  addEventListener("click", click, true);
  addEventListener("auxclick", click, true);
  // single-page apps: count client-side navigations too
  var push = history.pushState;
  history.pushState = function () { push.apply(this, arguments); setTimeout(view, 0); };
  addEventListener("popstate", view);
  addEventListener("pagehide", function () { send("end"); });
  if (document.visibilityState === "prerender") document.addEventListener("visibilitychange", view, { once: true });
  else view();
})();
