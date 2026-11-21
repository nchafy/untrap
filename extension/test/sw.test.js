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

  console.log(`${pass} passed, ${failures.length} failed`);
  for (const f of failures) console.log(`  FAIL ${f}`);
  if (failures.length) process.exit(1);
})();
