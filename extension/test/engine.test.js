/**
 * Engine tests. Verifies the operator engine, not the selectors-versus-live-site —
 * nothing here can tell you whether `ytd-comments` is still what YouTube calls it.
 *
 * Run: node test/engine.test.js
 */
const fs = require("fs");
const path = require("path");

require("../src/shared/engine.js");
//: The store too, so the shipped default can be read from what the
//: extension actually hands out rather than from a regex over its source.
require("../src/shared/store.js");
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
      c.blockScroll || c.stopAutoplay || c.textHide ||
      c.pagination || c.ancestorHide || c.labelCut || c.storiesRow ||
      c.blockHop || c.composeTile;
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

const b = E.behavioursFor(yt, { redirect_shorts: true, no_shorts_swipe: true }, "/shorts/abc12");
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
/* `no_autoplay` was YouTube's, and it is gone: YouTube offers the same switch
 * itself. It was the only declarer of `stopAutoplayNext` in any pack, so that
 * mechanism went with it. `stopAutoplay`, which pauses media and which
 * Instagram, LinkedIn and Reddit all use, is a different thing and stays. */
check("no pack still declares the retired autoplay-next mechanism",
  packs.every((p) => p.controls.every((c) => !c.stopAutoplayNext)));
check("and the engine no longer reports it",
  !("stopAutoplayNext" in E.behavioursFor(yt, {}, "/watch")));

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
  const followed = post(["kiteway", "Verified", "More options", "Like", "Save"]);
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

/* No preset may enable a SWITCH and the switch that makes the whole of it
   pointless — one that both hides a surface and paginates it is a
   contradiction, and it reads to the user as the extension having broken the
   page.

   Switch, not control, because grouping changed what a reader can express.
   "Disable infinite scroll" is one switch over four surfaces, so nobody can
   paginate the related column alone, and a preset wanting pagination anywhere
   takes it everywhere — including on a surface the same preset hides, where the
   pager row is inside the hidden container and nothing visible breaks.

   A conflict therefore binds only when it is total: every member of one switch
   conflicting with every member of the other. A partial overlap is allowed. */
for (const pack of packs) {
  const byId = Object.fromEntries(pack.controls.map((c) => [c.id, c]));
  //: Which switch each control belongs to, and what that switch covers.
  const switchOf = new Map();
  for (const g of E.groupsFor(pack)) {
    for (const id of g.members) switchOf.set(id, { id: g.id, members: g.members });
  }
  const asSwitch = (id) => switchOf.get(id) || { id, members: [id] };
  const totalConflict = (a, b) =>
    a.members.every((x) =>
      b.members.every((y) => (byId[x]?.conflictsWith || []).includes(y))
    );
  for (const [, tier] of TIER_NAMES.map((t) => [t, t])) {
    const on = E.presetState(pack, tier);
    for (const c of pack.controls) {
      if (!on[c.id]) continue;
      for (const other of c.conflictsWith || []) {
        const mine = asSwitch(c.id);
        const theirs = asSwitch(other);
        if (mine.id === theirs.id) continue; // the same switch
        if (!totalConflict(mine, theirs)) continue; // only part of it is moot
        check(`${pack.app}/${tier}: ${mine.id} and ${theirs.id} are not both on`,
          !on[other], "one makes the whole of the other pointless");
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
/* A shipped redirect, not a literal, so an edit to the rule file can break
 * these. It was `land_on_dms` until that control was stripped; `land_on_following`
 * is anchored at `^/$` the same way. */
const toFollowing = [byApp.instagram.controls.find((c) => c.id === "land_on_following").redirect];
check("a path-anchored redirect still fires with a query present",
  E.resolveRedirect(toFollowing, "/?hl=en") === "/?variant=following");
check("a path-anchored redirect still fires on the bare path",
  E.resolveRedirect(toFollowing, "/") === "/?variant=following");
check("a path-anchored redirect leaves other paths alone",
  E.resolveRedirect(toFollowing, "/explore/") === null);
check("a redirect can match on the query",
  E.resolveRedirect([{ from: "variant=explore", to: "/?variant=following" }], "/?variant=explore") ===
    "/?variant=following");
check("a path redirect still fires when a query rides along",
  E.resolveRedirect([{ from: "^/shorts/([A-Za-z0-9_-]{5,})", to: "/watch?v=$1" }],
    "/shorts/dQw4w9WgXcQ?feature=share") === "/watch?v=dQw4w9WgXcQ");

/* ---------- a redirect may not fire on a link shim ----------
 *
 * Reported 2026-12-05: following a link in an Instagram bio landed on the
 * Following feed instead of the destination. The link is
 * `https://l.instagram.com/?u=<destination>`, its pathname is `/`, and that is
 * exactly what `land_on_following` matches — so the extension replaced the url
 * and the destination was gone. The reader was refused somewhere they chose to
 * go, which is the line this product holds.
 *
 * The packs already name the hosts they govern, and no pack names a shim.
 */
{
  const ig = byApp.instagram;
  check("the pack does not claim Instagram's link shim",
    !ig.matches.includes("l.instagram.com"), JSON.stringify(ig.matches));

  //: The reported url, in full.
  const SHIM = "https://l.instagram.com/?u=https%3A%2F%2Flink.dice.fm%2Fh6ea6b27";
  const shimHost = new URL(SHIM).hostname;
  const shimPath = new URL(SHIM).pathname + new URL(SHIM).search;

  /* THE REDIRECT STILL MATCHES THE SHIM'S PATH. That is the trap: the rule is
   * correct about paths and was being asked about the wrong host. */
  const toFollowing = [ig.controls.find((c) => c.id === "land_on_following").redirect];
  check("the shim's path is one the redirect matches",
    E.resolveRedirect(toFollowing, shimPath) === "/?variant=following",
    "if this stops being true the check below proves nothing");

  check("so the host is what must refuse it",
    !E.hostAllowsRedirect(ig, shimHost), shimHost);
  check("and the hosts the pack names are allowed",
    ig.matches.every((h) => E.hostAllowsRedirect(ig, h)),
    JSON.stringify(ig.matches.filter((h) => !E.hostAllowsRedirect(ig, h))));
  //: Case is not the reader's problem.
  check("the host check ignores case",
    E.hostAllowsRedirect(ig, "WWW.Instagram.COM"));

  /* OTHER SUBDOMAINS TOO. A locale site is still governed for everything that
   * only removes something — ca.linkedin.com and the rest appear in the
   * captures — but a redirect there would be firing somewhere the pack never
   * claimed. */
  const li = byApp.linkedin;
  check("a locale site is still the app for hiding",
    E.appForHost(packs, "ca.linkedin.com") === li);
  check("but not for redirecting",
    !E.hostAllowsRedirect(li, "ca.linkedin.com"));

  for (const host of ["l.instagram.com", "lm.instagram.com", "out.reddit.com"]) {
    const pack = E.appForHost(packs, host);
    if (!pack) continue;
    check(`no redirect fires on ${host}`, !E.hostAllowsRedirect(pack, host));
  }

  /* AND THE CONTENT SCRIPT MUST NOT EVEN RUN THERE. Belt and braces: a shim
   * page's only job is to send the reader somewhere else, so nothing of ours
   * belongs on it. */
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const excluded = (manifest.content_scripts || [])
    .flatMap((cs) => cs.exclude_matches || []);
  for (const host of ["l.instagram.com", "lm.instagram.com", "out.reddit.com"]) {
    check(`the content script is excluded from ${host}`,
      excluded.some((m) => m.includes(host)), JSON.stringify(excluded));
  }
}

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

/* ---------- pages the size of one service load ---------- */

{
  const item = (key) => ({ key });
  const byKey = (el) => el.key;
  const win = (...keys) => keys.map(item); // new nodes every time, as Instagram's are

  const mem = {};
  const first = E.batchTargets(win("p1", "p2", "p3"), 0, mem, { keyOf: byKey });
  check("batch: the first load is batch zero and is all shown",
    first.show.length === 3 && first.hide.length === 0 && first.batch === 0,
    JSON.stringify({ show: first.show.length, hide: first.hide.length }));
  check("batch: and it reports what arrived", first.arrived === 3);

  /* The site appends the next response. Those posts are the next batch, and the
   * reader has not asked for it, so they are hidden. */
  const second = E.batchTargets(win("p1", "p2", "p3", "p4", "p5"), 0, mem, { keyOf: byKey });
  check("batch: the next load is a different batch and is hidden",
    second.hide.map((x) => x.key).join() === "p4,p5",
    JSON.stringify(second.hide.map((x) => x.key)));
  check("batch: the reader's own batch is untouched",
    second.show.map((x) => x.key).join() === "p1,p2,p3");
  check("batch: two batches exist now", second.batches === 2, String(second.batches));

  // Pressing Next moves to batch one.
  const next = E.batchTargets(win("p1", "p2", "p3", "p4", "p5"), 1, mem, { keyOf: byKey });
  check("batch: the next page is the next load, and replaces the one before",
    next.show.map((x) => x.key).join() === "p4,p5" &&
      next.hide.map((x) => x.key).join() === "p1,p2,p3",
    JSON.stringify({ show: next.show.map((x) => x.key) }));

  /* THE PROPERTY A LIMIT COULD NOT GIVE. A post that unmounts and comes back as
   * a new node keeps its batch, so the reader's page cannot change under them —
   * which is the whole reason the batch is remembered against the post's name
   * rather than stamped on the element. */
  const backAgain = E.batchTargets(win("p4", "p5"), 1, mem, { keyOf: byKey });
  check("batch: a post that remounts keeps the batch it arrived on",
    backAgain.show.map((x) => x.key).join() === "p4,p5" && backAgain.arrived === 0,
    JSON.stringify({ show: backAgain.show.map((x) => x.key), arrived: backAgain.arrived }));
  check("batch: and going back shows the first load again",
    E.batchTargets(win("p1", "p2", "p3", "p4"), 0, mem, { keyOf: byKey })
      .show.map((x) => x.key).join() === "p1,p2,p3");

  // An unnamed item — an ad, or a post whose permalink has not rendered — shows.
  const withAd = [item("p1"), { key: null }, item("p9")];
  const ads = E.batchTargets(withAd, 0, mem, { keyOf: byKey });
  check("batch: an item with no name is never hidden",
    ads.show.some((x) => x.key === null) && ads.unkeyed === 1);
  check("batch: and it joins no batch", ads.arrived === 1, String(ads.arrived));

  /* The reader is on a batch nothing is left of. Blanking the feed is not an
   * option, so it lands on the newest batch present. */
  const gone = E.batchTargets(win("p4", "p5"), 99, mem, { keyOf: byKey });
  check("batch: a batch with nothing left of it lands on the newest present",
    gone.show.length === 2 && gone.slid === true && gone.batch === 1,
    JSON.stringify({ show: gone.show.length, batch: gone.batch, slid: gone.slid }));

  /* THE FLOOR. One pass per batch was faithful to "the size of a service load"
   * and unusable: measured live, the first response was two posts and the page
   * after it was one, so the reader got a page of one post and a row of numbers
   * to walk. A batch keeps taking arrivals until it holds `floor` of them, so
   * the site's unit is the floor of a page rather than the whole of it.
   */
  {
    const m = {};
    const a = E.batchTargets(win("f1", "f2"), 0, m, { keyOf: byKey, floor: 3 });
    check("floor: a load short of the floor is still the page",
      a.show.length === 2 && a.batches === 1, JSON.stringify({ show: a.show.length, batches: a.batches }));
    const b = E.batchTargets(win("f1", "f2", "f3"), 0, m, { keyOf: byKey, floor: 3 });
    check("floor: the next arrival joins it rather than starting a page",
      b.show.map((x) => x.key).join() === "f1,f2,f3" && b.batches === 1,
      JSON.stringify({ show: b.show.map((x) => x.key), batches: b.batches }));
    const c = E.batchTargets(win("f1", "f2", "f3", "f4"), 0, m, { keyOf: byKey, floor: 3 });
    check("floor: once the floor is met, the next arrival is the next page",
      c.show.map((x) => x.key).join() === "f1,f2,f3" &&
        c.hide.map((x) => x.key).join() === "f4" && c.batches === 2,
      JSON.stringify({ show: c.show.map((x) => x.key), hide: c.hide.map((x) => x.key) }));
    check("floor: and that page is reachable",
      E.batchTargets(win("f1", "f2", "f3", "f4"), 1, m, { keyOf: byKey, floor: 3 })
        .show.map((x) => x.key).join() === "f4");
  }

  /* A floor of one is a page per load, which is what this did before the floor
   * existed — kept so the two behaviours cannot drift apart unnoticed. */
  {
    const m = {};
    E.batchTargets(win("g1"), 0, m, { keyOf: byKey, floor: 1 });
    const second = E.batchTargets(win("g1", "g2"), 0, m, { keyOf: byKey, floor: 1 });
    check("floor: a floor of one is one page per load",
      second.hide.map((x) => x.key).join() === "g2" && second.batches === 2,
      JSON.stringify({ hide: second.hide.map((x) => x.key), batches: second.batches }));
  }

  /* SEALING. The floor alone trapped the reader on the last page: arrivals
   * kept topping it up towards the floor, so the next page never formed and
   * Next had nowhere to go — measured on the live feed, the pointer stuck at
   * page two across three presses with six posts on a floor of ten. Asking for
   * the next page closes the one being left. */
  {
    const m = {};
    E.batchTargets(win("s1", "s2"), 0, m, { keyOf: byKey, floor: 10 });
    const joined = E.batchTargets(win("s1", "s2", "s3"), 0, m, { keyOf: byKey, floor: 10 });
    check("seal: without sealing, arrivals top up the page under the floor",
      joined.batches === 1 && joined.show.length === 3,
      JSON.stringify({ batches: joined.batches, show: joined.show.length }));

    E.sealBatch(m, 0);
    const after = E.batchTargets(win("s1", "s2", "s3", "s4"), 0, m, { keyOf: byKey, floor: 10 });
    check("seal: a sealed page takes nothing more, however short it is",
      after.batches === 2 && after.hide.map((x) => x.key).join() === "s4",
      JSON.stringify({ batches: after.batches, hide: after.hide.map((x) => x.key) }));
    check("seal: and the page after it is reachable",
      E.batchTargets(win("s1", "s2", "s3", "s4"), 1, m, { keyOf: byKey, floor: 10 })
        .show.map((x) => x.key).join() === "s4");
    check("seal: sealing something that is not a page does nothing",
      (E.sealBatch(m, -1), E.sealBatch(null, 0), true));
  }

  /* A PAGE WITH NOTHING ON IT.
   *
   * Reported on YouTube's home feed: the row read `Previous 1 2 Next page` with
   * the reader on page two and nothing under it. The old test was whether
   * `show` was empty, which it was not — the page's items were still in the
   * rank map. They had simply all gone from the page. A page the reader cannot
   * be shown anything from is the empty page it looks like.
   */
  {
    const m = {};
    const gone = new Set();
    const live = (el) => !gone.has(el.key);
    const first = win("u1", "u2");
    E.batchTargets(first, 0, m, { keyOf: byKey, usable: live, floor: 1 });
    const second = win("u1", "u2", "u3");
    E.batchTargets(second, 0, m, { keyOf: byKey, usable: live, floor: 1 });

    // On page two, and page two's only item has been taken by another control.
    gone.add("u3");
    const blank = E.batchTargets(win("u1", "u2", "u3"), 1, m,
      { keyOf: byKey, usable: live, floor: 1 });
    check("blank page: a page with nothing usable does not render empty",
      blank.show.length > 0 && blank.slid === true,
      JSON.stringify({ show: blank.show.map((x) => x.key), slid: blank.slid }));
    check("blank page: it lands on a page that has something",
      blank.show.every((x) => live(x)),
      JSON.stringify(blank.show.map((x) => x.key)));
    check("blank page: and says which page the reader asked for",
      blank.landedFrom === 1, String(blank.landedFrom));

    // With it back, page two is page two again.
    gone.delete("u3");
    check("blank page: once it is back, the reader gets the page they asked for",
      E.batchTargets(win("u1", "u2", "u3"), 1, m,
        { keyOf: byKey, usable: live, floor: 1 })
        .show.map((x) => x.key).join() === "u3");
  }

  check("batch: an empty surface decides nothing",
    E.batchTargets([], 0, {}, { keyOf: byKey }).show.length === 0);
  check("batch: a key that throws hides nothing",
    E.batchTargets(win("p1", "p2"), 0, {}, {
      keyOf: () => { throw new Error("detached"); },
    }).hide.length === 0);
}

/* ---------- how the cap absorbs its own reflow ---------- */

{
  /* Off is the default and an unknown value is off, because a settings blob
   * from a newer build must not break the cap on an older one. */
  /* ABSENT takes the shipped default; UNRECOGNISED does not. A settings blob
   * from a newer build must not switch viewport movement on in an older one,
   * so a value the engine does not know stays "off" even though the default
   * moved to "anchor". The two cases used to give the same answer, which is
   * why flipping the default needed them told apart. */
  check("cap steady: an absent setting takes the shipped default",
    E.capSteady({}) === E.CAP_STEADY_DEFAULT, E.capSteady({}));
  check("cap steady: so does a missing display",
    E.capSteady(undefined) === E.CAP_STEADY_DEFAULT, E.capSteady(undefined));
  check("cap steady: and the shipped default is one that keeps the reader still",
    E.CAP_STEADY_DEFAULT === "anchor", E.CAP_STEADY_DEFAULT);
  check("cap steady: anchor is accepted",
    E.capSteady({ capSteady: "anchor" }) === "anchor");
  check("cap steady: reserve is accepted",
    E.capSteady({ capSteady: "reserve" }) === "reserve");
  check("cap steady: a value from a newer build falls back to off",
    E.capSteady({ capSteady: "levitate" }) === "off");
  check("cap steady: a non-string falls back to off",
    E.capSteady({ capSteady: true }) === "off" &&
      E.capSteady({ capSteady: 1 }) === "off");
  check("cap steady: the three names are the whole vocabulary",
    E.CAP_STEADY.join() === "off,anchor,reserve", E.CAP_STEADY.join());
  /* The store must not carry its own copy of the default.
   *
   * It used to, and the stance behind it — "off" being the only value that does
   * not move the reader's viewport — turned out to be false: measured on
   * Instagram's Following feed, "off" let the page's own collapse move the
   * reader three times per run, by up to 707px, where "anchor" moved them once.
   * The numbers are at CAP_STEADY_DEFAULT in engine.js. What is checked here is
   * that there is ONE definition, so the next time it moves it moves once. */
  const storeSrc = fs.readFileSync(path.join(ROOT, "src/shared/store.js"), "utf8");
  check("cap steady: the store reads the default rather than restating it",
    /CAP_STEADY_DEFAULT/.test(storeSrc) && !/capSteady:\s*"[a-z]+"/.test(storeSrc),
    (storeSrc.match(/capSteady:.*/) || ["no capSteady line"])[0].trim());
  const shipped = UTAStore.DEFAULTS.display.capSteady;
  check("cap steady: what the store hands out is the engine's default",
    shipped === E.CAP_STEADY_DEFAULT, String(shipped));
  check("cap steady: and it is one the engine recognises",
    E.CAP_STEADY.includes(shipped), String(shipped));
}

/* ---------- where a media tile must not carry the reader ---------- */

{
  const pack = (control) => ({ app: "x", controls: [control] });
  const base = {
    id: "hop", op: "DISABLE", label: "", sourced: false, tiers: [],
    paths: ["^/$"],
  };

  const b = (control, path = "/") =>
    E.behavioursFor(pack(control), { hop: true }, path);

  check("block hop: a control declaring paths is collected with them",
    (() => {
      const got = b({ ...base, blockHop: ["^/reels?/"] }).blockHops;
      return got.length === 1 && got[0].id === "hop" &&
        got[0].into.length === 1 && got[0].into[0] === "^/reels?/" &&
        Array.isArray(got[0].paths);
    })(), JSON.stringify(b({ ...base, blockHop: ["^/reels?/"] }).blockHops));

  check("block hop: nothing is collected when the control is off",
    E.behavioursFor(pack({ ...base, blockHop: ["^/reels?/"] }), {}, "/")
      .blockHops.length === 0);

  check("block hop: nothing is collected on a screen it does not declare",
    b({ ...base, blockHop: ["^/reels?/"] }, "/explore").blockHops.length === 0);

  /* A rule file is hand-edited, so the shapes it can get wrong must disable
   * themselves and nothing else. A control carrying an empty list, a list of
   * blanks, or a non-list is a control with nothing to block — collecting it
   * would wire a guard that swallows presses and tests nothing. */
  for (const [what, value] of [
    ["an empty list", []],
    ["a list of blanks", ["", null, 0]],
    ["a bare string", "^/reels?/"],
    ["true", true],
  ]) {
    check(`block hop: ${what} collects nothing`,
      b({ ...base, blockHop: value }).blockHops.length === 0,
      JSON.stringify(b({ ...base, blockHop: value }).blockHops));
  }

  check("block hop: the blanks are dropped and the real patterns kept",
    (() => {
      const got = b({ ...base, blockHop: ["", "^/reels?/", null] }).blockHops;
      return got.length === 1 && got[0].into.length === 1;
    })());
}

/* ---------- one switch may drive several controls ----------
 *
 * The options page drew a row per control, so the interface was as long as the
 * rule file. The packs now say which controls read as one decision — four of
 * YouTube's limit infinite scroll, on four surfaces, each with its own measured
 * page size — and the interface asks for that.
 *
 * The rules are NOT merged. Each keeps the selectors and the evidence measured
 * for its own surface; only the presentation is one switch.
 */
{
  //: What a reader meets, per app. Asserted because it is the thing that was
  //: asked for, and because a control falling out of every row would be
  //: invisible otherwise.
  const WANTED = { youtube: 17, instagram: 16, linkedin: 13 };
  for (const [app, n] of Object.entries(WANTED)) {
    const pack = byApp[app];
    const rows = E.uiRows(pack);
    check(`${app}: the options page shows ${n} switches`,
      rows.length === n, `${rows.length}`);
    /* EVERY CONTROL REACHABLE, EXACTLY ONCE. A control in no row cannot be
     * switched on at all, and one in two rows would answer to two switches. */
    const seen = rows.flatMap((r) =>
      r.kind === "group" ? r.group.members : [r.control.id]);
    check(`${app}: every control sits in exactly one switch`,
      seen.length === pack.controls.length &&
        new Set(seen).size === seen.length &&
        pack.controls.every((c) => seen.includes(c.id)),
      `${seen.length} slots for ${pack.controls.length} controls`);
    //: A group's label is the reader's only description of what it does, so it
    //: cannot be blank.
    for (const g of E.groupsFor(pack)) {
      check(`${app}/${g.id}: the switch has a label`,
        typeof g.label === "string" && g.label.trim().length > 0, g.label);
      check(`${app}/${g.id}: it drives more than one control`,
        g.members.length > 1, JSON.stringify(g.members));
    }
  }

  /* A GROUP READS ON WHEN ANY MEMBER IS ON. A reader upgrading from before the
   * group existed may have one member on and the rest off; a switch reading
   * off while something applies to the page would be a lie. */
  const yt = byApp.youtube;
  const infinite = E.groupsFor(yt).find((g) => g.id === "no_infinite");
  check("a group with no member on reads off", !E.groupOn(infinite, {}));
  check("a group with one member on reads on",
    E.groupOn(infinite, { no_infinite_comments: true }));
  check("a group with every member on reads on",
    E.groupOn(infinite, E.setGroup(infinite, {}, true)));
  check("and a member stored false does not make it read on",
    !E.groupOn(infinite, { no_infinite_comments: false }));

  /* TURNING IT ON BRINGS THE REST UP TO IT. */
  const half = { no_infinite_comments: true };
  const all = E.setGroup(infinite, half, true);
  check("turning a group on switches every member on",
    infinite.members.every((id) => all[id] === true), JSON.stringify(all));
  const none = E.setGroup(infinite, all, false);
  check("turning it off switches every member off",
    infinite.members.every((id) => none[id] === false), JSON.stringify(none));
  check("and it leaves other controls alone",
    E.setGroup(infinite, { hide_comments: true }, true).hide_comments === true);

  /* A GROUP NAMING A CONTROL THAT DOES NOT EXIST IS NOT A SWITCH. It would
   * render a row that toggles nothing. */
  const bogus = { app: "x", controls: [{ id: "real", op: "HIDE", label: "", sourced: false, tiers: [] }],
                  groups: [{ id: "g", label: "G", members: ["gone"] }] };
  check("a group whose members are all missing is dropped",
    E.groupsFor(bogus).length === 0, JSON.stringify(E.groupsFor(bogus)));
  const partly = { ...bogus,
                   groups: [{ id: "g", label: "G", members: ["real", "gone"] }] };
  check("and a group keeps only the members that exist",
    JSON.stringify(E.groupsFor(partly)[0].members) === '["real"]',
    JSON.stringify(E.groupsFor(partly)));
  for (const [what, groups] of [
    ["no label", [{ id: "g", members: ["real"] }]],
    ["no id", [{ label: "G", members: ["real"] }]],
    ["no members", [{ id: "g", label: "G" }]],
    ["not a list", [{ id: "g", label: "G", members: "real" }]],
  ]) {
    check(`a group with ${what} is dropped`,
      E.groupsFor({ ...bogus, groups }).length === 0,
      JSON.stringify(E.groupsFor({ ...bogus, groups })));
  }

  /* A PRESET SETS A WHOLE SWITCH, even where the rule file disagrees with
   * itself.
   *
   * Tiers are declared per control. The shipped packs give every member of a
   * switch the same tiers, so the packs alone cannot exercise this — removing
   * the normalisation left the suite green. A pack that disagrees can:
   * `presetState` has to make the switch uniform anyway, because the reader has
   * one row and no way to see a half-applied one. */
  {
    const mixed = {
      app: "x",
      controls: [
        { id: "a", op: "HIDE", label: "", sourced: false, tiers: ["strict"], selectors: ["#a"] },
        { id: "b", op: "HIDE", label: "", sourced: false, tiers: [], selectors: ["#b"] },
      ],
      groups: [{ id: "g", label: "G", members: ["a", "b"] }],
    };
    const state = E.presetState(mixed, "strict");
    check("a preset makes a switch uniform even when its members disagree",
      state.a === true && state.b === true, JSON.stringify(state));
    check("and leaves it alone when no member is in the tier",
      (() => {
        const s = E.presetState(mixed, "light");
        return s.a === false && s.b === false;
      })(), JSON.stringify(E.presetState(mixed, "light")));
  }

  /* A PRESET SETS A WHOLE SWITCH. Tiers are declared per control, so a preset
   * naming some members and not others would leave one switch reading on with
   * part of it off — and no row to see the difference on. */
  for (const app of Object.keys(WANTED)) {
    const pack = byApp[app];
    for (const tier of [...TIER_NAMES, "none"]) {
      const state = E.presetState(pack, tier);
      for (const g of E.groupsFor(pack)) {
        const members = g.members.filter((id) =>
          E.isToggleable(pack.controls.find((c) => c.id === id)));
        if (!members.length) continue;
        const values = new Set(members.map((id) => state[id]));
        check(`${app}/${tier}: the ${g.id} switch is all of it or none of it`,
          values.size === 1,
          members.map((id) => `${id}=${state[id]}`).join(" "));
      }
    }
  }
}

/* ---------- a paginated surface the query distinguishes ----------
 *
 * Reported 2026-12-08: YouTube's search and watch pages often needed a reload
 * before any content appeared.
 *
 * `viewKey` returns the bare PATHNAME when a pack declares no `viewParams`, and
 * three stores hang off that key — the page pointer, the item tally and the
 * cap's memory of which load each item arrived on. Only Instagram declared any,
 * so every YouTube search shared `/results` and every video shared `/watch`:
 * search twice and the pointer still said page 3 while the cap still remembered
 * the first query's items, so the new results were hidden. A reload clears the
 * pointer, which is a DOM attribute — which is why reloading worked.
 *
 * `viewKey` had unit checks, and every one passed a `viewParams` list in. The
 * case that bit was a pack that declares none.
 */
{
  const keyFor = (app, url) => {
    const u = new URL("https://x" + url);
    return E.viewKey(u.pathname, u.search, byApp[app].viewParams);
  };

  //: Pairs that MUST be different views, and pairs that must not be.
  const APART = [
    ["youtube", "/results?search_query=cats", "/results?search_query=dogs",
     "two searches share one page counter"],
    ["youtube", "/watch?v=AAAAAAAAAAA", "/watch?v=BBBBBBBBBBB",
     "two videos share one comment counter"],
    ["youtube", "/results?search_query=cats", "/results?search_query=cats&sp=EgIIAw",
     "a filter chip changes the results but not the view"],
    ["youtube", "/watch?v=AAAAAAAAAAA", "/watch?v=AAAAAAAAAAA&list=PL1",
     "a playlist changes the related column but not the view"],
    ["linkedin", "/search/results/all/?keywords=one",
     "/search/results/all/?keywords=two", "two searches share one page counter"],
    ["instagram", "/", "/?variant=following",
     "the two home feeds share one page counter"],
  ];
  for (const [app, a, b, why] of APART) {
    check(`${app}: ${a} and ${b} are different views`,
      keyFor(app, a) !== keyFor(app, b),
      `${why} — both key to ${keyFor(app, a)}`);
  }

  /* AND THE SAME VIEW STAYS ONE VIEW. Splitting on a parameter that does not
   * change what is on the page would throw the reader's position away every
   * time the site added one. */
  const TOGETHER = [
    ["youtube", "/watch?v=AAAAAAAAAAA", "/watch?v=AAAAAAAAAAA&t=30s",
     "a timestamp"],
    ["youtube", "/results?search_query=cats",
     "/results?search_query=cats&gl=GB", "a locale parameter"],
    ["instagram", "/", "/?hl=en", "a language parameter"],
  ];
  for (const [app, a, b, what] of TOGETHER) {
    check(`${app}: ${what} does not make a new view`,
      keyFor(app, a) === keyFor(app, b),
      `${keyFor(app, a)} against ${keyFor(app, b)}`);
  }

  /* A pack that paginates a surface reached at one pathname with a
   * query-borne identity MUST declare the parameter. Reddit is the control: its
   * feeds are told apart in the pathname — /r/<sub>/top — so it needs none, and
   * if this check ever demands one of it, it has started guessing. */
  check("reddit needs no viewParams, because its feeds differ by pathname",
    !byApp.reddit.viewParams,
    JSON.stringify(byApp.reddit.viewParams));
  check("and two of its feeds are already different views",
    E.viewKey("/r/one/top", "", byApp.reddit.viewParams) !==
      E.viewKey("/r/two/top", "", byApp.reddit.viewParams));

  for (const app of ["youtube", "linkedin", "instagram"]) {
    const pack = byApp[app];
    if (!pack.controls.some((c) => c.pagination)) continue;
    check(`${app} declares the parameters its views are told apart by`,
      Array.isArray(pack.viewParams) && pack.viewParams.length > 0,
      "a pack that paginates and declares none keys every view to its pathname");
  }
}

/* ---------- view identity ---------- */

{
  const params = ["variant"];
  check("the two home feeds are different views",
    E.viewKey("/", "?variant=following", params) !== E.viewKey("/", "", params));
  check("the plain feed keys on its path alone",
    E.viewKey("/", "", params) === "/");
  check("a declared parameter names the view",
    E.viewKey("/", "?variant=following", params) === "/?variant=following");
  /* An in-app navigation adds parameters that name no view. Keying on the whole
   * query made each one a page never seen before, which reset the reader's
   * Load-more presses. */
  check("an undeclared parameter does not make a new view",
    E.viewKey("/", "?variant=following&igsh=abc123", params) ===
      E.viewKey("/", "?variant=following", params));
  check("undeclared parameters alone leave the path alone",
    E.viewKey("/", "?igsh=abc123&hl=en", params) === "/");
  check("parameter order does not change the key",
    E.viewKey("/", "?igsh=x&variant=following", params) ===
      E.viewKey("/", "?variant=following&igsh=x", params));
  check("a pack that declares nothing keys on the path",
    E.viewKey("/", "?variant=following", undefined) === "/");
  check("a different path is a different view",
    E.viewKey("/explore/", "", params) !== E.viewKey("/", "", params));
  check("a junk query names no view rather than throwing",
    E.viewKey("/", "?%%%", params) === "/");
  /* Two declared parameters: a value must not be able to forge the delimiters
   * and collide two views into one. */
  check("an encoded delimiter in a value does not collide two views",
    E.viewKey("/", "?a=x%26b%3Dy", ["a", "b"]) !== E.viewKey("/", "?a=x&b=y", ["a", "b"]),
    `${E.viewKey("/", "?a=x%26b%3Dy", ["a", "b"])} vs ${E.viewKey("/", "?a=x&b=y", ["a", "b"])}`);
  check("instagram's pack declares the parameter the cap needs",
    (packs.find((p) => p.app === "instagram")?.viewParams || []).includes("variant"));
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
  ["lumen_birch", true, false], ["vaneo", true, false], ["citylanternlab", true, false],
  ["meridian.quill28", true, false], ["harborline_a", true, false],
  ["zed_pine90", false, false], ["brightel", false, false], ["lantern47", false, false],
  ["quietbay", false, false], ["stonefern", false, false], ["willow_glade_", false, false],
  ["clearwater_forge", false, false], ["meadowbrooke", false, false],
  ["r_and_b_co", false, false], ["the_vale", false, false], ["tinyfables", false, false],
  ["softpixel_studio", false, false], ["kiteway", false, false],
  ["cedar_hollows", false, false], ["81stavenuey", false, true],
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
    !got.some((s) => s.username === "81stavenuey"),
    "the reader asked for muted accounts excluded, and this is the one that was muted");
  check("tray: the array order is kept",
    got.map((s) => s.username).join(",") ===
      TRAY_MEASURED.filter(([, , m]) => !m).map(([u]) => u).join(","),
    got.map((s) => s.username).join(","));
  check("tray: the five unseen accounts are the five measured unseen",
    got.filter((s) => s.unseen).map((s) => s.username).join(",") ===
      "lumen_birch,vaneo,citylanternlab,meridian.quill28,harborline_a",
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
  const native = ["lumen_birch", "vaneo", "meridian.quill28", "harborline_a",
    "citylanternlab", "zed_pine90", "brightel", "lantern47", "quietbay", "stonefern",
    "willow_glade_", "clearwater_forge"];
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
  /* It has an ordinary switch again, so a preset must say the plain thing: off.
   * It shipped on for a while, and then the check here was that a preset said
   * NOTHING about it — writing `false` for a control that was running would
   * have made the stored settings disagree with the page. Now the stronger
   * claim holds: every preset, and the cleared state, leaves it off, so
   * choosing a preset never agrees to a request on the reader's behalf. */
  for (const tier of [...TIER_NAMES, "none"]) {
    const state = E.presetState(byApp.instagram, tier);
    check(`the ${tier} preset leaves the networked control off`,
      state[control.id] === false,
      `presetState wrote ${JSON.stringify(state[control.id])}`);
  }
  check("it says in the options page that it makes a request",
    typeof control.requests === "string" && /request/i.test(control.requests),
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
  check("no other control in any pack makes a request",
    packs.every((p) => p.controls.every((c) => c.id === control.id || !c.storiesRow && !c.requests)),
    "the README's account of the network surface names exactly one");
}

/* ---------- a control with no switch ----------
 *
 * Every control in these packs is off until the reader ticks it, and the
 * behaviour layer only ever read the stored map. A control that ships on has no
 * entry in that map, so without `alwaysOn` being read it would never run at all
 * — which is the defect these cover, in the engine and against the real pack.
 */
{
  const pack = {
    app: "t",
    label: "T",
    matches: ["t.test"],
    controls: [
      { id: "ticked", op: "HIDE", label: "Ticked", selectors: ["#a"], tiers: [] },
      { id: "always", op: "HIDE", label: "Always", selectors: ["#b"], tiers: [],
        alwaysOn: true },
      { id: "truthy", op: "HIDE", label: "Truthy", selectors: ["#c"], tiers: [],
        alwaysOn: "yes" },
      { id: "elsewhere", op: "HIDE", label: "Elsewhere", selectors: ["#d"], tiers: [],
        alwaysOn: true, paths: ["^/other/"] },
    ],
  };

  check("alwaysOn is on with an empty settings map", E.isOn(pack.controls[1], {}));
  check("and with no settings map at all", E.isOn(pack.controls[1], undefined));
  check("a ticked control still needs its tick", !E.isOn(pack.controls[0], {}));
  check("and is on once it has one", E.isOn(pack.controls[0], { ticked: true }));
  /* Anything truthy must not do it. `stopAutoplay` taught this one: a loose
   * test let a single mistyped character pause the video the reader opened on
   * purpose, and here it would switch a control on with no way to switch it
   * off. */
  check("a truthy alwaysOn is not alwaysOn", !E.isOn(pack.controls[2], {}),
    'alwaysOn: "yes" must not switch a control on');
  check("and the reader still gets a switch for it", E.isToggleable(pack.controls[2]));
  check("an alwaysOn control gets no switch", !E.isToggleable(pack.controls[1]));
  check("a ticked control does", E.isToggleable(pack.controls[0]));

  const css = E.compileCss(pack, {}, "/", {});
  check("with nothing switched on, the alwaysOn control still compiles",
    css.includes("#b"), css || "(empty)");
  check("and the ticked one does not", !css.includes("#a"), css);
  check("and the truthy one does not either", !css.includes("#c"), css);
  check("an alwaysOn control still obeys its paths", !css.includes("#d"), css);
  check("and fires where they match",
    E.compileCss(pack, {}, "/other/", {}).includes("#d"));
  check("presetState leaves a control with no switch out of the map",
    !("always" in E.presetState(pack, "none")) && "ticked" in E.presetState(pack, "none"),
    JSON.stringify(E.presetState(pack, "none")));

  /* The real pack, with the reader's settings untouched. Nothing at all now:
   * the stories row used to ship on, and joining the Following switch gave it
   * an ordinary one, which is what the product line asks of everything else. */
  const bDefault = E.behavioursFor(byApp.instagram, {}, "/");
  check("a default install draws no stories row",
    bDefault.storiesRows.length === 0,
    JSON.stringify(bDefault.storiesRows.map((r) => r.id)));
  check("and changes nothing the site sent",
    E.compileCss(byApp.instagram, {}, "/", {}) === "",
    "a default install must still change nothing the site sent");
  check("no control in the pack ships on without a switch",
    byApp.instagram.controls.every((c) => E.isToggleable(c)),
    byApp.instagram.controls.filter((c) => !E.isToggleable(c))
      .map((c) => c.id).join(","));
}

/* ---------- one switch, both trays ----------
 *
 * `hide_stories_tray` hides Instagram's own tray with CSS and is now the only
 * way to decline the row this extension draws on the other feed. Suppression is
 * applied before the behaviour layer, which is what keeps the request from
 * being made at all.
 */
{
  const on = { hide_stories_tray: true };
  const css = E.compileCss(byApp.instagram, on, "/", {});
  check("the hide still takes Instagram's own tray",
    css.includes("div[data-pagelet='story_tray']"), css.slice(0, 160));
  const b = E.behavioursFor(byApp.instagram, on, "/");
  check("and the injected row never reaches the behaviour layer",
    b.storiesRows.length === 0,
    "a suppressed row is still asked for, so the reader pays for a tray they hid");
  check("the suppression is declared in the pack",
    E.suppressedIds(byApp.instagram, on, "/").has("stories_row_following"));
  check("with the hide off, nothing is suppressed",
    E.suppressedIds(byApp.instagram, {}, "/").size === 0);
  check("the row comes up with its own switch",
    E.behavioursFor(byApp.instagram, { stories_row_following: true }, "/")
      .storiesRows.length === 1);
  /* AND THE HIDE STILL WINS. A reader who switched the row on and then hid
   * stories must not keep paying for the tray request. */
  check("hiding the tray still takes the row, switch and all",
    E.behavioursFor(byApp.instagram,
      { stories_row_following: true, hide_stories_tray: true }, "/")
      .storiesRows.length === 0);
  /* The suppressor's own scope still decides. Off the home path it fires on
   * nothing, so it must not reach across and switch off a row elsewhere. */
  check("a suppressor that does not apply here suppresses nothing",
    E.suppressedIds(byApp.instagram, on, "/explore/").size === 0);
  check("exactly one control declares an off switch for the row",
    byApp.instagram.controls.filter((c) => (c.suppresses || [])
      .includes("stories_row_following")).map((c) => c.id).join(",") === "hide_stories_tray");
  check("the row carries an ordinary switch",
    E.isToggleable(byApp.instagram.controls.find((c) => c.id === "stories_row_following")));
  /* AND IT IS THE SAME SWITCH AS THE REDIRECT. Redirected to Following,
   * Instagram sends no stories tray, so the extension draws one: one decision,
   * one switch. */
  check("the row and the Following redirect are one switch",
    (E.groupsFor(byApp.instagram).find((g) => g.id === "following") || {})
      .members.join(",") === "land_on_following,stories_row_following",
    JSON.stringify(E.groupsFor(byApp.instagram).map((g) => g.id)));
  //: And no preset switches it on, because it is the one control here that
  //: asks a site for anything.
  check("no preset switches the request on",
    ["light", "standard", "strict"].every(
      (t) => E.presetState(byApp.instagram, t).stories_row_following === false),
    "a reader choosing a preset has not agreed to a request");
}

/* ---------- the face, and where it may come from ----------
 *
 * The url arrives inside a response body, so the claim that this row asks
 * nothing of anyone outside Instagram cannot rest on what that body holds.
 */
{
  const ok = "https://scontent-lga3-1.cdninstagram.com/v/t51.2885-19/x.jpg?_nc_ht=y";
  check("the measured CDN host is accepted", E.avatarUrl(ok) === ok, String(E.avatarUrl(ok)));
  /* fbcdn.net is Meta's shared CDN and a different registrable domain, and no
   * avatar url measured has ever been on it (21 of 21 on cdninstagram.com,
   * 2026-11-23). The gate names one host so README.md's "the only hosts
   * reached are instagram.com and its own image CDN" is exactly true. */
  check("fbcdn, a different registrable domain, is refused",
    E.avatarUrl("https://scontent.xx.fbcdn.net/v/x.jpg") === null,
    String(E.avatarUrl("https://scontent.xx.fbcdn.net/v/x.jpg")));
  check("and it is the only host on the list",
    E.AVATAR_HOSTS.length === 1 && E.AVATAR_HOSTS[0] === ".cdninstagram.com",
    JSON.stringify(E.AVATAR_HOSTS));
  check("another host is refused",
    E.avatarUrl("https://evil.example/x.jpg") === null);
  check("a host merely containing the CDN's name is refused",
    E.avatarUrl("https://cdninstagram.com.evil.net/x.jpg") === null,
    "the test is on the end of the hostname, not a substring of it");
  check("http is refused", E.avatarUrl("http://scontent.cdninstagram.com/x.jpg") === null);
  check("a javascript url is refused",
    E.avatarUrl("javascript:alert(1)") === null);
  check("a data url is refused", E.avatarUrl("data:image/png;base64,AAA") === null);
  check("a relative path is refused", E.avatarUrl("/x.jpg") === null);
  check("an empty or absent field is refused",
    E.avatarUrl("") === null && E.avatarUrl(null) === null &&
      E.avatarUrl(undefined) === null && E.avatarUrl(7) === null);

  const entry = (username, pic) => ({
    muted: false,
    seen: 0,
    latest_reel_media: 2,
    user: { username, full_name: username, profile_pic_url: pic,
            friendship_status: { is_muting_reel: false } },
  });
  const got = E.storiesFromTray({
    status: "ok",
    tray: [entry("withface", ok), entry("offhost", "https://evil.example/x.jpg"),
           entry("noface", undefined)],
  });
  check("the avatar rides with the story", got[0].avatar === ok, String(got[0].avatar));
  /* An unusable avatar costs a picture. It must never cost the entry: a reader
   * whose CDN host moved would lose the whole row, which is the one outcome a
   * fallback exists to prevent. */
  check("an off-host avatar leaves the entry in the row, with no url",
    got.length === 3 && got[1].username === "offhost" && got[1].avatar === null,
    JSON.stringify(got.map((s) => [s.username, s.avatar])));
  check("a missing avatar leaves the entry in the row too",
    got[2].username === "noface" && got[2].avatar === null);
}

/* ---------- report ---------- */

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  FAIL ${f}`);
  process.exit(1);
}
