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

const listeners = { message: [], navigate: [], installed: [], alarm: [],
                   tabRemoved: [], tabUpdated: [] };
//: Everything the composer does, in order, so the ORDER can be asserted: the
//: User-Agent rule has to be in place before the tab is sent to Instagram.
const sw = { windows: [], rules: [], navigations: [], injected: [] };
let nextTabId = 41;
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
  tabs: {
    update: async (tabId, opts) => {
      sw.navigations.push({ tabId, url: opts && opts.url });
      calls.push({ fn: "tabs.update", tabId, ...opts });
    },
    query: async () => [],
    onRemoved: {
      addListener: (fn) => listeners.tabRemoved.push(fn),
      removeListener: (fn) => {
        const i = listeners.tabRemoved.indexOf(fn);
        if (i >= 0) listeners.tabRemoved.splice(i, 1);
      },
    },
    //: The flow starter waits for the window's own navigation to finish, and
    //: must take its listener back off again — one left behind would fire for
    //: every page the reader loads afterwards.
    onUpdated: {
      addListener: (fn) => listeners.tabUpdated.push(fn),
      removeListener: (fn) => {
        const i = listeners.tabUpdated.indexOf(fn);
        if (i >= 0) listeners.tabUpdated.splice(i, 1);
      },
    },
  },
  windows: {
    getLastFocused: async () => ({ focused: false }),
    create: async (opts) => {
      const tab = { id: nextTabId++ };
      const win = { id: 900 + tab.id, tabs: [tab] };
      sw.windows.push({ ...opts, tabId: tab.id });
      return win;
    },
  },
  declarativeNetRequest: {
    updateSessionRules: async (opts) => {
      sw.rules.push(opts);
      calls.push({ fn: "updateSessionRules", ...opts });
    },
  },
  scripting: {
    insertCSS: async (opts) => { calls.push({ fn: "insertCSS", ...opts }); },
    removeCSS: async (opts) => { calls.push({ fn: "removeCSS", ...opts }); },
    executeScript: async (opts) => {
      sw.injected.push({ tabId: opts.target && opts.target.tabId,
                         src: String(opts.func) });
      calls.push({ fn: "executeScript", tabId: opts.target && opts.target.tabId });
      return [{ result: null }];
    },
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

  /* ---------- the story composer ---------- */

  /* Measured before this existed (tools/uat/story_ua_only.py,
   * story_header_only.py): Instagram serves a story composer only to a narrow
   * viewport asked for by a phone's User-Agent, the WIDTH is what decides it,
   * and the request header alone is enough — with `navigator.userAgent` left as
   * the desktop string the composer still appeared, which is why nothing is
   * injected into the page's world.
   *
   * What can go wrong here is ORDER and SCOPE. A window created straight at
   * Instagram sends a desktop header for the one request that chooses which app
   * is served; and a rule bound to a tab but not to Instagram would announce a
   * phone to anywhere that window was later pointed.
   */
  {
    const send = (msg) => {
      let answer;
      for (const fn of listeners.message) {
        const kept = fn(msg, { tab: { id: 7 }, frameId: 0 }, (r) => { answer = r; });
        if (kept) break;
      }
      return () => answer;
    };
    const settle = async () => {
      for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
    };

    const before = sw.windows.length;
    //: A one-pixel PNG, so what crosses can be identified on the other side.
    const PHOTO = { name: "story.png", type: "image/png", size: 70,
                    b64: "iVBORw0KGgoAAAANSUhEUg==" };
    const answer = send({ type: "open-story-composer", photo: PHOTO });
    await settle();

    check("composer: a window is opened", sw.windows.length === before + 1,
      `${sw.windows.length - before} windows`);
    const win = sw.windows[sw.windows.length - 1];

    /* THE WIDTH IS THE WHOLE POINT. At 1512 wide the composer is not served at
     * all, measured, so a window that forgets its width has no composer in it. */
    check("composer: the window is narrow enough for the composer to be served",
      !!win && win.width <= 430, `width=${win && win.width}`);
    check("composer: and it is a popup, not a tab in the reader's window",
      !!win && win.type === "popup", `type=${win && win.type}`);
    //: Opened blank, so the rule is in place before the first request.
    check("composer: the window starts blank rather than at Instagram",
      !!win && win.url === "about:blank", `url=${win && win.url}`);

    const rule = sw.rules[sw.rules.length - 1];
    const added = rule && rule.addRules && rule.addRules[0];
    check("composer: a session rule is added", !!added, JSON.stringify(rule));
    check("composer: it sets the user-agent header",
      !!added && added.action.type === "modifyHeaders" &&
        added.action.requestHeaders.some(
          (h) => h.header === "user-agent" && h.operation === "set" &&
            /iPhone/.test(h.value)),
      JSON.stringify(added && added.action));
    check("composer: it is bound to that one tab",
      !!added && Array.isArray(added.condition.tabIds) &&
        added.condition.tabIds.length === 1 &&
        added.condition.tabIds[0] === win.tabId,
      JSON.stringify(added && added.condition.tabIds));
    /* AND TO INSTAGRAM. Bound to the tab alone, a reader who typed another
     * address into that window would announce a phone to a site that never
     * asked for one. */
    check("composer: and to Instagram, so no other site is told a phone asked",
      !!added && Array.isArray(added.condition.requestDomains) &&
        added.condition.requestDomains.includes("instagram.com"),
      JSON.stringify(added && added.condition.requestDomains));
    check("composer: a stale rule for a reused tab id is removed first",
      !!rule && Array.isArray(rule.removeRuleIds) &&
        rule.removeRuleIds.length === 1,
      JSON.stringify(rule && rule.removeRuleIds));

    /* ORDER. The rule must be in place before the navigation: the first
     * request is the one that decides which app Instagram serves. */
    const ruleAt = calls.findIndex((c) => c.fn === "updateSessionRules");
    const navAt = calls.findIndex((c) => c.fn === "tabs.update");
    check("composer: the rule is in place BEFORE the tab goes to Instagram",
      ruleAt !== -1 && navAt !== -1 && ruleAt < navAt,
      `rule at ${ruleAt}, navigation at ${navAt}`);
    const nav = sw.navigations[sw.navigations.length - 1];
    check("composer: and the tab is sent to Instagram",
      !!nav && /instagram\.com/.test(nav.url || "") && nav.tabId === win.tabId,
      JSON.stringify(nav));

    check("composer: the caller is told it worked",
      !!answer() && answer().ok === true, JSON.stringify(answer()));

    /* ---- the handover ----
     *
     * Measured before this existed: Chrome refuses a file picker to a script
     * (`showPicker()` raised NotAllowedError with
     * `navigator.userActivation.isActive === false`), so pressing Instagram's
     * own tile from an injected script cannot work. What does work is assigning
     * `input.files` and dispatching `change`, which takes the page to
     * `/create/story/` — and the editor then draws only if `screen.orientation`
     * reads portrait.
     *
     * Nothing is injected until the window has loaded, so the arm drives the
     * tab's own `complete` before asserting.
     */
    {
      const beforeInject = sw.injected.length;
      const fire = (info, tab) => {
        for (const fn of [...listeners.tabUpdated]) fn(win.tabId, info, tab);
      };

      fire({ status: "loading" }, { url: "https://www.instagram.com/" });
      await settle();
      check("composer: nothing is injected while the window is still loading",
        sw.injected.length === beforeInject,
        `${sw.injected.length - beforeInject} injections too early`);

      /* ABOUT:BLANK COMPLETES FIRST, and must not count.
       *
       * The window is created at about:blank so the User-Agent rule can be in
       * place before the first request. Measured live: a one-shot listener
       * fired on that completion, took itself off, and the Instagram load that
       * followed was never furnished — the reader got a feed with a landscape
       * screen and no photo in it. Nothing in the first version of this arm
       * could see it, because the arm chose which statuses to fire. */
      fire({ status: "complete" }, { url: "about:blank" });
      await settle();
      check("composer: the window's blank first load does not count as ready",
        sw.injected.length === beforeInject,
        `${sw.injected.length - beforeInject} injections into about:blank`);

      fire({ status: "complete" }, { url: "https://www.instagram.com/" });
      await settle();
      await settle();

      const mineOnly = sw.injected.filter((i) => i.tabId === win.tabId);
      check("composer: everything injected goes to that one tab",
        mineOnly.length === sw.injected.length && mineOnly.length >= 1,
        `${mineOnly.length} of ${sw.injected.length}`);

      const srcs = mineOnly.map((i) => i.src).join("\n");
      /* THE ORIENTATION IS THE GATE, confirmed the hard way.
       *
       * It was removed once, on a live reading that showed the editor drawing
       * while `screen.orientation` said landscape — and that reading came from
       * a probe injected into the ISOLATED world, which never sees a property
       * redefined in the page's own. With the patch gone the same window showed
       * "Rotate your device to add to your story" and offered no way to post.
       */
      check("composer: the window is told its screen is portrait",
        /portrait-primary/.test(srcs), "no orientation patch was injected");
      check("composer: and the photo is handed to the composer's own input",
        /input\.files\s*=\s*dt\.files/.test(srcs) && /DataTransfer/.test(srcs),
        "no file assignment was injected");
      check("composer: by assigning files, not by asking for a picker",
        !/showPicker|\.click\(\)/.test(srcs),
        "something injected still tries to open a picker");
      check("composer: the photo that crosses is the one that was picked",
        srcs.includes(PHOTO.b64) || mineOnly.some((i) => i.src.includes("putPhoto")),
        "the bytes did not reach the injection");

      //: And it lets go of its listener, or it would fire for every page the
      //: reader opens next.
      const after = sw.injected.length;
      fire({ status: "complete" }, { url: "https://www.instagram.com/" });
      await settle();
      check("composer: a second load does not inject again",
        sw.injected.length === after,
        `${sw.injected.length - after} further injections`);
    }

    /* IT LETS GO. A rule left behind would keep asking as a phone for whatever
     * Chrome reuses that tab id for. */
    const rulesBefore = sw.rules.length;
    for (const fn of listeners.tabRemoved) fn(win.tabId, {});
    await settle();
    const cleanup = sw.rules[sw.rules.length - 1];
    check("composer: closing the window removes its rule",
      sw.rules.length === rulesBefore + 1 && !!cleanup &&
        Array.isArray(cleanup.removeRuleIds) &&
        cleanup.removeRuleIds.length === 1 && !cleanup.addRules,
      JSON.stringify(cleanup));

    //: And only its own. An unrelated tab closing must not touch it.
    const after = sw.rules.length;
    for (const fn of listeners.tabRemoved) fn(12345, {});
    await settle();
    check("composer: an unrelated tab closing removes nothing",
      sw.rules.length === after, `${sw.rules.length - after} extra calls`);

    //: And none of it reached a network from the worker.
    check("composer: opening it made no request of its own",
      reached.length === 0, JSON.stringify(reached.slice(0, 3)));
  }

  console.log(`${pass} passed, ${failures.length} failed`);
  for (const f of failures) console.log(`  FAIL ${f}`);
  if (failures.length) process.exit(1);
})();
