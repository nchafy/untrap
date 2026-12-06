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

/* ---------- nobody else's API key is committed ----------
 *
 * GitHub's secret scanning raised seven alerts against test/captures: Google's
 * own public YouTube web-client keys, named in the page source by
 * INNERTUBE_API_KEY, VOZ_API_KEY, LINK_API_KEY, LINK_API_KEY_REDIRECT and
 * apiKey. They are served to every visitor and are not this project's to
 * rotate, so they were resolved as used-in-tests — but a capture exists to
 * match selectors against, nothing reads those strings, and every NEW capture
 * would raise the alerts again. `tools/validate-offline.py` scrubs them as it
 * saves; this is what catches a capture that arrived another way.
 */
{
  const KEY = /AIza[0-9A-Za-z_-]{35}/;
  const skip = new Set(["build", "node_modules", ".git"]);
  const walk = (dir) => {
    const out = [];
    for (const name of fs.readdirSync(dir)) {
      if (skip.has(name)) continue;
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) out.push(...walk(full));
      else out.push(full);
    }
    return out;
  };
  const offenders = [];
  for (const file of walk(ROOT)) {
    let src;
    try {
      src = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const m = KEY.exec(src);
    if (m) offenders.push(`${path.relative(ROOT, file)} ${m[0].slice(0, 12)}...`);
  }
  check("no file carries a Google API key", offenders.length === 0,
    offenders.slice(0, 4).join(" | "));
  //: And the scrubber is still wired into the capture step, so the next one
  //: arrives clean rather than relying on somebody noticing this check.
  const vo = fs.readFileSync(path.join(ROOT, "tools/validate-offline.py"), "utf8");
  check("the capture step scrubs keys as it saves",
    /out\.write_text\(scrub_keys\(/.test(vo) && /def scrub_keys\(/.test(vo),
    "validate-offline.py saves a capture unscrubbed");
}

/* ---------- both UIs draw the same list ----------
 *
 * A reader meets the same controls twice: in the popup and on the options page.
 * The options page was trimmed to one row per decision and the popup was not,
 * so they disagreed — 17 rows against 23 for YouTube — and whichever a reader
 * looked at last was the one they believed. Nothing here could see it.
 *
 * Checked at the source, because the two files render their own markup and
 * there is nothing shared to assert against except the engine they both ask.
 */
{
  const UIS = ["src/options/options.js", "src/popup/popup.js"];
  //: What drawing switches rather than controls requires of either file.
  const NEEDS = [
    ["uiRows", /E\.uiRows\(/],
    ["groupOn", /E\.groupOn\(/],
    ["setGroup", /E\.setGroup\(/],
    ["groupsFor", /E\.groupsFor\(/],
    ["a group switch to press", /data-group=/],
  ];
  for (const rel of UIS) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    for (const [what, re] of NEEDS) {
      check(`${rel} uses ${what}`, re.test(src),
        "the two UIs would show different lists");
    }
    /* AND NEITHER MAY STILL WALK THE PACK'S CONTROLS INTO ROWS. That is what
     * the popup was doing: `p.controls.map(...)` straight into markup, one row
     * each.
     *
     * The PACK's array specifically. A group row maps its OWN members —
     * `r.controls.map((c) => requests(c))` — to carry their notes, and an
     * earlier version of this check flagged that, which is the legitimate
     * case. */
    check(`${rel} does not render a row per control`,
      !/\b(?:pack|p)\.controls\s*\n?\s*\.map\(/.test(src),
      "it builds its list from the pack's controls array rather than from uiRows");
  }
}

/* ---------- every observer waits ----------
 *
 * A MutationObserver on the document fires for every batch the site produces,
 * and a feed being scrolled produces them without pause. An observer that does
 * its work straight away spends the main thread on itself — scroll jank the
 * extension causes rather than removes.
 *
 * The compose tile's was written `new MutationObserver(() => run())`, and
 * `run()` does four `document.querySelector` passes over the whole document.
 * Every other observer in that file already waited on a trailing timer;
 * nothing made it a requirement.
 */
{
  const src = fs.readFileSync(path.join(ROOT, "src/content/apply.js"), "utf8");
  const marker = "new MutationObserver(";
  let at = src.indexOf(marker);
  let seen = 0;
  const immediate = [];
  while (at !== -1) {
    seen++;
    /* From the callback to where the observer starts watching.
     *
     * Acting at once is fine when the work is bounded by what CHANGED: the
     * autoplay stripper walks the records' own added nodes and queries inside
     * each one, and it has to run before playback starts, so a timer would be
     * wrong. What may not happen on every batch is a sweep of the whole
     * document — that is the cost a scrolling feed pays over and over. */
    const starts = src.indexOf(".observe(", at);
    const body = src.slice(at, starts === -1 ? at + 600 : starts);
    const waits = /setTimeout\(|requestAnimationFrame\(/.test(body);
    const sweepsDocument = /document\.querySelector|\brun\(\)|\bscan\(\)/.test(body);
    if (!waits && sweepsDocument) {
      const line = src.slice(0, at).split("\n").length;
      immediate.push(`apply.js:${line} ${body.split("\n")[0].trim().slice(0, 44)}`);
    }
    at = src.indexOf(marker, at + marker.length);
  }
  check("apply.js has observers to check", seen >= 5, `${seen} found`);
  check("no MutationObserver sweeps the document on every batch",
    immediate.length === 0, immediate.join(" | "));
}

/* ---------- nothing names a machine or a person ----------
 *
 * Seventeen scripts under tools/uat hardcoded `/Users/<someone>/...`, which
 * names whoever wrote them and runs on exactly one machine. A path like that is
 * also the kind of thing that only shows up when somebody else clones the
 * repository, so it gets a check rather than a tidy-up.
 */
{
  const HOME = /(^|[^\w])(\/Users\/[A-Za-z0-9._-]+|\/home\/[A-Za-z0-9._-]+|[A-Z]:\\\\Users\\\\[A-Za-z0-9._-]+)/;
  const skip = new Set(["build", "node_modules", ".git"]);
  const walk = (dir) => {
    const out = [];
    for (const name of fs.readdirSync(dir)) {
      if (skip.has(name)) continue;
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) out.push(...walk(full));
      else if (/\.(js|py|html|json|md|sh|css)$/.test(name)) out.push(full);
    }
    return out;
  };
  const offenders = [];
  for (const file of walk(ROOT)) {
    const src = fs.readFileSync(file, "utf8");
    for (const [i, line] of src.split("\n").entries()) {
      const m = HOME.exec(line);
      if (m) offenders.push(`${path.relative(ROOT, file)}:${i + 1} ${m[2]}`);
    }
  }
  check("no file names a home directory", offenders.length === 0,
    offenders.slice(0, 4).join(" | "));
}

/* ---------- every behaviour a rule declares has a consumer ---------- */

const apply = fs.readFileSync(path.join(ROOT, "src/content/apply.js"), "utf8");
const behaviourKeys = ["redirects", "hostRedirects", "blockScroll", "stopAutoplay",
  "textHides", "paginations", "ancestorHides", "labelCuts",
  "storiesRows", "blockHops", "composeTiles"];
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
  "stopAutoplay", "redirects", "storiesRows"]) {
  check(`apply.js consumes b.${field}`, apply.includes(`b.${field}`), "declared by rules but never applied");
}

/* ---------- the Validate probe must understand every mechanism ----------
 * Twice now a new mechanism shipped while the probe still reported it as having
 * no selectors, which left the tool blind to the control being debugged.
 */
const probeSrc = fs.readFileSync(path.join(ROOT, "src/shared/probe.js"), "utf8");
for (const field of ["ancestorHide", "pagination", "textHide", "labelCut", "storiesRow"]) {
  check(`the probe understands c.${field}`, probeSrc.includes(`c.${field}`),
    "a control using it would report as having no selectors");
}
/* ---------- one palette, two files that cannot share a stylesheet ----------
 *
 * apply.js carries the tokens as literals because a content script cannot read
 * a stylesheet it does not load, and the Load more button needs them. The
 * stories row does not: it copies Instagram's own tray, so its values are
 * measurements rather than this product's taste. That makes the list a
 * second copy of gate.html's `:root`, and a second copy that drifts is how one
 * fact gets two renderers. Nothing can derive it at runtime across that
 * boundary, so the check is here instead: a hue added to the gate and not to
 * apply.js, or either edited alone, fails. */
{
  const gate = fs.readFileSync(path.join(ROOT, "src/gate/gate.html"), "utf8");
  const applySrc = fs.readFileSync(path.join(ROOT, "src/content/apply.js"), "utf8");
  const root = (gate.match(/:root\s*\{([^}]*)\}/) || [, ""])[1];
  const token = (name) => {
    const m = root.match(new RegExp(`--${name}\\s*:\\s*([^;]+)`));
    return m ? m[1].trim() : null;
  };
  const ink = (applySrc.match(/const INK = \{([\s\S]*?)\};/) || [, ""])[1];
  const literal = (key) => {
    const m = ink.match(new RegExp(`\\b${key}\\s*:\\s*(.+?),\\s*\\n`));
    return m ? m[1].trim().replace(/^['"]|['"]$/g, "") : null;
  };
  // (INK key in apply.js, custom property in gate.html)
  for (const [key, name] of [["plate", "plate"], ["ink", "ink"], ["inkSoft", "ink-soft"],
    ["rule", "rule"], ["ruleFine", "rule-fine"], ["signal", "signal"]]) {
    const want = token(name);
    check(`INK.${key} is gate.html's --${name}`, want !== null && literal(key) === want,
      `apply.js has ${String(literal(key))}, gate.html has ${String(want)}`);
  }
  check("INK.sans is gate.html's --sans",
    token("sans") !== null && literal("sans") === token("sans"),
    `apply.js has ${String(literal("sans"))}, gate.html has ${String(token("sans"))}`);
  check("apply.js introduces no colour outside that set",
    (ink.match(/#[0-9a-fA-F]{3,8}/g) || []).every((hex) =>
      root.toLowerCase().includes(hex.toLowerCase())),
    (ink.match(/#[0-9a-fA-F]{3,8}/g) || []).join(",") +
      " — a new token must be justified where it is introduced");
}

/* ---------- a request is declared wherever it can be switched on ----------
 *
 * Two UIs render the same control list from the same packs, and either can turn
 * a control on. The popup showed labels and nothing else by rule, which meant a
 * reader could switch on the extension's only networked control there and never
 * read that it makes a request — the one sentence README.md's rewritten
 * no-network claim points them at. */
const SWITCHES = ["src/options/options.js", "src/popup/popup.js"];
for (const rel of SWITCHES) {
  const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
  /* Called, not matched as one literal template.
   *
   * The options page now draws SWITCHES, so the disclosure is rendered twice:
   * once for a control that is its own switch, and once for each member of a
   * group — folding a networked control into a group is not a reason to stop
   * telling the reader. Both call sites have to be there, or a group row would
   * carry a request nobody declared. */
  const calls = (src.match(/requests\(c\)/g) || []).length;
  check(`${rel} renders a control's \`requests\` sentence`,
    /c\.requests/.test(src) && calls >= (/uiRows/.test(src) ? 2 : 1),
    `a reader can switch a request on from here without being told it is one `
      + `(${calls} call site(s))`);
}
for (const pack of packs) {
  for (const c of pack.controls) {
    if (!c.storiesRow) continue;
    check(`${pack.app}/${c.id} carries the sentence those UIs render`,
      typeof c.requests === "string" && c.requests.trim().length > 0,
      "the field both UIs read is empty, so neither shows anything");
  }
}

/* A control with no switch, in both UIs. Each has its own copy of the control
 * list, so each can forget this separately: a checkbox drawn for a control with
 * no setting behind it is a click that reports back as a no-op, and the reader's
 * next move is to doubt the rest of the page. */
for (const rel of SWITCHES) {
  const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
  check(`${rel} draws a checkbox only for a control the reader can toggle`,
    /E\.isToggleable\(c\)\s*\n?\s*\?\s*`<input type="checkbox"/.test(src),
    "the checkbox is unconditional, so a control that ships on gets a dead one");
  check(`${rel} names the switch that turns an always-on control off`,
    /suppresses\s*\|\|\s*\[\]/.test(src) && /Always on/.test(src),
    "a reader who cannot find the off switch has been refused something");
}
for (const pack of packs) {
  for (const c of pack.controls) {
    if (c.alwaysOn !== true) continue;
    const off = pack.controls.filter((o) => (o.suppresses || []).includes(c.id));
    check(`${pack.app}/${c.id} ships on and has a switch that turns it off`,
      off.length > 0, "nothing suppresses it, so there is no way to decline it");
    check(`${pack.app}/${c.id} is in no preset, having no switch to set`,
      Array.isArray(c.tiers) && c.tiers.length === 0, JSON.stringify(c.tiers));
  }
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
