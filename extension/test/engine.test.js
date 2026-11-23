/**
 * Engine tests. Verifies the operator engine, not the selectors-versus-live-site —
 * nothing here can tell you whether `ytd-comments` is still what YouTube calls it.
 *
 * Run: node test/engine.test.js
 */
const fs = require("fs");
const path = require("path");

require("../src/shared/engine.js");
const E = globalThis.UTAEngine;

const ROOT = path.join(__dirname, "..");
const packs = ["youtube", "reddit", "linkedin", "instagram"].map((app) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, "rules", `${app}.json`), "utf8"))
);
const byApp = Object.fromEntries(packs.map((p) => [p.app, p]));

const TIER_NAMES = ["light", "standard", "strict"];
let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) {
    pass++;
  } else {
    failures.push(detail ? `${name} — ${detail}` : name);
  }
}

/* ---------- rule pack integrity ---------- */

const VALID_OPS = new Set(E.ALL_OPS);
/* The six are the six. An additive control dressed as a HIDE would be a lie in
 * the one place a reader looks to find out what a control does, and the only
 * thing stopping that is this separation holding. */
check("the six operators are exactly the six", E.OPS.length === 6 && !E.OPS.includes("ADD"),
  E.OPS.join(","));
check("ADD is declared as not one of the six", E.ADDITIVE_OPS.includes("ADD"));
check("every operator is either one of the six or additive",
  E.ALL_OPS.length === E.OPS.length + E.ADDITIVE_OPS.length);

for (const pack of packs) {
  check(`${pack.app}: has controls`, Array.isArray(pack.controls) && pack.controls.length > 0);
  const ids = new Set();
  for (const c of pack.controls) {
    check(`${pack.app}/${c.id}: unique id`, !ids.has(c.id));
    ids.add(c.id);
    check(`${pack.app}/${c.id}: known operator`, VALID_OPS.has(c.op), `got ${c.op}`);
    check(`${pack.app}/${c.id}: has a label`, typeof c.label === "string" && c.label.length > 0);
    check(`${pack.app}/${c.id}: declares sourced`, typeof c.sourced === "boolean");
    check(`${pack.app}/${c.id}: tiers is an array`, Array.isArray(c.tiers));
    const actionable = c.selectors?.length || c.nth || c.redirect || c.hostRedirect ||
      c.blockScroll || c.stopAutoplay || c.stopAutoplayNext || c.textHide ||
      c.pagination || c.ancestorHide || c.labelCut || c.storiesRow || c.seenWrite;
    check(`${pack.app}/${c.id}: does something`, !!actionable);
    for (const p of c.paths || []) {
      let ok = true;
      try { new RegExp(p); } catch { ok = false; }
      check(`${pack.app}/${c.id}: path regex compiles`, ok, p);
    }
  }
}

/* ---------- no refusal controls, per the product line ---------- */

const banned = /\b(block|blocked|lockout|cooldown|session cap|time limit)\b/i;
for (const pack of packs) {
  for (const c of pack.controls) {
    const text = `${c.id} ${c.label}`;
    // "blockScroll" is a swipe guard, not a refusal; exclude the id form deliberately.
    const suspicious = banned.test(text) && !/swipe|scroll/i.test(text);
    check(`${pack.app}/${c.id}: not a refusal control`, !suspicious, text);
  }
}

/* ---------- compileCss ---------- */

const yt = byApp.youtube;

check("disabled controls emit nothing", E.compileCss(yt, {}, "/", {}) === "");

const hidden = E.compileCss(yt, { hide_comments: true }, "/watch", {});
check("HIDE emits display:none", /ytd-comments/.test(hidden) && /display:none !important/.test(hidden));

const offPath = E.compileCss(yt, { hide_related: true }, "/", {});
check("path scoping excludes other screens", offPath === "", `got: ${offPath}`);
const onPath = E.compileCss(yt, { hide_related: true }, "/watch", {});
check("path scoping includes the right screen", /watch-next-secondary/.test(onPath));

// The row cap is gone: ytd-rich-grid-row no longer exists on YouTube, so it could
// never match, and the paginator's page size already limits what is shown.
// Probes may still ask whether it exists; no control may depend on it.
check("no control still targets the removed grid row",
  !yt.controls.some((c) => JSON.stringify({ s: c.selectors, n: c.nth, p: c.pagination })
    .includes("ytd-rich-grid-row")));
// Stopping the fetch is now a paginator, not a stylesheet: the loader has to be
// re-enabled briefly for the Load more button to fetch one batch.
check("stopping the fetch emits no CSS, it is behavioural",
  E.compileCss(yt, { no_infinite_home: true }, "/", {}) === "");
const pag = E.behavioursFor(yt, { no_infinite_home: true }, "/");
check("pagination is collected", pag.paginations.length === 1, JSON.stringify(pag.paginations));
check("pagination names a loader to hide",
  pag.paginations[0].loader.length > 0 &&
  pag.paginations[0].loader.every((l) => /continuation-item-renderer/.test(l)));
// Every entry must be scoped to a container. A bare continuation selector
// matched the comments one too, and sealing it stopped comments loading.
check("no loader entry is a bare continuation selector",
  pag.paginations[0].loader.every((l) => /\s/.test(l.trim())),
  JSON.stringify(pag.paginations[0].loader));
check("pagination names the item it counts", !!pag.paginations[0].item);
const igPag = E.behavioursFor(byApp.instagram, { no_infinite_feed: true }, "/");
check("pagination declares a page size", igPag.paginations[0].pageSize >= 5,
  String(igPag.paginations[0].pageSize));
check("pagination declares a per-visit ceiling", igPag.paginations[0].maxPages >= 1,
  String(igPag.paginations[0].maxPages));

/* Explore has no pagination control. Measured 2026-11-12: its grid grew by 18
 * tiles *while* all three declared loaders were hidden, so sealing cannot gate
 * it — the spinner is a symptom of loading, not its trigger — and none of four
 * tagged tiles survived a scroll, so capping by index would misbehave there as
 * it did on the feed. A control that cannot do what its label says was removed
 * rather than left to look enabled. */
check("Explore declares no pagination",
  E.behavioursFor(byApp.instagram, { no_infinite_explore: true }, "/explore/")
    .paginations.length === 0);
check("hiding the Explore grid is still offered",
  byApp.instagram.controls.some((c) => c.id === "hide_explore_grid"));
const childCap = E.compileCss(
  { app: "t", controls: [{ id: "c", op: "LIMIT", label: "l", sourced: true, tiers: [], nth: { selector: ".x", after: 1, type: "child" } }] },
  { c: true }, "/", {});
check("LIMIT cap honours an explicit child type", /\.x:nth-child\(n\+2\)/.test(childCap), childCap);

const blurOnly = E.compileCss(yt, { blur_media: true }, "/watch", { blurPx: 9, degradeOpacity: 0.3 });
check("blur alone blurs", /blur\(9px\)/.test(blurOnly), blurOnly);
check("blur alone does not desaturate", !/grayscale/.test(blurOnly), blurOnly);
check("blur carries opacity", /opacity:0\.3/.test(blurOnly));

const greyOnly = E.compileCss(yt, { grey_media: true }, "/watch", {});
check("grey alone desaturates", /grayscale\(1\)/.test(greyOnly), greyOnly);
check("grey alone does not blur", !/blur\(/.test(greyOnly), greyOnly);
check("grey alone leaves opacity untouched", !/opacity/.test(greyOnly), greyOnly);

const both = E.compileCss(yt, { blur_media: true, grey_media: true }, "/watch", { blurPx: 4 });
check("both merge into one filter", (both.match(/filter:/g) || []).length === 1, both);
check("merged filter has grey and blur", /grayscale\(1\) blur\(4px\)/.test(both), both);
check("DEGRADE has a default blur", /blur\(6px\)/.test(E.compileCss(yt, { blur_media: true }, "/watch", {})));

check(
  "non-CSS operators are not compiled",
  E.compileCss(yt, { redirect_shorts: true, no_shorts_swipe: true }, "/shorts/abc12", {}) === ""
);

/* ---------- behaviours ---------- */

const b = E.behavioursFor(yt, { redirect_shorts: true, no_shorts_swipe: true, no_autoplay: true }, "/shorts/abc12");
check("REDIRECT collected", b.redirects.length === 1);
/* The swipe guard carries its own scope, because the listener it installs
 * swallows keys — the space bar among them — and outlives the navigation away
 * from the player it was wired for. */
check("blockScroll collected as a scope", Array.isArray(b.blockScroll) && b.blockScroll.length === 1,
  JSON.stringify(b.blockScroll));
check("the swipe scope names its control", b.blockScroll[0]?.id === "no_shorts_swipe");
check("the swipe scope carries the control's own paths",
  JSON.stringify(b.blockScroll[0]?.paths) ===
    JSON.stringify(yt.controls.find((c) => c.id === "no_shorts_swipe").paths),
  JSON.stringify(b.blockScroll[0]?.paths));
check("the scope can re-answer which screen the reader is on",
  E.controlApplies(b.blockScroll[0], "/shorts/abc12") && !E.controlApplies(b.blockScroll[0], "/watch"));
check("blockScroll collects nothing off-path",
  E.behavioursFor(yt, { no_shorts_swipe: true }, "/watch").blockScroll.length === 0);
check("autoplay not collected off-path", b.stopAutoplayNext === false, "no_autoplay is /watch only");

const bw = E.behavioursFor(yt, { no_autoplay: true }, "/watch");
check("autoplay collected on /watch", bw.stopAutoplayNext === true);

/* ---------- text matching ----------
 * For surfaces whose only marker is their wording. The head-slice limit is the
 * point: a post that merely mentions the phrase in its caption must survive.
 */

check("text match finds a label", E.matchesText("Suggested for you · someone", ["suggested for you"]));
check("text match is case-insensitive", E.matchesText("SUGGESTED FOR YOU", ["suggested for you"]));
check("text match ignores a late mention",
  !E.matchesText("x".repeat(400) + "suggested for you", ["suggested for you"]));
check("text match honours a custom head length",
  E.matchesText("x".repeat(300) + "suggested for you", ["suggested for you"], 400));
check("text match rejects a non-match", !E.matchesText("an ordinary post", ["suggested for you"]));
/* Instagram's suggested posts carry no label any more: the only marker left is
 * the Follow button, present exactly when the reader does not follow the
 * account. Matched on a node whose whole text is "Follow", because a phrase
 * match would take a post whose caption says "follow me". */
{
  const node = (text) => ({ textContent: text, querySelectorAll: () => [] });
  const post = (leaves) => ({
    textContent: leaves.join(" "),
    querySelectorAll: () => leaves.map(node),
    contains: () => false,
  });
  // Two scopes now: the article rule, and the heading above the run.
  const igControl = byApp.instagram.controls.find((c) => c.id === "remove_suggested_posts");
  const igRules = E.textHideRules(igControl);
  const igRule = igRules[0];
  const igHeading = igRules[1];
  check("the control declares an article scope and a heading scope",
    igRules.length === 2 && igRule.within === "main article" &&
    /span/.test(igHeading.within), JSON.stringify(igRules.map((r) => r.within)));
  // The heading is matched by its wording and carries no Follow pattern, or it
  // would hide the button's own label span instead of the post.
  check("the heading scope has no follow pattern", !igHeading.pattern);
  const heading = { textContent: "Suggested Posts", querySelectorAll: () => [], contains: () => false };
  check("the run's heading is matched", E.textHideTargets([heading], igHeading).length === 1);
  const followLabel = { textContent: "Follow", querySelectorAll: () => [], contains: () => false };
  check("a Follow label span is not matched by the heading scope",
    E.textHideTargets([followLabel], igHeading).length === 0);

  const suggested = post(["hocerat", "Verified", "Follow", "More options", "Like"]);
  const followed = post(["artemer", "Verified", "More options", "Like", "Save"]);
  const captionFollow = post(["afriend", "Verified", "follow me for more", "Like"]);
  const stillLabelled = post(["someone", "Suggested for you", "Follow me later"]);

  check("a post offering Follow is matched",
    E.textHideTargets([suggested], igRule).length === 1);
  check("a followed post is left alone",
    E.textHideTargets([followed], igRule).length === 0);
  // The negative control: without an anchored pattern this one would be hidden.
  check("a caption saying 'follow me' does not match",
    E.textHideTargets([captionFollow], igRule).length === 0,
    JSON.stringify(igRule));
  check("the old label still matches if it returns",
    E.textHideTargets([stillLabelled], igRule).length === 1);
  check("the rule is anchored, not a bare phrase", igRule.pattern === "^follow$");
}

/* A short label very often lives in a button: Instagram's Follow, LinkedIn's
 * "… more". The query omitted `button`, so those matches worked only because
 * the label happened to be wrapped in a span — a synthetic post with a bare
 * <button>Follow</button> was not matched at all. */
{
  const el = (tag, text) => ({ tagName: tag, textContent: text, querySelectorAll: () => [] });
  const withBareButton = {
    textContent: "someone Follow body",
    querySelectorAll: (sel) => (/button/.test(sel) ? [el("BUTTON", "Follow")] : []),
    contains: () => false,
  };
  check("a label in a bare button is found",
    E.hasPatternElement(withBareButton, "^follow$"));
  check("a phrase in a bare button is found",
    E.hasLabelElement(
      { textContent: "x", querySelectorAll: (sel) => (/button/.test(sel) ? [el("BUTTON", "… more")] : []) },
      ["… more"]
    ));
  // Negative control: the query must still reject a non-match in a button.
  check("a button that does not carry the label is not a match",
    !E.hasPatternElement(
      { textContent: "Following", querySelectorAll: (sel) => (/button/.test(sel) ? [el("BUTTON", "Following")] : []), contains: () => false },
      "^follow$"
    ));
}

/* The feed cap has to cover the feed pages, not just home and search. The
 * subscriptions feed was left uncapped by a paths list of ['^/$', '^/results']
 * and loaded 504 items after four scrolls to the bottom. */
{
  const ytFeeds = byApp.youtube;
  const applies = (path) =>
    E.behavioursFor(ytFeeds, { no_infinite_home: true }, path).paginations.length;
  check("the cap applies on the home feed", applies("/") === 1);
  check("the cap applies on subscriptions", applies("/feed/subscriptions") === 1);
  check("the cap applies on search", applies("/results") === 1);
  // Negative control: it must stay off a watch page, whose own surfaces have
  // their own controls — and whose comment continuation this rule must not touch.
  check("the cap stays off a watch page", applies("/watch") === 0);
  check("the cap stays off a channel page", applies("/@someone") === 0);
}

/* Autoplay scopes. YouTube's hover preview must be stopped without pausing the
 * player the reader opened on purpose, so the control carries a scope and the
 * other three apps carry none. */
{
  const node = (matchesSel) => ({
    closest: (sel) => (sel === matchesSel ? {} : null),
  });
  const docWide = [{ id: "a", within: null }];
  const scoped = [{ id: "b", within: "ytd-video-preview, #mouseover-overlay" }];

  check("an unscoped entry pauses anything",
    E.mediaInScope(node("whatever"), docWide));
  check("a scoped entry pauses media inside its scope",
    E.mediaInScope(node("ytd-video-preview, #mouseover-overlay"), scoped));
  // The negative control: the main player must survive a scoped entry, or the
  // control would pause the video the reader chose to watch.
  check("a scoped entry leaves media outside its scope alone",
    !E.mediaInScope(node("#movie_player"), scoped));
  check("no scopes pauses nothing", !E.mediaInScope(node("x"), []));
  check("a malformed scope does not throw",
    E.mediaInScope({ closest: () => { throw new Error("bad selector"); } }, scoped) === false);
  check("rubbish input is refused", !E.mediaInScope(null, docWide));

  // And the packs: three document-wide, YouTube scoped to its preview.
  const scopesFor = (app, id, path) =>
    E.behavioursFor(byApp[app], { [id]: true }, path).stopAutoplay;
  const ytHover = scopesFor("youtube", "no_hover_preview", "/watch");
  check("youtube's hover control is scoped",
    ytHover.length === 1 && /ytd-video-preview/.test(ytHover[0].within),
    JSON.stringify(ytHover));
  check("youtube's hover scope covers the preview player's own id",
    /#inline-preview-player/.test(ytHover[0].within), JSON.stringify(ytHover));
  for (const app of ["instagram", "linkedin", "reddit"]) {
    const sc = scopesFor(app, "no_autoplay", "/");
    check(`${app} pauses media document-wide`,
      sc.length === 1 && sc[0].within === null, JSON.stringify(sc));
  }

  /* The coercion direction that matters. `within || null` read all four of
   * these as "the whole document", and a document-wide YouTube scope pauses the
   * video the reader opened — measured: a hard load of /watch logs no
   * pointerdown, keydown or touchstart at all and the opened player fires
   * `play` at 1125ms, so the gesture test cannot save it. Dropping an unusable
   * scope only leaves the bug. */
  const scopesOf = (stopAutoplay) =>
    E.behavioursFor(
      { app: "t", label: "t", matches: ["t"], controls: [{ id: "c", op: "HIDE", stopAutoplay }] },
      { c: true }, "/"
    ).stopAutoplay;
  for (const [label, sa] of [
    ["an empty object", {}],
    ["an empty within", { within: "" }],
    ["a whitespace within", { within: "   " }],
    ["a misspelled key", { scope: "#x" }],
    ["a non-string within", { within: ["#x"] }],
  ]) {
    const out = scopesOf(sa);
    check(`${label} yields no scope, not the whole document`,
      out.length === 0, JSON.stringify(out));
  }
  check("a literal true still means the whole document",
    scopesOf(true).length === 1 && scopesOf(true)[0].within === null);
  check("a usable within is carried through",
    scopesOf({ within: "ytd-video-preview" })[0].within === "ytd-video-preview");

  /* Every YouTube control on at once. `mediaInScope` unions its entries with
   * `.some()`, and one document-wide entry makes every scoped entry moot — so a
   * future YouTube control written as `"stopAutoplay": true` would pause the
   * opened player on every watch page, with the hover control's own scope never
   * consulted. This is the check that notices.
   *
   * It notices only that. `node()` stubs closest() by whole-string equality, so
   * it cannot see a scope list that has grown a `#movie_player` token — that
   * one is caught in test/dom.test.html, which has a real closest(). */
  const everyYt = {};
  for (const c of byApp.youtube.controls) everyYt[c.id] = true;
  const ytAll = E.behavioursFor(byApp.youtube, everyYt, "/watch").stopAutoplay;
  check("no youtube scope claims the player the reader opened",
    !E.mediaInScope(node("#movie_player"), ytAll), JSON.stringify(ytAll));
}

/* usesFeedSetting sits on the control, not inside `pagination`, and the
 * paginator reads it off the rule it is handed — so it was always undefined and
 * the Feed length and Feed pages settings did nothing at all. */
{
  const yt2 = byApp.youtube;
  const pag = E.behavioursFor(yt2, { no_infinite_home: true }, "/").paginations[0];
  check("the rule carries usesFeedSetting across", pag.usesFeedSetting === true,
    JSON.stringify(Object.keys(pag)));
  const off = E.behavioursFor(yt2, { no_infinite_comments: true }, "/watch").paginations[0];
  check("a rule that does not opt in carries false", off.usesFeedSetting === false);
  // Negative control: the flag is not simply present on every object.
  check("the flag reflects the control, not a constant",
    pag.usesFeedSetting !== off.usesFeedSetting);
}

/* shouldSealLoader. Sealing the loader is how auto-loading is stopped, but on
 * YouTube's comments that same loader fetches the first batch: sealing at page
 * load produced 0 comment threads where the same video showed 20 with the
 * control off. */
check("a loader is sealed once a page's worth exists",
  E.shouldSealLoader(10, 10) && E.shouldSealLoader(21, 10));
// The negative control: below a page, sealing must wait, or nothing loads.
check("a loader is not sealed before a page's worth exists",
  !E.shouldSealLoader(0, 10) && !E.shouldSealLoader(9, 10));
// An empty surface must never be sealed, whatever the limit says: the first
// batch comes through the loader, so this is the difference between "stop
// loading more" and "stay blank for ever".
check("an empty surface is never sealed, even with an unusable limit",
  !E.shouldSealLoader(0, 0) && !E.shouldSealLoader(0, NaN) &&
  !E.shouldSealLoader(0, undefined) && !E.shouldSealLoader(0, -5));
check("an unusable limit seals once there is something to cap",
  E.shouldSealLoader(1, 0) && E.shouldSealLoader(5, NaN) && E.shouldSealLoader(3, -5));
check("an already-full surface seals at the first page",
  E.shouldSealLoader(20, 10));

/* textHideTargets across repeated scans. The runtime re-scans on every
 * mutation, so a selection that is not stable across passes is a live hazard:
 * an earlier version filtered hidden elements out before choosing, which left
 * the outer section as the only match on scan 2 and hid the whole page. */
{
  // Stub tree: outer wraps module (which carries the label) and other.
  const mk = (name, text, kids = []) => ({
    name,
    textContent: text,
    _kids: kids,
    querySelectorAll: () => kids,
    contains(o) { return kids.includes(o); },
  });
  const label = { textContent: "Alex's connections you may know", querySelectorAll: () => [] };
  const build = () => {
    const module = mk("module", "Alex's connections you may know Jakob", [label]);
    const other = mk("other", "Catch up", []);
    const outer = mk("outer", "Grow Catch up Alex's connections you may know Jakob",
                     [label, module, other]);
    return { outer, module, other, all: [outer, module, other] };
  };
  const rule = { contains: ["you may know"] };

  const t = build();
  const hidden = new Set();
  const scan = () => {
    const picked = E.textHideTargets(t.all, rule, (el) => hidden.has(el));
    picked.forEach((el) => hidden.add(el));
    return picked.map((el) => el.name);
  };

  const first = scan();
  check("scan 1 hides the module, not the wrapper",
    first.length === 1 && first[0] === "module", JSON.stringify(first));
  // The negative control: the wrapper must never be chosen, on any later pass.
  const second = scan();
  check("scan 2 hides nothing", second.length === 0, JSON.stringify(second));
  const third = scan();
  check("scan 3 hides nothing", third.length === 0, JSON.stringify(third));
  check("the wrapper was never hidden", !hidden.has(t.outer));
  check("the unrelated section was never hidden", !hidden.has(t.other));
  // And the wrapper really is a candidate that carries the label, so the test
  // is exercising the filter rather than a tree that could not fail.
  check("the wrapper does carry the label",
    E.hasLabelElement(t.outer, ["you may know"]));
}

/* hasLabelElement must inspect the container itself. LinkedIn's collapse_posts
 * matches `main button` whose own text is the label, so a descendant-only
 * search reports the control dead the moment that text is not wrapped. */
{
  const bare = {
    textContent: "… more",
    querySelectorAll: () => [],
  };
  const wrapped = {
    textContent: "… more",
    querySelectorAll: () => [{ textContent: "… more" }],
  };
  check("label found on the container itself",
    E.hasLabelElement(bare, ["… more"]));
  check("label still found on a child",
    E.hasLabelElement(wrapped, ["… more"]));
  // Negative control: the container's own text is checked against the ceiling
  // like any other, so a long body is not mistaken for a label.
  check("the container's own long text is not a label",
    !E.hasLabelElement({ textContent: "x".repeat(60) + " … more",
                         querySelectorAll: () => [] }, ["… more"]));
  check("a non-match on the container is still a non-match",
    !E.hasLabelElement(bare, ["see fewer"]));
}

/* innermost: a container matched by its own text is matched at every level
 * above it. On LinkedIn's /mynetwork/ the outermost `main section` carrying
 * "you may know" wraps the entire page, so hiding every match takes the page. */
{
  // Only `contains` is used, so a stub is enough and needs no DOM.
  const node = (name, holds = []) => ({
    name,
    contains(other) { return holds.includes(other.name); },
  });
  const mod = node("mod");
  const other = node("other");
  const wrap = node("wrap", ["mod", "other"]);
  check("innermost drops a container wrapping another match",
    E.innermost([wrap, mod]).length === 1 && E.innermost([wrap, mod])[0] === mod);
  check("innermost keeps siblings", E.innermost([other, mod]).length === 2);
  check("innermost keeps a lone match", E.innermost([wrap]).length === 1);
  check("innermost tolerates an empty list", E.innermost([]).length === 0);
  // Negative control: the wrapper is in the input, so the filter is doing the
  // work rather than the input happening to be clean.
  check("the wrapper is present before filtering", [wrap, mod].includes(wrap));
}

/* hasPatternElement: a count must be told apart from the word it shares.
 * The Instagram profile header holds "686M followers" beside a Follow button
 * reading "Following", and a phrase match takes both. */
const patt = "^[\\d,.]+\\s*[KMB]?\\s+(followers|following)$";
const stub = (text) => ({
  textContent: text,
  querySelectorAll: () => [],
});
check("pattern match finds a count", E.hasPatternElement(stub("686M followers"), patt));
check("pattern match finds a plain count", E.hasPatternElement(stub("166 following"), patt));
check("pattern match finds a comma-grouped count",
  E.hasPatternElement(stub("1,234 followers"), patt));
check("pattern match rejects the button label",
  !E.hasPatternElement(stub("Following"), patt));
check("pattern match rejects a bare word", !E.hasPatternElement(stub("followers"), patt));
check("pattern match respects the length ceiling",
  !E.hasPatternElement(stub("x".repeat(60) + " 5 followers"), patt));
check("pattern match tolerates a malformed pattern",
  !E.hasPatternElement(stub("5 followers"), "([unclosed"));
check("pattern match tolerates rubbish input",
  !E.hasPatternElement(null, patt) && !E.hasPatternElement(stub("x"), null));

check("text match tolerates rubbish input", !E.matchesText(null, null) && !E.matchesText("a", undefined));

/* Instagram labels each suggested post in its own header, beside the author
 * and a Follow button — there is no standalone divider. A divider cut both
 * missed the post carrying the label (elementsFromLabel excludes any item
 * containing it) and hid everything below it, followed posts included. */
const igPack = byApp.instagram;
const igBeh = E.behavioursFor(igPack, { remove_suggested_posts: true }, "/");
check("suggested posts are matched per post, not cut at a divider",
  igBeh.textHides.length === 2 && igBeh.labelCuts.length === 0,
  JSON.stringify({ textHides: igBeh.textHides.length, labelCuts: igBeh.labelCuts.length }));
check("the per-post rule scopes to an article", igBeh.textHides[0].within === "main article");
check("both scopes carry the control id",
  igBeh.textHides.every((r) => r.id === "remove_suggested_posts"));
check("the per-post rule carries the label wording",
  igBeh.textHides[0].contains.some((p) => p.includes("suggested")));
check("neither scope is collected off-path",
  E.behavioursFor(igPack, { remove_suggested_posts: true }, "/explore/").textHides.length === 0);
check("a text-matched control emits no CSS",
  E.compileCss(igPack, { remove_suggested_posts: true }, "/", {}) === "");
// The label must be found on a post header, and not on a caption that merely
// says the words — that is what keeps a followed post out of the match.
{
  // The measured node: author, timestamp and the label, 40 chars, with the
  // phrase at the end. "Follow" sits in a sibling, not in this node.
  const header = { textContent: "augustlosangeles•15hSuggested for you",
                   querySelectorAll: () => [] };
  const post = { textContent: "augustlosangeles•15h Suggested for you Follow More options",
                 querySelectorAll: () => [header], contains: () => false };
  const caption = { textContent: "x".repeat(200) + " suggested for you",
                    querySelectorAll: () => [], contains: () => false };
  const rule = igBeh.textHides[0];
  check("a labelled post is matched",
    E.textHideTargets([post], rule).length === 1);
  check("a post whose caption only mentions the words is not matched",
    E.textHideTargets([caption], rule).length === 0);
}

// LinkedIn still labels each post, so the text matcher stays exercised there.
const liBeh = E.behavioursFor(byApp.linkedin, { hide_suggested: true }, "/feed/");
check("textHide is still collected where a per-post label exists", liBeh.textHides.length === 1);
check("textHide carries its scope", !!liBeh.textHides[0].within);

/* every paginated control must declare both knobs, or the ceiling silently
   becomes infinite and the feed never ends */
for (const pack of packs) {
  for (const c of pack.controls) {
    if (!c.pagination) continue;
    check(`${pack.app}/${c.id}: declares a page size`, Number.isFinite(c.pagination.pageSize),
      String(c.pagination.pageSize));
    check(`${pack.app}/${c.id}: declares a page ceiling`, Number.isFinite(c.pagination.maxPages),
      String(c.pagination.maxPages));
    check(`${pack.app}/${c.id}: ceiling is a real limit`, c.pagination.maxPages > 0);
  }
}

/* exactly one paginator per app follows the shared Feed length setting; the rest
   keep their own page size, or a number tuned for one surface silently caps
   another — a value of 1 for Instagram posts emptied YouTube's related column */
for (const pack of packs) {
  const paginated = pack.controls.filter((c) => c.pagination);
  const following = paginated.filter((c) => c.usesFeedSetting);
  check(`${pack.app}: at most one paginator follows the Feed length setting`,
    following.length <= 1, following.map((c) => c.id).join(", "));
  for (const c of paginated) {
    check(`${pack.app}/${c.id}: declares usesFeedSetting`,
      typeof c.usesFeedSetting === "boolean");
    if (!c.usesFeedSetting) {
      check(`${pack.app}/${c.id}: carries its own page size`, Number.isFinite(c.pagination.pageSize));
    }
  }
}

/* no preset may enable a control and the thing that makes it pointless — a
   preset that both hides a surface and paginates it is a contradiction, and it
   reads to the user as the extension having broken the page */
for (const pack of packs) {
  const byId = Object.fromEntries(pack.controls.map((c) => [c.id, c]));
  for (const [, tier] of TIER_NAMES.map((t) => [t, t])) {
    const on = E.presetState(pack, tier);
    for (const c of pack.controls) {
      if (!on[c.id]) continue;
      for (const other of c.conflictsWith || []) {
        check(`${pack.app}/${tier}: ${c.id} and ${other} are not both on`,
          !on[other], "one makes the other pointless");
      }
      for (const other of c.conflictsWith || []) {
        check(`${pack.app}/${c.id}: ${other} exists`, !!byId[other], "declared conflict is not a real control");
      }
    }
  }
}

/* ---------- structural region finding ---------- */

/* No shipped pack declares a climb any more: Instagram's tray carries its own
 * pagelet name, and the climb's anchor branch had nothing to climb from —
 * a[href^='/stories/'] matched 0 on both feeds, because the avatars are buttons
 * opening a modal. The collection is exercised against a pack built here so the
 * mechanism stays covered while the shipped rule says what it measured. */
const ancPack = {
  app: "t",
  controls: [{
    id: "tray", op: "HIDE", label: "l", sourced: false, tiers: [], paths: ["^/$"],
    ancestorHide: {
      anchor: "a[href^='/stories/']", stopIfContains: "article", maxDepth: 8, root: "main",
      region: { before: "article", contains: "img, canvas", minCount: 3 },
    },
  }],
};
const igAnc = E.behavioursFor(ancPack, { tray: true }, "/");
check("ancestorHide is collected", igAnc.ancestorHides.length === 1, JSON.stringify(igAnc.ancestorHides));
check("ancestorHide names its anchor", igAnc.ancestorHides[0].anchor.includes("/stories/"));
check("ancestorHide names what stops the climb", igAnc.ancestorHides[0].stopIfContains === "article");
check("a structural control emits no CSS",
  E.compileCss(ancPack, { tray: true }, "/", {}) === "");

const igTray = byApp.instagram.controls.find((c) => c.id === "hide_stories_tray");
check("the tray control declares no climb", !igTray.ancestorHide, JSON.stringify(igTray.ancestorHide));
check("the tray is named by its pagelet",
  (igTray.selectors || []).join("|") === "div[data-pagelet='story_tray']",
  JSON.stringify(igTray.selectors));
check("hiding the tray reaches the stylesheet",
  /story_tray/.test(E.compileCss(byApp.instagram, { hide_stories_tray: true }, "/", {})));
check("hiding the tray stays off Explore",
  E.compileCss(byApp.instagram, { hide_stories_tray: true }, "/explore/", {}) === "");

/* ---------- a preset must not remove a utility ----------
 * The measured defect: Instagram's Explore entry carries the magnifier and is
 * the site's only search route, and it sat in the mildest preset — so Light
 * deleted search everywhere. Light now quiets the Explore grid instead, which
 * is the capture surface and no part of the route to it. */
const igLight = E.presetState(byApp.instagram, "light");
const igStandard = E.presetState(byApp.instagram, "standard");
check("Light leaves Instagram's search entry standing", igLight.hide_explore === false);
check("Light still quiets the Explore grid", igLight.hide_explore_grid === true);
check("the search entry is a Standard trade", igStandard.hide_explore === true);
// Negative control: presetState does report membership, so the two above are the
// tiers talking and not an empty object.
check("the Light preset is not simply empty", igLight.no_autoplay === true);

/* The grid rule must not cover the results a search asked for, which is the
 * only thing Explore is useful for. The path gate is the whole guard. */
const igGrid = byApp.instagram.controls.find((c) => c.id === "hide_explore_grid");
check("the grid rule fires on the Explore landing page", E.controlApplies(igGrid, "/explore/"));
check("the grid rule stands down on a keyword search",
  !E.controlApplies(igGrid, "/explore/search/keyword/"));
check("the grid rule stands down on a location page",
  !E.controlApplies(igGrid, "/explore/locations/123/"));

/* Instagram's class names are generated per build — `x1i10hfl`, `_aagv` — so a
 * selector naming one matches until the next deploy and then silently matches
 * nothing at all. */
const GENERATED_CLASS = /\.(?:x[\da-z]{6,}|_a[\da-z]{3,})\b/;
check("the generated-class detector fires on a real one",
  GENERATED_CLASS.test("main ._aagv img") && GENERATED_CLASS.test("div.x1i10hfl article"));
check("the detector does not fire on a shipped-looking selector",
  !GENERATED_CLASS.test("main article:has(a[href*='enable_persistent_cta=true'])"));
for (const c of byApp.instagram.controls) {
  const text = JSON.stringify({
    s: c.selectors, t: c.textHide, p: c.pagination, a: c.ancestorHide, l: c.labelCut,
  });
  check(`instagram/${c.id}: names no generated class`, !GENERATED_CLASS.test(text), text);
}

/* A virtualised feed's item selector is a sliding window: counting live matches,
 * ten is never reached, the loader is never sealed, and the Load more button
 * never replaces anything. */
const igFeedPag = E.behavioursFor(byApp.instagram, { no_infinite_feed: true }, "/").paginations[0];
check("the Instagram feed counts cumulatively", igFeedPag.cumulative === true);
check("cumulative counting stays opt-in",
  packs.flatMap((p) => p.controls).filter((c) => c.pagination && c.pagination.cumulative)
    .map((c) => c.id).join() === "no_infinite_feed");

/* The cap on that feed hides posts, and may only do so because it can name
 * them: measured 2026-11-20, the index cap at the shipped page size of 10
 * capped nothing at all across three reps, and the nodes it would have ranked
 * are destroyed and recreated as the reader scrolls. */
check("the Instagram feed caps its items", igFeedPag.capItems === true);
check("the Instagram feed names its posts",
  !!igFeedPag.key && [].concat(igFeedPag.key.from).length > 0, JSON.stringify(igFeedPag.key));
/* `itemKey` looks the name up INSIDE one item, so an arm naming the feed or the
 * item itself can never match: the cap would silently rank nothing and the feed
 * would scroll for ever with every control reading as on. */
check("every key arm is looked up inside a post",
  !!igFeedPag.key &&
    [].concat(igFeedPag.key.from).every((s) => !/^\s*(?:main|article|body|html)\b/.test(s)),
  JSON.stringify(igFeedPag.key && igFeedPag.key.from));
/* The key must come out of the markup that was measured, not out of the whole
 * href: `/p/<code>/?img_index=2` and `/p/<code>/` are one post. */
check("the key is the post's own id, not the href",
  !!igFeedPag.key && E.itemKey({
    matches: () => false,
    querySelector: (sel) => (sel.includes("time[datetime]")
      ? { getAttribute: () => "/p/Df-9q2xF9P-/?img_index=2" } : null),
  }, igFeedPag.key) === "Df-9q2xF9P-");
check("a keyed cap stays opt-in",
  packs.flatMap((p) => p.controls).filter((c) => c.pagination && c.pagination.key)
    .map((c) => c.id).join() === "no_infinite_feed");
/* A page size no feed can reach is a control that does nothing. The mounted
 * window measured 6 to 12 articles and the distinct posts seen passed 25 in
 * eight scrolls, so the limit has to be reachable by scrolling rather than by
 * the window being full. */
check("the Instagram page size is reachable",
  igFeedPag.pageSize > 0 && igFeedPag.pageSize <= 25, String(igFeedPag.pageSize));

/* The post-divider run carries no per-post label, so it is cut at the divider.
 * The cap on the label's length is what stops a caption ending in the phrase
 * from moving the boundary down the feed. */
const igCut = E.behavioursFor(byApp.instagram, { limit_post_divider: true }, "/");
check("the divider cut is collected", igCut.labelCuts.length === 1, JSON.stringify(igCut.labelCuts));
check("the divider cut carries its control id", igCut.labelCuts[0].id === "limit_post_divider");
check("the divider cut names the item it classifies", igCut.labelCuts[0].item === "article");
check("the divider cut scopes itself", igCut.labelCuts[0].scope === "main");
check("the divider label is length-capped", igCut.labelCuts[0].maxLabelChars <= 24,
  String(igCut.labelCuts[0].maxLabelChars));
check("the divider cut is not collected off the feed",
  E.behavioursFor(byApp.instagram, { limit_post_divider: true }, "/explore/").labelCuts.length === 0);
check("a divider cut emits no CSS, it is behavioural",
  E.compileCss(byApp.instagram, { limit_post_divider: true }, "/", {}) === "");

/* DEGRADE reached the reader's own correspondence: bare `main img` matched 41
 * elements and blurred the DM inbox and the profile grid with the feed. */
for (const id of ["blur_media", "grey_media"]) {
  const c = byApp.instagram.controls.find((x) => x.id === id);
  check(`instagram/${id}: no bare media selector`,
    c.selectors.every((s) => s !== "main img" && s !== "video"), JSON.stringify(c.selectors));
  check(`instagram/${id}: every arm is scoped to a post`,
    c.selectors.every((s) => /article|a\[href\^='\/p\/'\]/.test(s)), JSON.stringify(c.selectors));
}

/* ---------- redirects ---------- */

check(
  "Shorts redirect substitutes the id",
  E.resolveRedirect([{ from: "^/shorts/([A-Za-z0-9_-]{5,})", to: "/watch?v=$1" }], "/shorts/dQw4w9WgXcQ") ===
    "/watch?v=dQw4w9WgXcQ"
);
check(
  "Shorts redirect ignores other paths",
  E.resolveRedirect([{ from: "^/shorts/([A-Za-z0-9_-]{5,})", to: "/watch?v=$1" }], "/watch?v=x") === null
);
check(
  "LinkedIn feed redirect fires on the bare root",
  E.resolveRedirect(byApp.linkedin.controls.find((c) => c.id === "land_on_messaging").redirect
    ? [byApp.linkedin.controls.find((c) => c.id === "land_on_messaging").redirect] : [], "/feed/foryou/") === "/messaging/"
);
check("a malformed redirect regex is skipped, not thrown", E.resolveRedirect([{ from: "[", to: "/x" }], "/") === null);

/* A destination can be a query: Instagram's chronological feed is
 * `/?variant=following`, which a pathname-only rewrite cannot express. */
const following = [{ from: "^/$", to: "/?variant=following" }];
check("a redirect can rewrite the query",
  E.resolveRedirect(following, "/") === "/?variant=following");
/* And the loop guard. The redirect goes through location.replace, and
 * Instagram's own navigation home drops the parameter, so this re-fires on
 * every in-app return: a target equal to the current url has to be no
 * redirect at all, or each arrival reloads. */
check("a redirect whose target is already the url is a no-op",
  E.resolveRedirect(following, "/?variant=following") === null);
check("a loose source matching its own destination is a no-op",
  E.resolveRedirect([{ from: "^/", to: "/?variant=following" }], "/?variant=following") === null,
  "this is the infinite reload");
/* A rule anchored at the end of a path must not fall silent the moment the
 * site hangs a parameter off it: Instagram's home feed is `^/$` and arrives as
 * `/?hl=en` often enough. */
const toInbox = [byApp.instagram.controls.find((c) => c.id === "land_on_dms").redirect];
check("a path-anchored redirect still fires with a query present",
  E.resolveRedirect(toInbox, "/?hl=en") === "/direct/inbox/");
check("a path-anchored redirect still fires on the bare path",
  E.resolveRedirect(toInbox, "/") === "/direct/inbox/");
check("a path-anchored redirect leaves other paths alone",
  E.resolveRedirect(toInbox, "/direct/inbox/") === null);
check("a redirect can match on the query",
  E.resolveRedirect([{ from: "variant=explore", to: "/?variant=following" }], "/?variant=explore") ===
    "/?variant=following");
check("a path redirect still fires when a query rides along",
  E.resolveRedirect([{ from: "^/shorts/([A-Za-z0-9_-]{5,})", to: "/watch?v=$1" }],
    "/shorts/dQw4w9WgXcQ?feature=share") === "/watch?v=dQw4w9WgXcQ");

/* ---------- did the reader ask for THIS media? ----------
 * The chains are the ones measured on a watch page (see the mediaInScope block
 * in test/dom.test.html). The delay is YouTube's own: the captured watch page
 * carries `kevlar_lockup_hover_delay":32`, so a preview starts well inside any
 * gesture window wide enough to tolerate a slow machine. The timestamp alone
 * therefore cannot tell a deliberate play from a chip press. */
{
  const el = (name, children = []) => {
    const node = {
      name,
      children,
      parentElement: null,
      contains(other) {
        return other === node || children.some((c) => c.contains(other));
      },
    };
    for (const c of children) c.parentElement = node;
    return node;
  };

  const openedVideo = el("video#opened");
  const playButton = el("button.ytp-large-play-button");
  /* The player's own nesting, as the captured watch page has it:
   * #player-api inside #player-wrap inside #player. The depth matters — it is
   * what keeps a bounded climb from the video short of the page. */
  let player = el("#movie_player", [el(".html5-video-container", [openedVideo]), playButton]);
  for (const name of ["#player-api", "#player-wrap", "#player"]) {
    player = el(name, [player]);
  }

  const previewVideo = el("video#preview");
  let chain = el(".html5-video-container", [previewVideo]);
  const levels = {};
  for (const name of [
    "#inline-preview-player",
    "#container",
    "ytd-player",
    ".ytdVideoPreviewPlayerContainer",
    ".ytdVideoPreviewPlayerContainerWrapper",
    ".ytdVideoPreviewMediaContainerLink",
    "ytd-video-preview",
  ]) {
    chain = el(name, [chain]);
    levels[name] = chain;
  }
  const chip = el("yt-chip-cloud-chip-renderer");
  const related = el("#related", [chip, chain]);
  const body = el("body", [el("#watch7-content", [player, related])]);

  const T = 1000;
  check("a press on the player's own chrome claims the media inside it",
    E.gestureClaims(openedVideo, { at: T, target: playButton }, T + 100) === true);
  check("a press on the media itself claims it",
    E.gestureClaims(openedVideo, { at: T, target: openedVideo }, T + 10) === true);
  /* The reader's bug: a chip press, then a preview 32ms into the next hover. */
  check("a chip press does not claim a preview that starts 32ms later",
    E.gestureClaims(previewVideo, { at: T, target: chip }, T + 32) === false);
  check("a chip press does not claim the player either",
    E.gestureClaims(openedVideo, { at: T, target: chip }, T + 32) === false);
  check("a press on the preview's own player claims the preview",
    E.gestureClaims(previewVideo, { at: T, target: levels["#inline-preview-player"] }, T + 10) === true);
  /* Where the bound falls. The card wrapping the player is seven levels above
   * the media and the chip's nearest shared ancestor is nine, so a bound that
   * reached the card would be two levels from claiming a chip press. A press on
   * the card is a navigation away from the page, so the cost of the bound is a
   * preview paused for the moment before it goes. */
  check("a press on the card around the player does not claim it",
    E.gestureClaims(previewVideo, { at: T, target: levels[".ytdVideoPreviewMediaContainerLink"] },
      T + 10) === false);
  /* Unbounded, the climb reaches an element containing the whole page and the
   * leak is back. */
  check("a press on the body claims nothing",
    E.gestureClaims(openedVideo, { at: T, target: body }, T + 10) === false);
  check("the window still expires",
    E.gestureClaims(openedVideo, { at: T, target: playButton }, T + 600) === false);
  check("an explicit window is honoured",
    E.gestureClaims(openedVideo, { at: T, target: playButton }, T + 600, 900) === true);
  check("no gesture recorded, no claim",
    E.gestureClaims(openedVideo, { at: 0, target: null }, T) === false);
  check("a gesture with no target claims nothing",
    E.gestureClaims(openedVideo, { at: T, target: null }, T + 10) === false);
  check("rubbish input claims nothing",
    E.gestureClaims(null, { at: T, target: playButton }, T + 10) === false &&
      E.gestureClaims(openedVideo, null, T) === false);

  /* A press inside a player that keeps its markup in a shadow root is
   * retargeted to the host, which is not in the media's parentElement chain. */
  const inShadow = el("video#shadowed");
  const host = el("shreddit-player");
  inShadow.parentElement = null;
  inShadow.parentNode = { host };
  check("a press retargeted to a shadow host claims the media inside it",
    E.gestureClaims(inShadow, { at: T, target: host }, T + 10) === true);

  /* ---------- which question the scope asks ----------
   * The strictness belongs to the scope. Measured in
   * test/captures/ig-reels.html: a reel's div[role="button"][aria-label="Press
   * to play"] and its own <video> share an ancestor 8 levels above the video,
   * with the press 6 levels below that ancestor. The climb is bounded at 5, so
   * the target-bound question could never claim that press — the extension
   * paused the reel again on every press and it could not be played at all, on
   * the light preset. That is a refusal, which this product does not do.
   *
   * A document-wide scope holds every media element, so there is no
   * preview-versus-player distinction for the target to draw there; only a
   * scoped control has one, and only it asks the strict question. */
  const reelVideo = el("video#reel");
  let branch = reelVideo;
  for (let i = 0; i < 8; i++) branch = el(`div.reel-${i}`, [branch]);
  const pressToPlay = el("div[role=button][aria-label='Press to play']");
  let overlay = pressToPlay;
  for (let i = 0; i < 6; i++) overlay = el(`div.overlay-${i}`, [overlay]);
  // The shared ancestor, 8 above the video — three levels past the bound.
  el("div.reel-root", [branch, overlay]);

  const docWide = [{ id: "no_autoplay", within: null }];
  const previewScope = [{ id: "no_hover_preview", within: "#inline-preview-player" }];

  check("the press overlay is out of reach of the target-bound question",
    E.gestureClaims(reelVideo, { at: T, target: pressToPlay }, T + 10) === false);
  check("a press on the site's own play overlay plays the reel",
    E.playRequested(reelVideo, { at: T, target: pressToPlay }, T + 10, docWide) === true);
  check("a press anywhere does not survive the window document-wide",
    E.playRequested(reelVideo, { at: T, target: pressToPlay }, T + 600, docWide) === false);
  // The control still works: media that starts with no press behind it is not
  // claimed, document-wide scope or not.
  check("no press, no claim document-wide",
    E.playRequested(reelVideo, { at: 0, target: null }, T, docWide) === false);
  check("a gesture with no target still claims document-wide",
    E.playRequested(reelVideo, { at: T, target: null }, T + 10, docWide) === true,
    "a press whose target the page swallowed is still the reader pressing");

  /* The other direction, and the leak this bound exists to close: a scoped
   * control must still refuse a chip press 32ms before a preview starts. */
  check("a scoped control still refuses a chip press 32ms before a preview",
    E.playRequested(previewVideo, { at: T, target: chip }, T + 32, previewScope) === false);
  check("a scoped control still claims a press on the preview's own player",
    E.playRequested(previewVideo, { at: T, target: levels["#inline-preview-player"] },
      T + 10, previewScope) === true);
  check("with no scope in force the strict question is the one asked",
    E.playRequested(reelVideo, { at: T, target: pressToPlay }, T + 10, []) === false);
  /* A union goes the fail-open way: a document-wide entry is the reader asking
   * for every media element, and the worst a permissive claim leaves is a
   * moment of unwanted playback, where the strict one leaves media that cannot
   * be played. YouTube ships no document-wide entry — the check below is what
   * keeps it that way — so the leak cannot be reopened by a union today. */
  check("a document-wide entry in a union asks the permissive question",
    E.playRequested(previewVideo, { at: T, target: chip }, T + 32,
      [...previewScope, ...docWide]) === true);

  const everyYtControl = {};
  for (const c of byApp.youtube.controls) everyYtControl[c.id] = true;
  for (const path of ["/", "/watch", "/results"]) {
    const ytScopes = E.behavioursFor(byApp.youtube, everyYtControl, path).stopAutoplay;
    /* The length first. `[].every()` is true, so the claim below passed on any
     * path where YouTube happens to have no autoplay scope in force at all —
     * including one where the control had stopped applying — and asserted
     * nothing about what it says it asserts. */
    check(`youtube has an autoplay scope in force on ${path}`,
      ytScopes.length > 0, JSON.stringify(ytScopes));
    check(`youtube ships no document-wide autoplay scope on ${path}`,
      ytScopes.every((s) => !!s.within), JSON.stringify(ytScopes));
  }

  /* And the three document-wide packs, through their own shipped scopes: the
   * reader's press on the site's own overlay has to reach playback on each. */
  for (const [app, path] of [["instagram", "/reels/"], ["linkedin", "/feed/"], ["reddit", "/"]]) {
    const scopes = E.behavioursFor(byApp[app], { no_autoplay: true }, path).stopAutoplay;
    check(`${app} has a scope in force on ${path}`, scopes.length === 1, JSON.stringify(scopes));
    check(`${app}: a press on the site's own play button plays the media`,
      E.playRequested(reelVideo, { at: T, target: pressToPlay }, T + 10, scopes) === true);
    check(`${app}: media that starts with no press is still unclaimed`,
      E.playRequested(reelVideo, { at: 0, target: null }, T, scopes) === false);
  }

  /* ---------- whose press is it ----------
   * The gesture mark stamped every pointerdown, trusted or not. A page
   * dispatches pointer events of its own, and the three packs above scope
   * no_autoplay document-wide, where the question is only "was there a recent
   * gesture" — so one synthetic pointerdown from the site claimed every play
   * for the next 500ms and no_autoplay did nothing at all. Both directions
   * matter: an untrusted event must never stamp, and a trusted one must. */
  check("a trusted event is the reader's gesture",
    E.isReaderGesture({ isTrusted: true }) === true);
  check("an event the page dispatched is not a gesture",
    E.isReaderGesture({ isTrusted: false }) === false,
    "one synthetic pointerdown would claim every play on a document-wide scope");
  check("an event with no trust flag at all is not a gesture",
    E.isReaderGesture({}) === false && E.isReaderGesture(null) === false &&
      E.isReaderGesture(undefined) === false);
  check("a truthy non-boolean does not pass for trust",
    E.isReaderGesture({ isTrusted: 1 }) === false &&
      E.isReaderGesture({ isTrusted: "true" }) === false);

  /* ---------- did the press land on the media ----------
   * What the repair rests on: a press on a feed's like button is not a press on
   * the video beside it, and only geometry can tell them apart, because the
   * site's own play overlay is not in the media's ancestor chain. */
  const rect = (left, top, width, height) =>
    ({ getBoundingClientRect: () => ({ left, top, width, height,
                                       right: left + width, bottom: top + height }) });
  const box = rect(100, 200, 300, 150);
  check("a press in the middle of the media lands on it",
    E.pointInMedia(box, 250, 275) === true);
  check("a press on the media's own edge lands on it",
    E.pointInMedia(box, 100, 200) === true && E.pointInMedia(box, 400, 350) === true);
  check("a press a pixel outside does not",
    E.pointInMedia(box, 99, 275) === false && E.pointInMedia(box, 250, 351) === false);
  check("a press beside the media does not land on it",
    E.pointInMedia(box, 600, 275) === false && E.pointInMedia(box, 250, 20) === false);
  /* Instagram's "Press to play" overlay measures 0x0 until the reader has
   * pressed once (tools/uat/scratch_press.py), and a <video> the site has not
   * laid out is under nobody's finger. */
  check("a media element with no box claims no press",
    E.pointInMedia(rect(0, 0, 0, 0), 0, 0) === false);
  check("rubbish input claims no press",
    E.pointInMedia(null, 1, 1) === false && E.pointInMedia(box, undefined, 1) === false &&
      E.pointInMedia({}, 1, 1) === false);
  check("a rect that throws claims no press",
    E.pointInMedia({ getBoundingClientRect: () => { throw new Error("detached"); } },
      1, 1) === false);

  /* The repair's own play event is a play like any other: past the gesture
   * window nothing vouches for it and the handler would pause what the reader
   * had just asked for. */
  check("the repair waits less than the gesture window",
    E.PLAY_REPAIR_MS < E.GESTURE_WINDOW_MS,
    `repair ${E.PLAY_REPAIR_MS}ms against a window of ${E.GESTURE_WINDOW_MS}ms`);
  check("the repair window is a real, short delay",
    E.PLAY_REPAIR_MS > 0 && E.PLAY_REPAIR_MS <= 200,
    `${E.PLAY_REPAIR_MS}ms is long enough for the reader to feel`);
}

/* ---------- counting a sliding window ----------
 * Instagram's `main article` fell from 13 matches to 9 as posts above the
 * viewport unmounted while the feed went on growing, so live matches never
 * reach a page size and the surface never reads as full. */
{
  const [a, b2, c2] = [{}, {}, {}];
  const memory = {};
  check("a fresh tally is the number of items", E.countSeen([a, b2], memory) === 2);
  check("the same items are not counted twice", E.countSeen([a, b2], memory) === 2);
  check("an item that unmounted still counts", E.countSeen([b2, c2], memory) === 3,
    `got ${memory.count} from a window of 2`);
  check("the tally outgrows the live window", memory.count > [b2, c2].length);
  check("rubbish input counts nothing",
    E.countSeen(null, memory) === 3 && E.countSeen([null], memory) === 3);
  check("a second surface counts separately", E.countSeen([a, b2], {}) === 2);
}

/* ---------- naming a post the site will rebuild ----------
 * Measured on the signed-in home feed 2026-11-20 by
 * tools/uat/scratch_ig_key.py: of six articles tagged at the top, two were
 * still the same nodes twelve articles later, while the same five permalinks
 * came back when the reader scrolled up. The permalink names the post; the
 * node names nothing that lasts. */
{
  /** The parts of an element itemKey touches, with no browser. */
  const post = (links) => ({
    links,
    matches: () => false,
    querySelector(sel) {
      const want = (l) =>
        (sel.includes("time[datetime]") && l.time) ||
        (sel.includes("'/p/'") && l.href.includes("/p/")) ||
        (sel.includes("'/reel/'") && l.href.includes("/reel/"));
      const found = links.find(want);
      return found ? { getAttribute: (a) => (a === "href" ? found.href : null) } : null;
    },
  });
  const spec = {
    from: ["a[href]:has(time[datetime])", "a[href*='/p/']", "a[href*='/reel/']"],
    attr: "href",
    match: "/(?:p|reel|tv)/([^/?#]+)",
  };

  check("a post is named by its permalink",
    E.itemKey(post([{ href: "/p/Df-9q2xF9P-/", time: true }]), spec) === "Df-9q2xF9P-");
  /* Two sightings of one post must agree, and Instagram hangs `?img_index=` off
   * the carousel's own link — the whole href differs between them. */
  check("a query string does not make a second post",
    E.itemKey(post([{ href: "/p/Df-9q2xF9P-/?img_index=2", time: true }]), spec) ===
      E.itemKey(post([{ href: "/p/Df-9q2xF9P-/", time: true }]), spec));
  check("a reel in the feed is named too",
    E.itemKey(post([{ href: "/reel/Df-abc123/", time: true }]), spec) === "Df-abc123");
  /* The ad measured at every third or fourth article: no permalink and no
   * timestamp. Naming it is not possible, so the cap must leave it alone. */
  check("an ad carries no name",
    E.itemKey(post([{ href: "/americanexpress/" }]), spec) === null);
  check("a link that is not a post is not a name",
    E.itemKey(post([{ href: "/explore/tags/x/", time: true }]), spec) === null);
  /* The timestamp link is tried first, so a post linking to ANOTHER post in its
   * caption is still named after itself — without the preference the key would
   * be whichever link the markup happened to put first. */
  check("the timestamp link wins over any other post link",
    E.itemKey(post([{ href: "/p/OTHER/" }, { href: "/p/MINE/", time: true }]), spec) === "MINE");
  check("a post with no timestamp yet falls back to its permalink",
    E.itemKey(post([{ href: "/p/MINE/" }]), spec) === "MINE");
  check("a selector that throws names nothing",
    E.itemKey({ querySelector: () => { throw new Error("bad selector"); } }, spec) === null);
  check("a malformed match names nothing",
    E.itemKey(post([{ href: "/p/x/", time: true }]), { from: ["a"], match: "([" }) === null);
  check("rubbish input names nothing",
    E.itemKey(null, spec) === null && E.itemKey(post([]), null) === null);
}

/* ---------- a cap on posts, not on mounted nodes ----------
 * At the shipped page size of 10 the index cap never fired: `main article` is a
 * sliding window of about nine, so three reps measured 6, 9 and 9 visible with
 * 0 capped while the feed grew past 38,000px. Ranking the POST and remembering
 * the rank is what makes the limit reachable, and what keeps a post the reader
 * scrolls back to from being hidden under a fresh rank. */
{
  const item = (key) => ({ key });
  const byKey = (el) => el.key;
  const window3 = (...keys) => keys.map(item); // new nodes, every time
  const memory = {};

  const first = E.capSeenTargets(window3("p1", "p2", "p3"), 2, memory, { keyOf: byKey });
  check("a keyed cap shows the first page and hides the rest",
    first.show.length === 2 && first.hide.length === 1 && first.hide[0].key === "p3",
    JSON.stringify({ show: first.show.map((x) => x.key), hide: first.hide.map((x) => x.key) }));
  check("the cap reports how many posts it has ranked", first.ranked === 3);

  // The window slides down: the posts above have unmounted, and p4 arrives.
  const slid = E.capSeenTargets(window3("p2", "p3", "p4"), 2, memory, { keyOf: byKey });
  check("a post already past the limit stays past it",
    slid.hide.map((x) => x.key).join() === "p3,p4", JSON.stringify(slid.hide.map((x) => x.key)));
  check("a post under the limit is still shown mid-window",
    slid.show.map((x) => x.key).join() === "p2");

  /* THE SCROLL-UP CASE. The reader goes back to the top and Instagram rebuilds
   * the posts they have already read as new elements. Those posts must come
   * back, not be hidden under ranks earned by the feed below them. */
  const backUp = E.capSeenTargets(window3("p1", "p2", "p3", "p4"), 2, memory, { keyOf: byKey });
  check("the posts the reader already read come back",
    backUp.show.map((x) => x.key).join() === "p1,p2",
    JSON.stringify(backUp.show.map((x) => x.key)));
  check("the feed below the cap is still capped after scrolling up",
    backUp.hide.map((x) => x.key).join() === "p3,p4");
  check("nothing new was ranked by scrolling back up", memory.rank.size === 4);

  /* The negative control, and the trap this is built to avoid: the same
   * function with NODE identity as the key. Measured on Instagram, the nodes do
   * not survive a scroll, so every post the reader scrolls back to is a new
   * element, earns a rank below the feed it has already read, and is hidden. */
  const nodeMemory = {};
  const ids = new Map();
  const byNode = (el) => {
    if (!ids.has(el)) ids.set(el, "n" + ids.size);
    return ids.get(el);
  };
  const started = window3("p1", "p2", "p3");
  E.capSeenTargets(started, 2, nodeMemory, { keyOf: byNode });
  /* One node survived the scroll and two came back as new elements, which is
   * what was measured: two tagged survivors among twelve articles. */
  const remounted = [started[0], item("p2"), item("p3")];
  const nodeBackUp = E.capSeenTargets(remounted, 2, nodeMemory, { keyOf: byNode });
  check("node identity would hide the post the reader had read",
    nodeBackUp.hide.length === 2 && nodeBackUp.hide[0] === remounted[1],
    `a key per node ranks every remount afresh: hide=${nodeBackUp.hide.length}`);
  check("the permalink keeps that same post", (() => {
    const keyMemory = {};
    E.capSeenTargets(started, 2, keyMemory, { keyOf: byKey });
    const back = E.capSeenTargets(remounted, 2, keyMemory, { keyOf: byKey });
    return back.show.length === 2 && back.hide.length === 1 && back.hide[0].key === "p3";
  })());

  /* THE NO-KEY CASE. An ad has no permalink, and a post that has not rendered
   * its link yet has none either. Hiding what cannot be identified is a post
   * vanishing as it arrives, so an unnamed item is shown and takes no rank. */
  const mixed = {};
  const withAd = [item("p1"), { key: null }, item("p2"), { key: null }, item("p3")];
  const adRun = E.capSeenTargets(withAd, 2, mixed, { keyOf: byKey });
  check("an item with no key is never hidden",
    adRun.hide.map((x) => x.key).join() === "p3" && adRun.unkeyed === 2,
    JSON.stringify({ hide: adRun.hide.map((x) => x.key), unkeyed: adRun.unkeyed }));
  check("an unnamed item consumes no part of the page", mixed.rank.size === 3);
  check("a key function that throws hides nothing",
    E.capSeenTargets(window3("p1", "p2", "p3"), 1, {},
      { keyOf: () => { throw new Error("detached"); } }).hide.length === 0);

  /* Load more raises the limit, and what it reveals is the posts ranked next —
   * the reader is never refused the feed below the cap. */
  const revealed = E.capSeenTargets(window3("p1", "p2", "p3", "p4"), 4, memory, { keyOf: byKey });
  check("raising the limit reveals the posts below it",
    revealed.hide.length === 0 && revealed.show.length === 4);
  check("a limit beyond the set hides nothing",
    E.capSeenTargets(window3("p1", "p2"), 99, {}, { keyOf: byKey }).hide.length === 0);
  check("an empty surface asks for nothing",
    E.capSeenTargets([], 2, {}, { keyOf: byKey }).hide.length === 0);
  check("an unusable limit caps nothing",
    E.capSeenTargets(window3("p1", "p2", "p3"), 0, {}, { keyOf: byKey }).hide.length === 0);

  /* Standing down rather than blanking the surface, the invariant capTargets
   * holds for the same reason: a single-page navigation caps a set the site is
   * still swapping. */
  const hiddenPage = E.capSeenTargets(window3("p1", "p2", "p3"), 2, {},
    { keyOf: byKey, laidOut: () => false });
  check("a keyed cap stands down rather than blanking the feed",
    hiddenPage.stoodDown && hiddenPage.hide.length === 0 && hiddenPage.show.length === 3);
  const onePainted = window3("p1", "p2", "p3");
  const partial = E.capSeenTargets(onePainted, 2, {},
    { keyOf: byKey, laidOut: (el) => el.key === "p1" });
  check("one painted post is enough to cap normally",
    !partial.stoodDown && partial.hide.length === 1);
}

/* ---------- host matching ---------- */

check("matches www host", E.appForHost(packs, "www.youtube.com")?.app === "youtube");
check("matches mobile host", E.appForHost(packs, "m.youtube.com")?.app === "youtube");
check("matches old.reddit", E.appForHost(packs, "old.reddit.com")?.app === "reddit");
check("ignores unrelated hosts", E.appForHost(packs, "example.com") === null);

/* ---------- presets ---------- */

for (const pack of packs) {
  const light = E.presetState(pack, "light");
  const expected = pack.controls.filter((c) => c.tiers.includes("light")).map((c) => c.id).sort();
  const got = Object.keys(light).filter((k) => light[k]).sort();
  check(`${pack.app}: light preset matches its tier`, JSON.stringify(got) === JSON.stringify(expected));

  const cleared = E.presetState(pack, "none");
  check(`${pack.app}: clear turns everything off`, Object.values(cleared).every((v) => v === false));

  // Strict is not a superset of light: where light paginates a surface, strict
  // hides it outright. A control light enables and strict drops MUST be dropped
  // because strict turns on something it conflicts with.
  const strict = E.presetState(pack, "strict");
  const byId = Object.fromEntries(pack.controls.map((c) => [c.id, c]));
  for (const id of expected) {
    if (strict[id]) continue;
    const supersededBy = (byId[id].conflictsWith || []).filter((other) => strict[other]);
    check(`${pack.app}: light-only ${id} is superseded in strict`, supersededBy.length > 0,
      "dropped from strict with nothing replacing it");
  }
}

/* ---------- the additive row: the one control that makes a request ----------
 *
 * Three things have to hold and none of them is a selector: the payload is
 * parsed the way it was measured, a muted account never reaches the row, and
 * every failure path produces no row rather than a partial one. The fixture
 * below is the shape measured on the live endpoint 2026-11-22
 * (tools/uat/scratch_ig_tray_fetch.py): 20 entries, five unseen, one muted.
 */

//: (username, unseen, muted) in the array order the endpoint returned.
const TRAY_MEASURED = [
  ["gelae_belae", true, false], ["wwake", true, false], ["nycjewelryweek", true, false],
  ["anderson.hsiao28", true, false], ["celinachea_l", true, false],
  ["coo_kats90", false, false], ["alloeslu", false, false], ["camerag47", false, false],
  ["youzhibi", false, false], ["mosogains", false, false], ["zhipeng_wang_", false, false],
  ["sycamore_jewelry", false, false], ["cathyischang", false, false],
  ["n_and_a_ny", false, false], ["the_ouze", false, false], ["lilfantome", false, false],
  ["softnoise_studio", false, false], ["artemer", false, false],
  ["amber_pollack", false, false], ["92ndstreety", false, true],
];

const trayEntry = (username, unseen, muted, extra = {}) => ({
  muted,
  // Two unix-second stamps, which is the only form the seen state comes in.
  seen: unseen ? 1795320594 : 1795400000,
  latest_reel_media: unseen ? 1795364736 : 1795300000,
  ranked_position: 1,
  reel_type: "user_reel",
  user: {
    pk: "1",
    username,
    full_name: username.toUpperCase(),
    profile_pic_url: "https://scontent-lga3-1.cdninstagram.com/v/t51.x/" + username + ".jpg",
    friendship_status: { is_muting_reel: muted, muting: false, following: true },
    ...(extra.user || {}),
  },
  ...extra.entry,
});

const measuredPayload = () => ({
  status: "ok",
  broadcasts: [],
  refresh_window_ms: 5000,
  lookahead_count_tray: 25,
  tray: TRAY_MEASURED.map(([u, unseen, muted]) => trayEntry(u, unseen, muted)),
});

{
  const got = E.storiesFromTray(measuredPayload());
  check("tray: the measured payload parses", Array.isArray(got), String(got));
  check("tray: one muted account is dropped and the other 19 are kept",
    got.length === 19, `got ${got.length}`);
  check("tray: the muted account is not in the row",
    !got.some((s) => s.username === "92ndstreety"),
    "the reader asked for muted accounts excluded, and this is the one that was muted");
  check("tray: the array order is kept",
    got.map((s) => s.username).join(",") ===
      TRAY_MEASURED.filter(([, , m]) => !m).map(([u]) => u).join(","),
    got.map((s) => s.username).join(","));
  check("tray: the five unseen accounts are the five measured unseen",
    got.filter((s) => s.unseen).map((s) => s.username).join(",") ===
      "gelae_belae,wwake,nycjewelryweek,anderson.hsiao28,celinachea_l",
    got.filter((s) => s.unseen).map((s) => s.username).join(","));
  check("tray: every story links to the viewer route that was measured to work",
    got.every((s) => s.href === `/stories/${s.username}/`));

  /* Both sides of the threshold, because equality is the common case and not an
   * edge: Instagram sets `seen` to exactly `latest_reel_media` when the reader
   * finishes a story. Read as unseen, every story the reader has already
   * watched comes back marked new, and the row is a permanent five-alarm. */
  const edge = E.storiesFromTray({
    status: "ok",
    tray: [
      trayEntry("watched_to_the_end", false, false,
        { entry: { seen: 1795364736, latest_reel_media: 1795364736 } }),
      trayEntry("one_second_newer", false, false,
        { entry: { seen: 1795364736, latest_reel_media: 1795364737 } }),
      trayEntry("never_opened", false, false,
        { entry: { seen: 0, latest_reel_media: 1795364736 } }),
    ],
  });
  check("tray: seen exactly equal to the latest story reads as seen",
    edge[0] && edge[0].unseen === false,
    "a story watched to the end has seen == latest_reel_media");
  check("tray: one second newer than seen reads as unseen",
    edge[1] && edge[1].unseen === true);
  check("tray: seen 0 means never opened, which is unseen",
    edge[2] && edge[2].unseen === true);
  /* The set the native tray rendered on the same load. The API never missed an
   * account Instagram showed, and the row shows them in the same order. */
  const native = ["gelae_belae", "wwake", "anderson.hsiao28", "celinachea_l",
    "nycjewelryweek", "coo_kats90", "alloeslu", "camerag47", "youzhibi", "mosogains",
    "zhipeng_wang_", "sycamore_jewelry"];
  check("tray: the first twelve are the twelve the native tray rendered",
    JSON.stringify(got.slice(0, 12).map((s) => s.username).sort()) ===
      JSON.stringify([...native].sort()),
    got.slice(0, 12).map((s) => s.username).join(","));

  // The second field name, alone. Either flag on its own must exclude.
  const viaFriendship = E.storiesFromTray({
    status: "ok",
    tray: [
      trayEntry("keeper", false, false),
      { ...trayEntry("muted_elsewhere", false, false),
        muted: false,
        user: { ...trayEntry("muted_elsewhere", false, false).user,
          friendship_status: { is_muting_reel: true } } },
    ],
  });
  check("tray: is_muting_reel alone excludes an account",
    viaFriendship.length === 1 && viaFriendship[0].username === "keeper",
    viaFriendship.map((s) => s.username).join(","));

  // An entry carrying neither flag is not provably unmuted.
  const noFlag = E.storiesFromTray({
    status: "ok",
    tray: [
      trayEntry("keeper", false, false),
      { seen: 0, latest_reel_media: 2, user: { username: "unknown_mute_state" } },
    ],
  });
  check("tray: an entry with no muted flag is dropped, not assumed unmuted",
    noFlag.length === 1 && noFlag[0].username === "keeper",
    noFlag.map((s) => s.username).join(","));

  // A payload that no longer says who is muted cannot be filtered at all.
  const trayNoMuteAnywhere = {
    status: "ok",
    tray: TRAY_MEASURED.map(([u, unseen]) => {
      const e = trayEntry(u, unseen, false);
      delete e.muted;
      delete e.user.friendship_status;
      return e;
    }),
  };
  check("tray: a payload carrying no muted field anywhere yields no row",
    E.storiesFromTray(trayNoMuteAnywhere) === null,
    "showing everyone is the one outcome the reader ruled out");

  /* A PARTIAL loss of the flag is the likely shape change, and it used to
   * truncate rather than suppress: the payload was accepted if ANY ONE entry
   * still carried a flag, and the per-entry test then dropped all the others,
   * leaving a row of one name that reads as "almost nobody has a story".
   * Measured, every entry carries it — 20 of 20 on six calls, 22 of 22 live —
   * so a gap is the shape moving. */
  const trayOneFlagLeft = {
    status: "ok",
    tray: TRAY_MEASURED.map(([u, unseen], i) => {
      const e = trayEntry(u, unseen, false);
      if (i > 0) {
        delete e.muted;
        delete e.user.friendship_status;
      }
      return e;
    }),
  };
  check("tray: one entry still carrying the flag does not vouch for the rest",
    E.storiesFromTray(trayOneFlagLeft) === null,
    `got ${JSON.stringify(E.storiesFromTray(trayOneFlagLeft))} — a truncated row reads as "nobody has a story"`);

  const trayOneFlagMissing = {
    status: "ok",
    tray: TRAY_MEASURED.map(([u, unseen], i) => {
      const e = trayEntry(u, unseen, false);
      if (i === 3) {
        delete e.muted;
        delete e.user.friendship_status;
      }
      return e;
    }),
  };
  const oneMissing = E.storiesFromTray(trayOneFlagMissing);
  check("tray: one odd entry is dropped and the readable rest are kept",
    Array.isArray(oneMissing) && oneMissing.length === TRAY_MEASURED.length - 1,
    `got ${Array.isArray(oneMissing) ? oneMissing.length : oneMissing} of ` +
    `${TRAY_MEASURED.length - 1} — one unanswerable entry costs one name, not the row`);

  /* Shape changes, each of which must be null rather than [] — the caller
   * draws nothing for both, but only null is a reason to say so in the console. */
  check("tray: a missing tray array is a changed shape",
    E.storiesFromTray({ status: "ok" }) === null);
  check("tray: a tray that is not an array is a changed shape",
    E.storiesFromTray({ tray: { 0: "x" } }) === null);
  check("tray: a non-ok status is a changed shape",
    E.storiesFromTray({ status: "fail", tray: [trayEntry("a", false, false)] }) === null);
  check("tray: an html error body is a changed shape",
    E.storiesFromTray("<!doctype html>") === null);
  check("tray: null is a changed shape", E.storiesFromTray(null) === null);
  check("tray: an empty tray is empty, not a changed shape",
    Array.isArray(E.storiesFromTray({ status: "ok", tray: [] })) &&
      E.storiesFromTray({ status: "ok", tray: [] }).length === 0,
    "an empty tray means nobody has a story, which is a row of nothing and not a failure");

  // Absent and hostile fields, per entry.
  const ragged = E.storiesFromTray({
    status: "ok",
    tray: [
      trayEntry("good_one", true, false),
      { muted: false, user: { username: "" } },
      { muted: false, user: null },
      { muted: false },
      null,
      { muted: false, user: { username: "../../evil" } },
      { muted: false, user: { username: "a b" } },
      trayEntry("good_two", false, false),
    ],
  });
  check("tray: an entry with no usable username is dropped",
    ragged.map((s) => s.username).join(",") === "good_one,good_two",
    ragged.map((s) => s.username).join(","));
  check("tray: a username that would escape the stories path is dropped",
    !ragged.some((s) => s.href.includes("..")),
    "the username becomes a path segment");
}

/* The request's destination is decided from the rule file, so the rule file is
 * where "instagram.com only" has to be enforced. */
check("endpoint: the measured path is accepted",
  E.sameOriginPath("/api/v1/feed/reels_tray/") === "/api/v1/feed/reels_tray/");
for (const bad of ["https://evil.example/x", "//evil.example/x", "http://instagram.com.evil/x",
  "api/v1/feed/reels_tray/", "/\\evil.example/x", "/api /x", "", null, undefined, 7]) {
  check(`endpoint: ${JSON.stringify(bad)} is refused`, E.sameOriginPath(bad) === null);
}

/* The two feeds share a pathname, so the query is the only thing that can tell
 * the feed with no tray from the feed that has Instagram's own. */
check("query gate: the Following feed matches",
  E.queryMatches("?variant=following", "variant=following"));
check("query gate: the Following feed matches among other parameters",
  E.queryMatches("?hl=en&variant=following", "variant=following"));
check("query gate: the default feed does not match",
  !E.queryMatches("", "variant=following"),
  "the default feed already has Instagram's own tray; a second row is clutter");
check("query gate: another variant does not match",
  !E.queryMatches("?variant=home", "variant=following"));
check("query gate: a rule with no query is unconstrained",
  E.queryMatches("", null) && E.queryMatches("?x=1", ""));

/* The pack's own promises about the networked control. */
{
  const networked = packs.flatMap((p) =>
    p.controls.filter((c) => c.storiesRow).map((c) => [p.app, c])
  );
  check("the networked control exists in exactly one pack", networked.length === 1,
    networked.map(([a, c]) => `${a}/${c.id}`).join(","));
  const [app, control] = networked[0] || ["", {}];
  check("it is Instagram's", app === "instagram");
  check("it is additive, not one of the six", control.op === "ADD", control.op);
  check("it is in no preset", Array.isArray(control.tiers) && control.tiers.length === 0,
    JSON.stringify(control.tiers));
  for (const tier of [...TIER_NAMES, "none"]) {
    const state = E.presetState(byApp.instagram, tier);
    check(`the ${tier} preset leaves the networked control off`, state[control.id] === false,
      "a preset must not switch on the only control that asks a site for anything");
  }
  /* The sentence both switch UIs render. It has to name the host it contacts:
   * a reader deciding whether to turn the extension's networked control on is
   * deciding who gets asked, and "makes a request" does not tell them that. */
  check("it says in the options page who it asks",
    typeof control.requests === "string" && /\bAsks\b/.test(control.requests) &&
      /instagram\.com/.test(control.requests),
    JSON.stringify(control.requests));
  check("its endpoint is same-origin",
    E.sameOriginPath(control.storiesRow.endpoint) === control.storiesRow.endpoint,
    String(control.storiesRow.endpoint));
  check("it is scoped to the feed with no tray of its own",
    control.storiesRow.query === "variant=following");
  check("it compiles to no CSS, because it hides nothing",
    E.compileCss(byApp.instagram, { [control.id]: true }, "/", {}) === "",
    "an additive control must not be able to remove anything");
  const b = E.behavioursFor(byApp.instagram, { [control.id]: true }, "/");
  check("it reaches the behaviour layer as a stories row", b.storiesRows.length === 1);
  check("the row carries the control's label for its accessible name",
    b.storiesRows[0].label === control.label);
  check("it is off the behaviour layer on any other path",
    E.behavioursFor(byApp.instagram, { [control.id]: true }, "/explore/").storiesRows.length === 0);

  /* Two controls touch a network now, and the pair is the whole surface
   * README.md accounts for: the row, which reads, and the write, which is the
   * only thing this extension has ever sent to a reader's account. A third
   * would have to come past this line. */
  const talkers = packs.flatMap((p) =>
    p.controls.filter((c) => c.requests || c.storiesRow || c.seenWrite).map((c) => `${p.app}/${c.id}`)
  );
  check("exactly two controls in the four packs touch a network",
    talkers.length === 2, talkers.join(","));
  check("and they are the row and the write, both Instagram's",
    talkers.join(",") === "instagram/stories_row_following,instagram/stories_seen_write",
    talkers.join(","));
  check("every control that touches a network says so where it is switched on",
    packs.every((p) =>
      p.controls.every(
        (c) => !(c.storiesRow || c.seenWrite) || (typeof c.requests === "string" && c.requests.trim())
      )
    ),
    "the options page and the popup both render this field and nothing else");
}

/* ---------- the write, which is the first one this extension makes ---------- */
{
  const pack = byApp.instagram;
  const row = pack.controls.find((c) => c.id === "stories_row_following");
  const write = pack.controls.find((c) => c.seenWrite);
  check("the write has a control of its own", !!write && write.id === "stories_seen_write",
    "a field inside storiesRow would be a switch the reader cannot reach, because " +
    "both switch UIs render one row per control");
  check("the write is in no preset",
    Array.isArray(write.tiers) && write.tiers.length === 0, JSON.stringify(write.tiers));
  for (const tier of [...TIER_NAMES, "none"]) {
    check(`the ${tier} preset leaves the write off`,
      E.presetState(pack, tier)[write.id] === false);
  }
  check("the write's label says what it does",
    /seen/i.test(write.label), write.label);
  check("the write's sentence says it writes to the reader's account",
    /\baccount\b/.test(write.requests) && /\bwrites\b/.test(write.requests),
    JSON.stringify(write.requests));

  /* Default off is the point. A row with the write switch off plays stories and
   * tells Instagram nothing; nothing but the reader's own switch turns it on. */
  const rowOnly = E.behavioursFor(pack, { [row.id]: true }, "/");
  check("the row alone carries no permission to write",
    rowOnly.storiesRows[0].seenWrite === false,
    JSON.stringify(rowOnly.storiesRows[0].seenWrite));
  const both = E.behavioursFor(pack, { [row.id]: true, [write.id]: true }, "/");
  check("the reader's own switch is what carries it",
    both.storiesRows[0].seenWrite === true);
  check("the write alone draws no row and so can write nothing",
    E.behavioursFor(pack, { [write.id]: true }, "/").storiesRows.length === 0,
    "with no row there is no viewer, and the write only fires inside one");
  check("the write is off the behaviour layer on any other path",
    E.behavioursFor(pack, { [row.id]: true, [write.id]: true }, "/explore/")
      .storiesRows.length === 0);

  /* The doc_ids, in the rule file. The reader has to be able to paste a new one
   * in without a code change, so what arrives is validated rather than
   * trusted. */
  const viewer = E.storiesViewer(row.storiesRow);
  check("the viewer config resolves from the rule file", !!viewer);
  check("the gallery doc_id is the measured one",
    viewer.galleryDocId === "39989351314045574",
    "39989351314045574 answers reel_ids_arr; 41115181571413845 answers it with " +
    "missing_required_variable_value");
  check("the seen doc_id is the one captured from the native viewer",
    viewer.seenDocId === "26234228992942885");
  check("the required relay variable travels with the doc_id",
    viewer.providerVar ===
      "__relay_internal__pv__PolarisCommunityNoteStoriesLabelEnabledrelayprovider",
    "without it the server returns a reel whose items array is empty");
  check("the graphql path is same-origin",
    viewer.graphql === "/api/graphql");
  check("neither doc_id is written into the code",
    !fs.readFileSync(path.join(ROOT, "src/content/apply.js"), "utf8")
      .includes("39989351314045574") &&
      !fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8")
        .includes("26234228992942885"),
    "they rotate; a doc_id in a source file is a code change the reader cannot make");
}

/* ---------- doc_id validation ---------- */
/* A doc_id is pasted in by hand, so surrounding whitespace and a trailing
 * newline are forgiven — and nothing else is. */
for (const good of ["39989351314045574", "26234228992942885", " 12345678 ",
  "39989351314045574\n", 39989351314045574]) {
  check(`doc_id: ${JSON.stringify(good)} is accepted`, E.docId(good) !== null);
}
/* Each of these turns the viewer off rather than being sent. A rule file is an
 * editable file, and a doc_id is pasted in by hand. */
for (const bad of ["", null, undefined, {}, [], "abc", "123", "3998935131404557x",
  "399893513140455740000000000000000", "39989351314045574 OR 1=1", "3998 9351314045574",
  "0x1234567890", "-39989351314045574", "399893513140455.74", true]) {
  check(`doc_id: ${JSON.stringify(bad)} is refused`, E.docId(bad) === null);
}
check("a non-digit gallery doc_id turns the viewer off, it does not get sent",
  E.storiesViewer({ viewer: { graphql: "/api/graphql", galleryDocId: "not-a-doc-id" } }) === null,
  "null here means the avatars stay plain links and the reader still reaches the story");
check("an off-origin graphql path turns the viewer off",
  E.storiesViewer({
    viewer: { graphql: "https://evil.example/graphql", galleryDocId: "39989351314045574" },
  }) === null);
check("a rotted SEEN doc_id costs the write, not the viewer",
  (() => {
    const cfg = E.storiesViewer({
      viewer: { graphql: "/api/graphql", galleryDocId: "39989351314045574", seenDocId: "nope" },
    });
    return cfg !== null && cfg.seenDocId === null;
  })(),
  "a viewer that cannot write is the lesser loss");
check("a rule with no viewer block runs no viewer",
  E.storiesViewer({ endpoint: "/api/v1/feed/reels_tray/" }) === null);

/* ---------- the row's avatars ----------
 *
 * The row drew names until this round, on the stated ground that
 * profile_pic_url is on a host that is not instagram.com. It draws faces now,
 * README.md says so, and these are the fields that carry them.
 */
{
  const got = E.storiesFromTray(measuredPayload());
  check("avatar: every entry carries the url the ring draws",
    got.every((s) => /^https:\/\/scontent-lga3-1\.cdninstagram\.com\//.test(s.avatar)),
    JSON.stringify(got[0]));
  check("avatar: every entry carries the reel id the viewer asks for",
    got.every((s) => s.pk === "1"), JSON.stringify(got[0]));

  /* A url from a JSON response is not a url this extension will put in a src.
   * An entry whose avatar is refused keeps its place in the row behind a
   * letter: the picture is not what the reader reads. */
  const hostile = E.storiesFromTray({
    status: "ok",
    tray: [
      trayEntry("off_cdn", false, false,
        { user: { profile_pic_url: "https://evil.example/a.jpg" } }),
      trayEntry("plain_http", false, false,
        { user: { profile_pic_url: "http://scontent.cdninstagram.com/a.jpg" } }),
      trayEntry("data_uri", false, false,
        { user: { profile_pic_url: "data:image/svg+xml,<svg onload=alert(1)>" } }),
      trayEntry("javascript_uri", false, false,
        { user: { profile_pic_url: "javascript:alert(1)" } }),
      trayEntry("lookalike", false, false,
        { user: { profile_pic_url: "https://cdninstagram.com.evil.example/a.jpg" } }),
      trayEntry("no_pic", false, false, { user: { profile_pic_url: null } }),
      trayEntry("fbcdn", false, false,
        { user: { profile_pic_url: "https://scontent.xx.fbcdn.net/v/a.jpg" } }),
    ],
  });
  check("avatar: all seven accounts are still in the row",
    hostile.length === 7, hostile.map((s) => s.username).join(","));
  check("avatar: only the one url on Instagram's own CDN over https survives",
    hostile.filter((s) => s.avatar).map((s) => s.username).join(",") === "fbcdn",
    hostile.map((s) => `${s.username}=${s.avatar}`).join(" "));
  check("avatar: a lookalike host is refused",
    !hostile.find((s) => s.username === "lookalike").avatar,
    "cdninstagram.com.evil.example ends with evil.example");
  check("avatar: a data: url is refused",
    !hostile.find((s) => s.username === "data_uri").avatar);
  check("avatar: a javascript: url is refused",
    !hostile.find((s) => s.username === "javascript_uri").avatar);

  const noPk = E.storiesFromTray({
    status: "ok",
    tray: [
      trayEntry("keeper", false, false),
      trayEntry("no_reel_id", false, false, { user: { pk: null } }),
      trayEntry("odd_reel_id", false, false, { user: { pk: "1; DROP" } }),
    ],
  });
  check("avatar: an entry with no usable reel id stays in the row",
    noPk.length === 3, noPk.map((s) => s.username).join(","));
  check("avatar: but carries no reel id, so nothing is fetched for it",
    noPk[1].pk === "" && noPk[2].pk === "",
    "its own link to /stories/<username>/ is what opens it");
}

/* ---------- media urls ---------- */
check("media: an Instagram CDN url is accepted",
  E.igMediaUrl("https://scontent-lga3-3.cdninstagram.com/v/t51/x.mp4") ===
    "https://scontent-lga3-3.cdninstagram.com/v/t51/x.mp4");
check("media: fbcdn.net is the same CDN and is accepted",
  !!E.igMediaUrl("https://scontent.xx.fbcdn.net/v/t51/x.mp4"));
for (const bad of ["https://evil.example/x.mp4", "http://scontent.cdninstagram.com/x.mp4",
  "https://cdninstagram.com.evil.example/x.mp4", "https://notcdninstagram.com/x.mp4",
  "//scontent.cdninstagram.com/x.mp4", "data:video/mp4;base64,AAAA",
  "javascript:alert(1)", "", null, undefined, 7, {}]) {
  check(`media: ${JSON.stringify(bad)} is refused`, E.igMediaUrl(bad) === "");
}

/* ---------- the gallery response ----------
 *
 * Every shape below was measured as an HTTP 200 on the live endpoint
 * (tools/uat/scratch_gql_ablate.py, scratch_gql_min.py), which is why the
 * status code decides nothing here. null is the fail-open signal and its only
 * consequence is the navigation the row has always offered.
 */
const CDN = "https://scontent-lga3-3.cdninstagram.com";
const NOW = 1795400000;
const reelItem = (over = {}) => ({
  id: "4036192561671785047_21379335673",
  pk: "4036192561671785047",
  taken_at: NOW - 3000,
  expiring_at: NOW + 80000,
  media_type: 1,
  image_versions2: {
    candidates: [
      { width: 1206, height: 2144, url: CDN + "/v/1206.jpg" },
      { width: 1080, height: 1920, url: CDN + "/v/1080.jpg" },
      { width: 720, height: 1280, url: CDN + "/v/720.jpg" },
    ],
  },
  accessibility_caption: "Photo by someone",
  ...over,
});
const reelPayload = (items) => ({
  data: {
    xdt_api__v1__feed__reels_media: {
      reels_media: [{ id: "21379335673", seen: 1, latest_reel_media: 2, items }],
    },
    xdt_viewer: {},
  },
});

{
  const video = reelItem({
    id: "4036192561428664367_21379335673",
    pk: "4036192561428664367",
    media_type: 2,
    video_duration: 20.015,
    video_versions: [
      { type: 101, width: 720, url: CDN + "/v/720.mp4" },
      { type: 102, width: 480, url: CDN + "/v/480.mp4" },
    ],
  });
  const got = E.storiesFromReel(reelPayload([reelItem(), video]), NOW);
  check("reel: the measured payload parses", !!got && got.segments.length === 2,
    JSON.stringify(got));
  check("reel: the reel id comes back for the seen write",
    got.reelId === "21379335673");
  check("reel: a photo is a photo", got.segments[0].kind === "image");
  check("reel: and holds for the one duration the response cannot give",
    got.segments[0].ms === E.STORY_IMAGE_MS, String(got.segments[0].ms));
  check("reel: the photo picked is the widest no wider than 1200",
    got.segments[0].url === CDN + "/v/1080.jpg", got.segments[0].url);
  check("reel: a video is a video", got.segments[1].kind === "video");
  check("reel: the first video version is the one played",
    got.segments[1].url === CDN + "/v/720.mp4", got.segments[1].url);
  check("reel: a video carries a poster so the first frame is not a hole",
    got.segments[1].poster === CDN + "/v/1080.jpg", got.segments[1].poster);
  check("reel: the video's own duration is used",
    got.segments[1].ms === 20015, String(got.segments[1].ms));
  check("reel: the media id the write names is the bare pk, not <pk>_<owner>",
    got.segments[1].mediaPk === "4036192561428664367", got.segments[1].mediaPk);
  check("reel: taken_at travels with the segment, because the write sends it",
    got.segments[0].takenAt === NOW - 3000);
  check("reel: the caption becomes the image's alt text",
    got.segments[0].alt === "Photo by someone");

  // Both edges of the duration clamp.
  const clamped = E.storiesFromReel(
    reelPayload([
      reelItem({ media_type: 2, video_duration: 0.2,
                 video_versions: [{ type: 101, url: CDN + "/v/a.mp4" }] }),
      reelItem({ media_type: 2, video_duration: 600,
                 video_versions: [{ type: 101, url: CDN + "/v/b.mp4" }] }),
    ]),
    NOW
  );
  check("reel: a clip shorter than the floor is held open to the floor",
    clamped.segments[0].ms === E.STORY_MIN_MS, String(clamped.segments[0].ms));
  check("reel: a duration longer than the ceiling is cut to the ceiling",
    clamped.segments[1].ms === E.STORY_MAX_MS,
    "a mis-reported duration must not strand the reader on one segment");

  const widest = E.storiesFromReel(
    reelPayload([reelItem({
      image_versions2: { candidates: [{ width: 2048, url: CDN + "/v/2048.jpg" }] },
    })]),
    NOW
  );
  check("reel: with every candidate over 1200 the widest is used",
    widest.segments[0].url === CDN + "/v/2048.jpg", widest.segments[0].url);

  const fromId = E.storiesFromReel(
    reelPayload([reelItem({ pk: null })]), NOW);
  check("reel: the media id falls back to the prefix of <pk>_<owner>",
    fromId.segments[0].mediaPk === "4036192561671785047", fromId.segments[0].mediaPk);
}

/* The fail-open shapes. Each one is a 200 this code must read as unplayable. */
check("reel: a rotted doc_id answers with errors and no data, which is no reel",
  E.storiesFromReel({ errors: [{ message: "Exception was thrown" }] }, NOW) === null,
  "measured: doc_id 11111111111111111 returns 200 with exactly this body");
check("reel: a missing required variable answers with an EMPTY items array",
  E.storiesFromReel(reelPayload([]), NOW) === null,
  "measured: dropping the relay provider variable returns 200 and a reel with no " +
  "items; drawing that is the black screen this path exists to avoid");
check("reel: a reel whose items are all expired is no reel",
  E.storiesFromReel(reelPayload([reelItem({ expiring_at: NOW - 1 })]), NOW) === null,
  "an expired story's media url 404s");
check("reel: an item expiring exactly now is expired",
  E.storiesFromReel(reelPayload([reelItem({ expiring_at: NOW })]), NOW) === null);
check("reel: an item expiring one second from now is not",
  !!E.storiesFromReel(reelPayload([reelItem({ expiring_at: NOW + 1 })]), NOW));
check("reel: media on a host that is not Instagram's is dropped",
  E.storiesFromReel(
    reelPayload([reelItem({
      image_versions2: { candidates: [{ width: 1080, url: "https://evil.example/a.jpg" }] },
    })]),
    NOW
  ) === null,
  "a changed shape must not be able to point the reader's browser anywhere");
check("reel: one off-host item does not cost the readable rest",
  (() => {
    const got = E.storiesFromReel(
      reelPayload([
        reelItem({
          image_versions2: { candidates: [{ width: 1080, url: "https://evil.example/a.jpg" }] },
        }),
        reelItem(),
      ]),
      NOW
    );
    return got && got.segments.length === 1;
  })());
check("reel: an item with neither a photo nor a video is dropped",
  E.storiesFromReel(reelPayload([reelItem({ image_versions2: null })]), NOW) === null);
check("reel: no reels_media array is no reel",
  E.storiesFromReel({ data: { xdt_api__v1__feed__reels_media: {} } }, NOW) === null);
check("reel: an empty reels_media array is no reel",
  E.storiesFromReel({ data: { xdt_api__v1__feed__reels_media: { reels_media: [] } } }, NOW)
    === null);
check("reel: an html error body is no reel",
  E.storiesFromReel("<!doctype html>", NOW) === null,
  "measured: a request missing the comet parameters is answered with the page itself");
check("reel: null is no reel", E.storiesFromReel(null, NOW) === null);
check("reel: a reel with no items key is no reel",
  E.storiesFromReel({
    data: { xdt_api__v1__feed__reels_media: { reels_media: [{ id: "1" }] } },
  }, NOW) === null);
check("reel: with no clock, expiry is not guessed at",
  (() => {
    const got = E.storiesFromReel(reelPayload([reelItem({ expiring_at: 1 })]), 0);
    return !!got && got.segments.length === 1;
  })(),
  "a caller with no clock gets the segments; it is the clock that drops them");


/* ---------- report ---------- */

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  FAIL ${f}`);
  process.exit(1);
}
