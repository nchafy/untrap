/**
 * Every name the extension reaches for must exist.
 *
 * This exists because removing a function while leaving a reference to it passes
 * every other suite. The engine's export list referenced `matchesText` after a
 * careless slice deleted the definition, which threw only in the browser —
 * `ReferenceError: matchesText is not defined`, with the extension half dead.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
let pass = 0;
const failures = [];
const check = (name, cond, detail) =>
  cond ? pass++ : failures.push(detail ? `${name} — ${detail}` : name);

/* ---------- the engine loads and every export resolves ---------- */

let loadError = null;
try {
  require("../src/shared/engine.js");
} catch (err) {
  loadError = err;
}
check("engine loads without throwing", !loadError, loadError && loadError.message);
const E = globalThis.UTAEngine || {};
check("engine defines its global", !!globalThis.UTAEngine);
if (loadError) {
  console.log(`${pass} passed, ${failures.length} failed`);
  for (const f of failures) console.log(`  FAIL ${f}`);
  process.exit(1);
}

const EXPECTED = [
  "OPS", "controlApplies", "compileCss", "matchesText", "ancestorToHide",
  "behavioursFor", "resolveRedirect", "appForHost", "presetState",
];
for (const name of EXPECTED) {
  check(`engine exports ${name}`, typeof E[name] !== "undefined", "missing");
}
for (const [name, value] of Object.entries(E)) {
  check(`engine export ${name} is defined`, value !== undefined);
}

/* ---------- every E.<name> a script reaches for actually exists ---------- */

const consumers = ["src/content/apply.js", "src/options/options.js", "src/popup/popup.js", "src/background/sw.js"];
for (const rel of consumers) {
  const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
  for (const ref of new Set([...src.matchAll(/\bE\.([a-zA-Z_$][\w$]*)/g)].map((m) => m[1]))) {
    // Any defined export. A timing constant the behaviour layer reads off the
    // engine — so the window and the delay inside it cannot drift apart — is a
    // number, and the function-or-object test refused it.
    check(`${rel} -> UTAEngine.${ref}`, typeof E[ref] !== "undefined",
      "not exported by the engine");
  }
  for (const ref of new Set([...src.matchAll(/\bS\.([a-zA-Z_$][\w$]*)/g)].map((m) => m[1]))) {
    check(`${rel} -> UTAStore.${ref}`, ["APPS", "DEFAULTS", "loadSettings", "saveSettings", "loadPacks", "deepDefaults"].includes(ref),
      "not exported by the store");
  }
}

/* ---------- no references to helpers that have been deleted ---------- */

const GONE = ["countLimiter", "overreachingSelectors", "withoutSelectors", "allowancesFor",
  "selectorsIn", "scheduleGuard", "runGuard"];
for (const rel of [...consumers, "src/shared/engine.js", "src/shared/store.js"]) {
  const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
  for (const name of GONE) {
    check(`${rel} has no reference to removed ${name}`, !new RegExp(`\\b${name}\\b`).test(src));
  }
}

/* ---------- every behaviour a rule declares has a consumer ---------- */

const apply = fs.readFileSync(path.join(ROOT, "src/content/apply.js"), "utf8");
const behaviourKeys = ["redirects", "hostRedirects", "blockScroll", "stopAutoplay",
  "stopAutoplayNext", "textHides", "paginations", "ancestorHides", "labelCuts"];
const packs = ["youtube", "reddit", "linkedin", "instagram"].map((a) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, "rules", `${a}.json`), "utf8"))
);
const emptyEnabled = {};
for (const pack of packs) for (const c of pack.controls) emptyEnabled[c.id] = true;
for (const pack of packs) {
  const b = E.behavioursFor(pack, emptyEnabled, "/");
  for (const key of Object.keys(b)) {
    check(`behaviour ${key} is known`, behaviourKeys.includes(key), "engine returns it but nothing lists it");
  }
}
// Each rule field that produces a behaviour must be handled somewhere in apply.js
for (const field of ["textHides", "paginations", "ancestorHides", "labelCuts", "blockScroll",
  "stopAutoplay", "redirects"]) {
  check(`apply.js consumes b.${field}`, apply.includes(`b.${field}`), "declared by rules but never applied");
}

/* ---------- the Validate probe must understand every mechanism ----------
 * Twice now a new mechanism shipped while the probe still reported it as having
 * no selectors, which left the tool blind to the control being debugged.
 */
const probeSrc = fs.readFileSync(path.join(ROOT, "src/shared/probe.js"), "utf8");
for (const field of ["ancestorHide", "pagination", "textHide", "labelCut"]) {
  check(`the probe understands c.${field}`, probeSrc.includes(`c.${field}`),
    "a control using it would report as having no selectors");
}
// One definition: the probe must not be duplicated into a consumer.
const optionsSrc = fs.readFileSync(path.join(ROOT, "src/options/options.js"), "utf8");
check("options.js uses the shared probe rather than its own copy",
  optionsSrc.includes("globalThis.UTAProbe") && !optionsSrc.includes("function probe("),
  "a second copy of the probe would drift from the one the tooling injects");

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  FAIL ${f}`);
  process.exit(1);
}
