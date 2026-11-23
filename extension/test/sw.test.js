/**
 * The service worker's stylesheet path, exercised against a recording `chrome`.
 *
 * This exists because `removeCSS` was called without `origin`, which defaults to
 * "AUTHOR", while `insertCSS` registered the sheet at "USER". The removal matched
 * nothing and *resolved*, so the empty catch had nothing to swallow: turning a
 * control off left the page still hidden until a reload, and every toggle
 * registered one more sheet. Nothing in the other suites can see this — it is a
 * mismatch between two arguments, both individually valid.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
let pass = 0;
const failures = [];
const check = (name, cond, detail) =>
  cond ? pass++ : failures.push(detail ? `${name} — ${detail}` : name);

/* ---------- a service worker environment, just enough of one ---------- */

const calls = [];
globalThis.importScripts = (...paths) => {
  for (const p of paths) require(path.join(ROOT, p));
};

const listeners = { message: [], navigate: [], installed: [], alarm: [] };
const store = { local: {}, session: {} };
const area = (bag) => ({
  get: async (key) => (key in bag ? { [key]: bag[key] } : {}),
  set: async (obj) => Object.assign(bag, obj),
  remove: async (key) => { delete bag[key]; },
  clear: async () => { for (const k of Object.keys(bag)) delete bag[k]; },
});

globalThis.chrome = {
  runtime: {
    id: "test",
    getURL: (p) => `chrome-extension://test/${p}`,
    onMessage: { addListener: (fn) => listeners.message.push(fn) },
    onInstalled: { addListener: (fn) => listeners.installed.push(fn) },
    openOptionsPage: () => {},
  },
  storage: { local: area(store.local), session: area(store.session) },
  webNavigation: { onBeforeNavigate: { addListener: (fn) => listeners.navigate.push(fn) } },
  alarms: { create: () => {}, onAlarm: { addListener: (fn) => listeners.alarm.push(fn) } },
  tabs: { update: async () => {}, query: async () => [] },
  windows: { getLastFocused: async () => ({ focused: false }) },
  scripting: {
    insertCSS: async (opts) => { calls.push({ fn: "insertCSS", ...opts }); },
    removeCSS: async (opts) => { calls.push({ fn: "removeCSS", ...opts }); },
  },
};

/* ---------- every way out to a network, recorded ----------
 *
 * Installed before the worker is loaded, because a request made at load time is
 * the one a later assertion cannot see. The stories row is the extension's only
 * request and it belongs in the content script: there the reader's cookies are
 * first-party, which is what authenticates it. An extension-origin request is
 * third-party for cookie purposes, so the same call moved in here would either
 * fail or ask Instagram for someone else's tray — neither was measured, and
 * neither is a thing to find out in a reader's browser. */
const reached = [];
/* Resolves rather than rejects. A rejection from a call the worker makes and
 * does not await is an unhandled rejection, which kills node before the
 * assertions below can report — so the trap that was supposed to catch a stray
 * request instead produced a suite with no output at all. */
globalThis.fetch = (url, opts) => {
  reached.push({ via: "fetch", url: String(url && url.url ? url.url : url), opts });
  return Promise.resolve({
    ok: false,
    status: 599,
    json: async () => ({}),
    text: async () => "",
  });
};
globalThis.XMLHttpRequest = function XMLHttpRequestTrap() {
  reached.push({ via: "XMLHttpRequest", url: "" });
  return { open: () => {}, send: () => {}, setRequestHeader: () => {} };
};
globalThis.WebSocket = function WebSocketTrap(url) {
  reached.push({ via: "WebSocket", url: String(url) });
};
globalThis.EventSource = function EventSourceTrap(url) {
  reached.push({ via: "EventSource", url: String(url) });
};
globalThis.navigator = {
  sendBeacon: (url) => {
    reached.push({ via: "sendBeacon", url: String(url) });
    return false;
  },
};

let loadError = null;
try {
  require("../src/background/sw.js");
} catch (err) {
  loadError = err;
}
check("service worker loads without throwing", !loadError, loadError && loadError.message);

if (loadError) {
  console.log(`${pass} passed, ${failures.length} failed`);
  for (const f of failures) console.log(`  FAIL ${f}`);
  process.exit(1);
}

check("service worker registers a message listener", listeners.message.length > 0);

const send = (msg) =>
  new Promise((resolve) => {
    const handled = listeners.message.some((fn) => fn(msg, { tab: { id: 7 }, frameId: 0 }, resolve));
    if (!handled) resolve(null);
  });

(async () => {
  /* ---------- an enable inserts at USER origin ---------- */
  calls.length = 0;
  await send({ type: "inject-css", css: "a{display:none}", previous: "" });
  const inserted = calls.filter((c) => c.fn === "insertCSS");
  check("enabling inserts one stylesheet", inserted.length === 1, `got ${inserted.length}`);
  check("the inserted stylesheet is USER origin", inserted[0] && inserted[0].origin === "USER",
    inserted[0] && `origin was ${String(inserted[0].origin)}`);

  /* ---------- a disable removes the same sheet, at the same origin ---------- */
  calls.length = 0;
  await send({ type: "inject-css", css: "", previous: "a{display:none}" });
  const removed = calls.filter((c) => c.fn === "removeCSS");
  check("disabling removes one stylesheet", removed.length === 1, `got ${removed.length}`);
  check("the removal names the same css", removed[0] && removed[0].css === "a{display:none}");
  /* The whole point. An origin that does not match the insert removes nothing,
   * and resolves while doing it. */
  check("the removal uses the same origin as the insert",
    removed[0] && removed[0].origin === "USER",
    removed[0] && `removeCSS origin was ${String(removed[0].origin)}, insertCSS used "USER"`);

  /* ---------- a replace removes before it inserts ---------- */
  calls.length = 0;
  await send({ type: "inject-css", css: "b{display:none}", previous: "a{display:none}" });
  check("a replacement removes then inserts",
    calls.map((c) => c.fn).join(",") === "removeCSS,insertCSS", calls.map((c) => c.fn).join(","));
  const pair = { rm: calls.find((c) => c.fn === "removeCSS"), ins: calls.find((c) => c.fn === "insertCSS") };
  check("a replacement keeps one origin throughout",
    pair.rm && pair.ins && pair.rm.origin === pair.ins.origin,
    pair.rm && pair.ins && `${String(pair.rm.origin)} vs ${String(pair.ins.origin)}`);

  /* ---------- failures must be named, not swallowed ---------- */
  const src = fs.readFileSync(path.join(ROOT, "src/background/sw.js"), "utf8");
  const callAt = src.indexOf("scripting.removeCSS");
  const removeBlock = src.slice(callAt, callAt + 260);
  check("a failed removal is reported rather than discarded",
    /catch\s*\(/.test(removeBlock) && /warn|error/.test(removeBlock),
    "the catch around removeCSS is empty, so a silent no-op looks like a success");

  /* ---------- the network surface, where the README's claim is cashed ----------
   *
   * README.md used to say the extension makes no network call. One control now
   * does, and the sentence has been rewritten to say exactly which. These two
   * checks are what keep that rewritten sentence true: the request stays in the
   * content script, and nothing else in src/ grows a second one quietly. */

  // Every entry point the worker has, driven once, with the traps watching.
  for (const fn of listeners.navigate) {
    try {
      await fn({ frameId: 0, tabId: 7, url: "https://www.instagram.com/?variant=following" });
    } catch {}
  }
  for (const fn of listeners.alarm) {
    try {
      await fn({ name: "uta-heartbeat" });
    } catch {}
  }
  for (const fn of listeners.installed) {
    try {
      await fn({ reason: "install" });
    } catch {}
  }
  await send({ type: "gate-passed", app: "instagram" });
  await send({ type: "inject-css", css: "a{display:none}", previous: "" });
  // The tray's own endpoint, offered to the worker as a message, must not be fetched.
  await send({ type: "fetch-tray", endpoint: "/api/v1/feed/reels_tray/" });
  await new Promise((r) => setTimeout(r, 50));

  check("the service worker makes no network request of any kind",
    reached.length === 0,
    `it reached ${reached.map((r) => `${r.via} ${r.url}`).join("; ")}`);
  check("and asks nothing of instagram.com in particular",
    !reached.some((r) => /instagram\.com|reels_tray/.test(r.url)),
    "the tray request belongs in the content script, where the reader's session " +
    "cookie is first-party; from the extension origin it is a third-party cookie " +
    "and was never measured");

  /* One call site, named. A grep in a validation report rots the moment someone
   * adds a second; this is the same sweep as a check, so it rots loudly. */
  const SRC = path.join(ROOT, "src");
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
    );
  // Call shapes, not the words: `"x-requested-with": "XMLHttpRequest"` is a
  // header name Instagram's own app sends, and matching the bare word would
  // count it as a second way out.
  const WAYS_OUT = [/(?<![\w.$])fetch\s*\(/, /new\s+XMLHttpRequest\b/,
    /navigator\s*\.\s*sendBeacon\s*\(/, /new\s+WebSocket\b/, /new\s+EventSource\b/];
  const offOrigin = [];
  for (const file of walk(SRC).filter((f) => f.endsWith(".js"))) {
    const rel = path.relative(ROOT, file);
    fs.readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      if (!WAYS_OUT.some((re) => re.test(line))) return;
      // A fetch of the extension's own packaged file leaves no origin.
      if (/chrome\.runtime\.getURL/.test(line)) return;
      offOrigin.push(`${rel}:${i + 1}`);
    });
  }
  check("exactly one place in src/ can reach another origin",
    offOrigin.length === 1, offOrigin.join(", ") || "none found");
  check("and it is the stories row, in the content script",
    offOrigin.length === 1 && offOrigin[0].startsWith("src/content/apply.js:"),
    offOrigin.join(", "));

  /* The other way a page can reach a host: an image.
   *
   * The row draws faces, and their urls arrive inside a response body rather
   * than out of a rule file — so the sentence "nothing is asked of anyone
   * outside Instagram" has to be cashed here too. An <img> is not a `fetch`
   * and the sweep above cannot see it. One place, in the content script, and
   * the value it sets has been through E.avatarUrl. */
  const IMG_WAYS = [/new\s+Image\s*\(/, /createElement\(\s*["']img["']\s*\)/,
    /\.src\s*=[^=]/];
  const imgSites = [];
  for (const file of walk(SRC).filter((f) => f.endsWith(".js"))) {
    const rel = path.relative(ROOT, file);
    fs.readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      if (!IMG_WAYS.some((re) => re.test(line))) return;
      if (/chrome\.runtime\.getURL/.test(line)) return;
      imgSites.push(`${rel}:${i + 1}`);
    });
  }
  //: Two lines, one place: the element is created and its source is set.
  check("the only image loaded from a url is the row's, in the content script",
    imgSites.length === 2 &&
      imgSites.every((s) => s.startsWith("src/content/apply.js:")),
    imgSites.join(", ") || "none found");
  check("and the url it loads has been through the avatar host gate",
    /img\.src\s*=\s*story\.avatar\b/.test(
      fs.readFileSync(path.join(ROOT, "src/content/apply.js"), "utf8")) &&
      /avatar:\s*avatarUrl\(/.test(
        fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8")),
    "a face loaded straight from the payload could point anywhere");

  /* The url is not a literal. It comes from the rule file through
   * E.sameOriginPath, which refuses anything carrying a host, so "instagram.com
   * only" survives an edit to rules/instagram.json. */
  const applySrc = fs.readFileSync(path.join(ROOT, "src/content/apply.js"), "utf8");
  const fetchAt = applySrc.search(/(?<![\w.$])fetch\s*\(/);
  const fetchCall = applySrc.slice(fetchAt, fetchAt + 40);
  check("the one request's destination is gated, not written in",
    /fetch\(\s*path\b/.test(fetchCall) &&
      /path\s*=\s*E\.sameOriginPath\(/.test(applySrc),
    fetchCall.split("\n")[0]);

  console.log(`${pass} passed, ${failures.length} failed`);
  for (const f of failures) console.log(`  FAIL ${f}`);
  if (failures.length) process.exit(1);
})();
