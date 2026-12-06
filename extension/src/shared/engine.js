/**
 * The operator engine. Knows nothing app-specific — everything comes from rules/<app>.json.
 *
 * Most operators compile to CSS so they can be injected before first paint: a shortcut
 * visible for 200ms is a shortcut that fired. Only REDIRECT and parts of DISABLE need JS.
 */

const OPS = ["HIDE", "LIMIT", "DEGRADE", "UNCOUNT", "DISABLE", "REDIRECT"];

/**
 * Operators that are not one of the six.
 *
 * Every one of the six removes or delays something the site rendered. ADD does
 * the opposite: it draws a row into the page that Instagram did not send to
 * that feed. Calling it HIDE or LIMIT would be a lie in the one place a reader
 * looks to find out what a control does, so it is named separately and the
 * separation is kept by test/engine.test.js. The rest of the product line still
 * binds it: off by default, in no preset, and it refuses the reader nothing.
 */
const ADDITIVE_OPS = ["ADD"];

/** Every operator a rule pack may declare. */
const ALL_OPS = [...OPS, ...ADDITIVE_OPS];

/** Operators that are pure CSS, and therefore safe to apply at document_start. */
const CSS_OPS = new Set(["HIDE", "LIMIT", "DEGRADE", "UNCOUNT"]);

/**
 * A control applies to a page when it is enabled, its operator is the one asked for,
 * and either it declares no paths or one of them matches. Path regexes are matched
 * against pathname only, so query strings never change whether a control fires.
 */
function controlApplies(control, pathname) {
  if (!control.paths || control.paths.length === 0) return true;
  return control.paths.some((p) => {
    try {
      return new RegExp(p).test(pathname);
    } catch {
      return false; // a malformed rule must never break the page
    }
  });
}

/**
 * Is this control on for this reader?
 *
 * Two ways to be on, and only two. Nearly every control is on because the
 * reader ticked it, and is off until they do. A control carrying `alwaysOn`
 * has no tick to read: it ships on, neither UI draws it a checkbox, and the
 * stored map never holds an entry for it — so a behaviour layer that consulted
 * only that map would skip it forever, which is the defect this exists to
 * prevent.
 *
 * The literal `true` is required. `alwaysOn: "yes"`, or a misspelled
 * neighbouring key read as truthy, would switch a control on permanently with
 * no way for the reader to switch it off; the same reasoning as `stopAutoplay`,
 * where a loose test made one mistyped character pause the video the reader
 * opened on purpose.
 */
function isOn(control, enabled) {
  if (!control) return false;
  if (control.alwaysOn === true) return true;
  return !!(enabled && enabled[control.id]);
}

/** Does the reader get a switch for this control? */
function isToggleable(control) {
  return !(control && control.alwaysOn === true);
}

/**
 * The ids that another on-and-applying control has taken over.
 *
 * One switch, two trays. `hide_stories_tray` removes Instagram's own tray with
 * CSS, and it has to remove the row this extension draws on the feed Instagram
 * never sends a tray to — before the request, not after. A reader who has
 * hidden the tray must not still be paying for one they will never see, so the
 * suppressed control never reaches the behaviour layer at all and `fetchTray`
 * is never called.
 */
function suppressedIds(pack, enabled, pathname) {
  const out = new Set();
  if (!pack || !Array.isArray(pack.controls)) return out;
  for (const control of pack.controls) {
    if (!isOn(control, enabled)) continue;
    if (!controlApplies(control, pathname)) continue;
    for (const id of control.suppresses || []) out.add(id);
  }
  return out;
}

/**
 * The controls acting on this page: on, path-matched, and not suppressed.
 *
 * One definition, so the stylesheet and the behaviour layer cannot disagree
 * about what is running. Three copies of this test is how `usesFeedSetting`
 * came to be read off the wrong object for a release.
 */
function activeControls(pack, enabled, pathname) {
  if (!pack || !Array.isArray(pack.controls)) return [];
  const gone = suppressedIds(pack, enabled, pathname);
  return pack.controls.filter(
    (c) => isOn(c, enabled) && controlApplies(c, pathname) && !gone.has(c.id)
  );
}

function declarationsFor(op) {
  switch (op) {
    case "HIDE":
    case "LIMIT":
    case "UNCOUNT":
      return "display:none !important";
    default:
      return null; // DEGRADE is handled separately — see degradeBlocks
  }
}

/**
 * DEGRADE needs merging rather than appending. Blur and grey are separate controls,
 * but CSS `filter` is a single property: two rules on the same selector would not
 * combine, the later one would simply win. So every enabled degrade control is
 * collected per selector list and emitted as one declaration.
 */
function degradeBlocks(active, settings) {
  const groups = new Map(); // joined selectors -> { blur, grey, ids[] }

  for (const control of active) {
    if (control.op !== "DEGRADE") continue;
    if (!Array.isArray(control.selectors) || !control.selectors.length) continue;

    const key = control.selectors.join(",\n");
    const group = groups.get(key) || { blur: false, grey: false, ids: [] };
    const effects = control.degrade || ["blur", "grey"]; // older packs meant both
    if (effects.includes("blur")) group.blur = true;
    if (effects.includes("grey")) group.grey = true;
    group.ids.push(control.id);
    groups.set(key, group);
  }

  const blurPx = Number.isFinite(settings?.blurPx) ? settings.blurPx : 6;
  const opacity = Number.isFinite(settings?.degradeOpacity) ? settings.degradeOpacity : 0.55;
  const out = [];

  for (const [selectors, group] of groups) {
    const filters = [];
    if (group.grey) filters.push("grayscale(1)");
    if (group.blur) filters.push(`blur(${blurPx}px)`);
    if (!filters.length) continue;

    const decls = [`filter:${filters.join(" ")} !important`];
    // Opacity rides with blur: both are about obscuring. Grey alone only desaturates.
    if (group.blur) decls.push(`opacity:${opacity} !important`);
    out.push(`/* ${group.ids.join(" + ")} */\n${selectors} { ${decls.join(";")} }`);
  }
  return out;
}

/**
 * Compile the enabled controls of one rule pack into a single stylesheet.
 * Returns "" when nothing applies, so callers can skip injection entirely.
 */
function compileCss(pack, enabled, pathname, settings = {}) {
  if (!pack || !Array.isArray(pack.controls)) return "";
  const blocks = [];
  const active = activeControls(pack, enabled, pathname);

  for (const control of active) {
    if (!CSS_OPS.has(control.op)) continue;

    const decl = declarationsFor(control.op);

    if (decl && Array.isArray(control.selectors) && control.selectors.length) {
      blocks.push(`/* ${control.id} */\n${control.selectors.join(",\n")} { ${decl} }`);
    }

    // A count cap is also CSS: hide everything past the Nth sibling. No counters needed.
    //
    // :nth-of-type is the default rather than :nth-child because feeds interleave
    // kinds of child — a shelf, an ad, a row — and :nth-child counts every sibling,
    // so one non-matching element above the list shifts the whole cap. Pass
    // "type":"child" to opt into sibling counting where that is genuinely wanted.
    for (const cap of [].concat(control.nth || [])) {
      if (!cap || !cap.selector || !Number.isFinite(cap.after)) continue;
      const fn = cap.type === "child" ? "nth-child" : "nth-of-type";
      blocks.push(
        `/* ${control.id} cap */\n${cap.selector}:${fn}(n+${cap.after + 1}) { display:none !important }`
      );
    }
  }

  blocks.push(...degradeBlocks(active, settings));

  return blocks.join("\n\n");
}

/**
 * Some surfaces can only be identified by their wording. Instagram's in-feed
 * suggested posts are ordinary articles carrying no distinguishing attribute or
 * link — the only thing marking them is the phrase "Suggested for you" in the
 * header. CSS has no text selector, so these are matched here instead.
 *
 * Only the opening slice of the element's text is considered, so a post whose
 * caption happens to use the phrase is not swept up with the labels.
 */

/**
 * Find the region an element belongs to, without knowing what it is called.
 *
 * Instagram's stories tray is a case where a selector cannot work: the markup is
 * generated classes that change, and every structural guess has been wrong. But the
 * tray is knowable by what it does not contain. Starting from a story link, climb
 * while each parent still holds no excluded element — a feed post — and the highest
 * such ancestor is the tray. It cannot be the feed wrapper, because that holds posts.
 *
 * Returns the element to hide, or null when the climb cannot start safely.
 */
function ancestorToHide(anchor, excludeSelector, maxDepth = 8, root = document.body) {
  if (!anchor || !excludeSelector) return null;
  let node = anchor;
  let best = null;
  for (let depth = 0; depth < maxDepth; depth++) {
    const parent = node.parentElement;
    if (!parent || parent === root || parent === document.documentElement) break;
    let excluded = false;
    try {
      // `matches` as well as `querySelector`: an element is not its own descendant,
      // so without the first check a link inside a post would hide that post.
      excluded = parent.matches(excludeSelector) || !!parent.querySelector(excludeSelector);
    } catch {
      break;
    }
    if (excluded) break; // one step too far: this is the feed, not the tray
    best = parent;
    node = parent;
  }
  return best;
}

/**
 * Some surfaces can only be identified by their wording. Instagram's in-feed
 * suggested posts are ordinary articles carrying no distinguishing attribute or
 * link — the only thing marking them is the phrase "Suggested for you" in the
 * header. CSS has no text selector, so these are matched here instead.
 *
 * Only the opening slice of the element's text is considered, so a post whose
 * caption happens to use the phrase is not swept up with the labels.
 */
function matchesText(text, phrases, headChars = 220) {
  if (!text || !Array.isArray(phrases)) return false;
  const head = text.slice(0, headChars).toLowerCase();
  return phrases.some((p) => p && head.includes(String(p).toLowerCase()));
}

/**
 * Find the label as its own element, wherever it sits.
 *
 * Reading the first N characters of a post assumes the label appears near the
 * top, and on LinkedIn it does not — it is a short element that can sit below a
 * long actor headline, or head a run of suggested posts. Looking for a short
 * element whose whole text is the label finds it by position-independent means,
 * and the length ceiling keeps a long caption that merely uses the word out of it.
 */
function hasLabelElement(root, phrases, maxLabelChars = 48) {
  if (!root || !Array.isArray(phrases) || !phrases.length) return false;
  const wanted = phrases.filter(Boolean).map((p) => String(p).toLowerCase());
  let nodes;
  try {
    nodes = root.querySelectorAll("span, div, p, h1, h2, h3, h4, a, strong, b, button");
  } catch {
    return false;
  }
  // root included: sometimes the container *is* the label. LinkedIn's
  // collapse_posts matches `main button` whose own text is "… more", which a
  // descendant-only search misses the moment that text is not wrapped.
  for (const node of [root, ...nodes]) {
    const text = (node.textContent || "").trim();
    if (!text || text.length > maxLabelChars) continue;
    const lower = text.toLowerCase();
    if (wanted.some((p) => lower === p || lower.startsWith(p) || lower.endsWith(p))) return true;
  }
  return false;
}

/**
 * Find a short element whose whole text matches a pattern.
 *
 * A count cannot be addressed by phrase alone. Instagram's profile header holds
 * "686M followers" and a Follow button reading "Following": matching the word
 * takes the button's label with it. Requiring the digits distinguishes the
 * count from the control that shares its wording.
 *
 * The same length ceiling as hasLabelElement applies, so a caption containing a
 * number and the word is not mistaken for the count.
 */
function hasPatternElement(root, pattern, maxLabelChars = 48) {
  if (!root || !pattern) return false;
  let re;
  try {
    re = new RegExp(pattern, "i");
  } catch {
    return false; // a malformed rule must never break the page
  }
  let nodes;
  try {
    nodes = root.querySelectorAll("span, div, p, h1, h2, h3, h4, a, strong, b, button");
  } catch {
    return false;
  }
  const candidates = [root, ...nodes];
  for (const node of candidates) {
    const text = (node.textContent || "").trim();
    if (!text || text.length > maxLabelChars) continue;
    if (re.test(text)) return true;
  }
  return false;
}

/**
 * Find a band of content by position and composition, with no link to start from.
 *
 * The stories tray has defeated every selector and also the link-anchored climb,
 * because its avatars are buttons that open a modal rather than anchors with an
 * href. But the tray is still the one band that sits above the first post, holds
 * several images, and holds no post. That describes it without naming anything.
 *
 * Returns the outermost element satisfying all three, or null.
 */
function regionBefore(scope, opts = {}) {
  if (!scope) return null;
  const stop = opts.before || "article";
  const contains = opts.contains || "img, canvas";
  const minCount = Number.isFinite(opts.minCount) ? opts.minCount : 3;

  let first;
  try {
    first = scope.querySelector(stop);
  } catch {
    return null;
  }
  if (!first) return null;

  const matches = [];
  for (const el of scope.querySelectorAll("*")) {
    // Must sit entirely before the first post.
    if (!(first.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING)) continue;
    let holdsStop = false;
    let count = 0;
    try {
      holdsStop = el.matches(stop) || !!el.querySelector(stop);
      count = el.querySelectorAll(contains).length;
    } catch {
      continue;
    }
    if (holdsStop || count < minCount) continue;
    matches.push(el);
  }
  if (!matches.length) return null;

  // Outermost: the one no other match contains.
  return matches.find((el) => !matches.some((other) => other !== el && other.contains(el))) || matches[0];
}

/**
 * Find a divider, and everything the feed puts after it.
 *
 * Instagram does not label individual suggested posts — it puts one "Suggested
 * for you" heading in the feed, and everything below is suggested. A per-post
 * matcher cannot see that: the heading sits outside any post, and the posts under
 * it carry no label of their own.
 *
 * Returns the label element and the feed-level elements at or after it.
 */
function elementsFromLabel(scope, phrases, itemSelector, maxLabelChars = 48) {
  if (!scope || !Array.isArray(phrases) || !phrases.length) return null;
  const wanted = phrases.filter(Boolean).map((p) => String(p).toLowerCase());

  let label = null;
  let nodes;
  try {
    nodes = scope.querySelectorAll("span, div, p, h1, h2, h3, h4, strong, b");
  } catch {
    return null;
  }
  for (const node of nodes) {
    const text = (node.textContent || "").trim();
    if (!text || text.length > maxLabelChars) continue;
    const lower = text.toLowerCase();
    if (wanted.some((ph) => lower === ph || lower.startsWith(ph) || lower.endsWith(ph))) {
      label = node;
      break; // the first one is the boundary; later ones are below it anyway
    }
  }
  if (!label) return null;

  let items = [];
  try {
    items = [...scope.querySelectorAll(itemSelector)];
  } catch {}

  // Everything the feed renders at or after the divider, in document order.
  const after = items.filter(
    (el) =>
      el === label ||
      el.contains(label) === false &&
        (label.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  );
  return { label, after };
}

/**
 * Keep only the outermost of a set of matched elements.
 *
 * An item selector that lists several generations of a name matches both a
 * wrapper and its child: 20 YouTube comments measured as 40 items, so a cap of
 * ten showed five. Keeping the outermost gives one node per logical item, and
 * hiding it takes the whole item rather than leaving a shell.
 */
function outermost(elements) {
  const list = [...elements];
  return list.filter((el) => !list.some((other) => other !== el && other.contains(el)));
}

/**
 * Keep only the tightest matches: those containing no other match.
 *
 * A container matched by the text inside it is matched at every level above it
 * too. On LinkedIn's /mynetwork/, three `main section` elements carry "you may
 * know", and the outermost one wraps the whole page — hiding that takes the
 * page with it. The module is the innermost section carrying the label.
 */
function innermost(elements) {
  const list = [...elements];
  return list.filter((el) => !list.some((other) => other !== el && el.contains(other)));
}

/**
 * Which containers a text rule should hide, given every candidate.
 *
 * One definition for the runtime and the validation probe, because the two
 * diverging is how a dead rule reads as a pass.
 *
 * `alreadyHidden` gates the hide, never the selection. Filtering hidden
 * elements out before choosing would drop the inner module from the set on the
 * second pass, leaving an outer section as the only match — and `display:none`
 * does not change `textContent`, so the label is still found on it. The
 * wrapper would then be hidden on the next pass, taking the page with it.
 */
function textHideTargets(candidates, rule, alreadyHidden = () => false) {
  if (!rule) return [];
  const matched = [];
  for (const el of candidates) {
    const labelled =
      (rule.pattern ? hasPatternElement(el, rule.pattern, rule.maxLabelChars) : false) ||
      hasLabelElement(el, rule.contains, rule.maxLabelChars) ||
      (rule.headChars
        ? matchesText(el.textContent || "", rule.contains, rule.headChars)
        : false);
    if (labelled) matched.push(el);
  }
  return innermost(matched).filter((el) => !alreadyHidden(el));
}

/**
 * May the site's loader be sealed for this surface yet?
 *
 * Sealing is how "stop fetching more" is implemented, but on a surface whose
 * *first* batch arrives through that same loader it has to wait. YouTube's
 * comments are not in the page at load: the continuation element is what
 * fetches them. Sealing it before any comment exists means none ever arrive,
 * and the Load more button is left paging an empty list — measured as 0 comment
 * threads against 20 on the same video with the control off.
 *
 * Waiting until a page's worth exists keeps the intent (no endless
 * auto-loading) without suppressing the content itself.
 */
function shouldSealLoader(itemCount, limit) {
  /* An empty surface is never sealed, whatever the limit says. Its first batch
   * arrives through this very loader, so sealing it there does not stop an
   * endless feed — it guarantees the surface stays empty for good. An earlier
   * version returned true for an unusable limit even at zero items, and that
   * is a permanent blank comment section waiting for one bad page size. */
  if (!(itemCount > 0)) return false;
  if (!Number.isFinite(limit) || limit <= 0) return true;
  return itemCount >= limit;
}

/**
 * The element that actually scrolls around this one.
 *
 * Not every site scrolls the document. LinkedIn scrolls `main#workspace`:
 * measured at scrollHeight 24110 against a document height of 1200, so driving
 * `document.scrollingElement` there moves nothing at all. Anything that reads
 * or writes a scroll position has to find the real one first.
 */
function scrollerFor(el, doc = undefined) {
  const d = doc || (typeof document !== "undefined" ? document : null);
  if (!d) return null;
  let node = el;
  while (node && node !== d.body && node !== d.documentElement) {
    let cs;
    try {
      cs = getComputedStyle(node);
    } catch {
      break;
    }
    const scrolls = node.scrollHeight > node.clientHeight + 4;
    if (scrolls && /auto|scroll/.test(cs.overflowY)) return node;
    if (cs.scrollSnapType && cs.scrollSnapType !== "none") return node;
    node = node.parentElement;
  }
  return d.scrollingElement || d.documentElement;
}

/**
 * Hold the reader's place against an element while the page changes under them.
 *
 * Saving and restoring `scrollTop` does not do this. Between a Load more press
 * and the end of the fetch the page is a different height — items under the cap
 * are revealed, the cap re-applies, a virtualised feed unmounts what scrolled
 * past — so the same offset lands somewhere else. Measured on a live watch
 * page with 280px of content removed above the reader: restoring the pixel
 * moved them 312px, anchoring on an element moved them 0.
 *
 * Returns a function that puts the anchor back where it was and reports how far
 * it had drifted. The correction is bounded by the scroll container: if more
 * was removed above than there is room to scroll back into, it goes as far as
 * the top and no further.
 */
function holdPosition(anchor, scroller = undefined) {
  if (!anchor || typeof anchor.getBoundingClientRect !== "function") return () => 0;
  const was = anchor.getBoundingClientRect().top;
  return () => {
    if (anchor.isConnected === false) return 0;
    const drift = anchor.getBoundingClientRect().top - was;
    if (!drift) return 0;
    // The real scroller around the anchor, not the document's: on LinkedIn
    // those are different elements and writing the document's does nothing.
    const sc = scroller || scrollerFor(anchor);
    if (sc) sc.scrollTop += drift;
    return drift;
  };
}

/**
 * Should this media element be paused by the autoplay controls in force?
 *
 * A scope of null means the whole document, which is what Instagram, LinkedIn
 * and Reddit want. YouTube needs a scoped entry: its hover preview must be
 * stopped without pausing the player the reader deliberately opened, and
 * hiding the preview container does not stop it — playback is governed by the
 * play/pause algorithms, not by CSS rendering
 * (https://html.spec.whatwg.org/multipage/media.html#playing-the-media-resource).
 */
function mediaInScope(node, scopes) {
  if (!node || !Array.isArray(scopes) || !scopes.length) return false;
  return scopes.some((s) => {
    if (!s || !s.within) return true;
    try {
      return typeof node.closest === "function" ? !!node.closest(s.within) : false;
    } catch {
      return false; // a malformed selector must never break the page
    }
  });
}

//: How long a gesture vouches for a play, and how far from the media the
//: gesture may have landed. 500ms is an order of magnitude outside YouTube's
//: 32ms hover delay and still wide enough not to punish a deliberate press on a
//: slow machine. A depth of 5 reaches a player's own chrome from the <video>
//: and stops short of the page: unbounded, the climb reaches the body, which
//: contains everything, and claims every gesture.
const GESTURE_WINDOW_MS = 500;
const GESTURE_MAX_DEPTH = 5;
//: How long the behaviour layer waits for the SITE to act on a press before it
//: plays the media itself. Must stay inside GESTURE_WINDOW_MS: the repair's own
//: play event is a play like any other, and past the window no gesture vouches
//: for it. Measured on instagram.com/reels/ with tools/uat/scratch_press.py: the
//: site's own play() lands 9-14ms after a pointerdown it acts on, so this is an
//: order of magnitude of slack and still under a fifth of a second.
const PLAY_REPAIR_MS = 150;

/**
 * May this event stamp the reader's gesture?
 *
 * Only a trusted one. Pages dispatch pointer events of their own — YouTube's
 * hover machinery does — and Instagram, LinkedIn and Reddit all scope
 * no_autoplay document-wide, where the question below is merely "was there a
 * recent gesture". Without this guard one synthetic pointerdown from the site
 * claims every play for the next GESTURE_WINDOW_MS and the control silently
 * does nothing at all.
 */
function isReaderGesture(e) {
  return !!e && e.isTrusted === true;
}

/**
 * Did this press land on the media itself?
 *
 * The repair this answers for must not invent playback: a press on a feed's
 * like button is not a press on the video beside it. Geometry is the test the
 * reader would recognise — they pressed the picture — and it is the only one
 * available, because the site's own play overlay is not in the media's ancestor
 * chain, which is why `playRequested` asks the permissive question document-wide
 * in the first place. A zero-sized box claims nothing: Instagram's "Press to
 * play" overlay measures 0x0 until the reader has pressed once, and a <video>
 * the site has not laid out is under nobody's finger.
 */
function pointInMedia(media, x, y) {
  if (!media || typeof media.getBoundingClientRect !== "function") return false;
  if (typeof x !== "number" || typeof y !== "number") return false;
  let r;
  try {
    r = media.getBoundingClientRect();
  } catch {
    return false;
  }
  if (!r || !(r.width > 0) || !(r.height > 0)) return false;
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

/** Was there any gesture at all, recently? */
function gestureRecent(gesture, nowMs, windowMs = GESTURE_WINDOW_MS) {
  if (!gesture || !gesture.at) return false;
  return nowMs - gesture.at < windowMs;
}

/**
 * Did the reader ask for THIS media to play?
 *
 * A timestamp alone cannot answer that, and reading it as if it could is what
 * let previews through. YouTube's own hover-to-play delays are
 * `kevlar_lockup_hover_delay":32` and `web_imp_hover_delay_ms":100`
 * (test/captures/yt-watch.html), an order of magnitude inside any window wide
 * enough not to punish a deliberate play on a slow machine. So a click on a
 * "Related" chip stamped the clock and the preview that started 32ms into the
 * reader's next hover counted as requested, whatever the scope said.
 *
 * What ties a gesture to a target is the element it landed on. A deliberate play
 * lands inside the box holding the media — YouTube's big play button sits two
 * levels above the <video>, inside #movie_player — while an unrelated chip
 * shares only an ancestor far above it. Hence the bounded climb: unbounded it
 * reaches the body, which contains everything, and claims every gesture again.
 *
 * The climb crosses shadow boundaries, because a press inside a player that
 * keeps its markup in a shadow root is retargeted to the host, and the host is
 * not in the media's parentElement chain.
 *
 * This is the question a SCOPED control asks. `playRequested` is what the
 * behaviour layer calls, because which question to ask is a property of the
 * scope.
 */
function gestureClaims(media, gesture, nowMs, windowMs = GESTURE_WINDOW_MS,
                       maxDepth = GESTURE_MAX_DEPTH) {
  if (!media || !gesture || !gesture.at || !gesture.target) return false;
  if (!(nowMs - gesture.at < windowMs)) return false;
  const target = gesture.target;
  let node = media;
  for (let depth = 0; depth <= maxDepth && node; depth++) {
    if (node === target) return true;
    try {
      if (typeof node.contains === "function" && node.contains(target)) return true;
    } catch {
      return false; // a detached or exotic node must never break playback
    }
    node = node.parentElement || (node.parentNode && node.parentNode.host) || null;
  }
  return false;
}

/**
 * Did the reader ask for this media, under the autoplay scopes in force?
 *
 * How strict the question is belongs to the scope, not to the engine. A SCOPED
 * entry exists to tell one piece of media from another — YouTube's hover
 * preview from the player the reader opened — so it must know the gesture
 * landed on this media, and `gestureClaims` is what makes it about this media.
 *
 * A DOCUMENT-WIDE entry draws no such distinction: every media element is in
 * its scope, so there is no preview-versus-player question to answer, and
 * demanding the gesture land within `GESTURE_MAX_DEPTH` of the <video> refuses
 * the site's own play button. Instagram's "Press to play" overlay —
 * div[role="button"][aria-label="Press to play"] — is not an ancestor of the
 * <video> and does not contain it, so under the strict rule the reader's press
 * was never claimed, the reel was paused again on every press, and a control
 * reading "turn off video autoplay" refused playback outright. This product
 * costs the reader a keystroke; it never refuses.
 *
 * A document-wide entry wins a union, which is the fail-open direction: the
 * worst a permissive claim leaves is media the reader did not ask for playing
 * for a moment, while the strict rule leaves media that cannot be played at
 * all. YouTube ships no document-wide entry, and
 * test/engine.test.js keeps it that way.
 */
function playRequested(media, gesture, nowMs, scopes, windowMs = GESTURE_WINDOW_MS,
                       maxDepth = GESTURE_MAX_DEPTH) {
  const documentWide = Array.isArray(scopes) && scopes.some((s) => s && !s.within);
  if (documentWide) return gestureRecent(gesture, nowMs, windowMs);
  return gestureClaims(media, gesture, nowMs, windowMs, maxDepth);
}

/**
 * Is this element reserved space rather than a piece of furniture?
 *
 * Feeds reserve height inline for content they have not rendered, and that
 * reserved space is what a hidden item leaves behind. An icon wrapper also
 * carries an inline height, and stripping that one breaks the page's chrome, so
 * size is the discriminator: reserved space is hundreds of pixels tall.
 */
function isReservedSpace(el, minPx) {
  if (!el || typeof el.getBoundingClientRect !== "function") return false;
  const floor = Number.isFinite(minPx) ? minPx : 120;
  let box;
  try {
    box = el.getBoundingClientRect();
  } catch {
    return false;
  }
  if (box.height >= floor) return true;
  // A collapsed-but-declared height counts: the reservation may be in the
  // inline style while the box is currently zero.
  const declared = parseFloat((el.style && (el.style.height || el.style.minHeight)) || "");
  return Number.isFinite(declared) && declared >= floor;
}

/**
 * Which items a cap should show, and which it should hide.
 *
 * The invariant that matters: a cap never leaves a surface with nothing
 * visible. If every candidate for the first page is already hidden by
 * something else — another control, or markup the site has not finished
 * rendering — then capping on top of that produces a blank page, which is
 * never what the reader asked for. In that case the cap stands down and shows
 * what it has.
 *
 * `laidOut` decides whether an item currently occupies space; it is passed in
 * so this can be checked without a browser.
 */
function capTargets(all, limit, laidOut, from = 0) {
  const items = [...(all || [])];
  const max = Number.isFinite(limit) && limit > 0 ? limit : items.length;
  const visible = (el) => (typeof laidOut === "function" ? !!laidOut(el) : true);

  /* `from` makes this a page rather than a ceiling: page N shows the items at
   * positions [from, from + max). A ceiling that only grew meant every press
   * left the previous page on screen and the document grew without end, which
   * is the shape the control exists to remove. */
  const start = Number.isFinite(from) && from > 0 ? Math.floor(from) : 0;
  const show = items.slice(start, start + max);
  const hide = [...items.slice(0, start), ...items.slice(start + max)];
  if (!items.length) return { show: [], hide: [], stoodDown: false };

  // Would the reader see anything? If not, hide nothing this pass.
  if (!show.some(visible)) {
    return { show: items, hide: [], stoodDown: true };
  }
  return { show, hide, stoodDown: false };
}

/**
 * A name for one post that survives the site throwing its markup away.
 *
 * Instagram destroys and recreates the article nodes of its feed as the reader
 * scrolls: measured 2026-11-20 over six scroll steps, the three nodes tagged at
 * the top fell to two tagged survivors among twelve articles, while the same
 * five permalinks reappeared at the top when the reader scrolled back up. So a
 * cap ranking posts by node identity re-ranks posts the reader has already
 * read, and hides them the second time they mount — the top of the reader's own
 * feed disappearing.
 *
 * The permalink is the stable name. `from` is tried in order, so the measured
 * best anchor comes first: `a[href]:has(time[datetime])` is the timestamp link,
 * measured at exactly 1 per keyed article and 0 on each of the three ads, by
 * tools/uat/scratch_ig_key.py on the signed-in home feed.
 *
 * Returns null when nothing names this item, and null MUST mean "leave it
 * alone": an ad carries no permalink, and a post whose link has not rendered
 * yet carries none either.
 */
function itemKey(el, spec) {
  if (!el || !spec) return null;
  const froms = [].concat(spec.from || []);
  const attr = spec.attr || "href";
  let re = null;
  if (spec.match) {
    try {
      re = new RegExp(spec.match);
    } catch {
      return null; // a malformed rule must never hide a post
    }
  }
  for (const sel of froms) {
    let node = null;
    try {
      node = typeof el.matches === "function" && el.matches(sel) ? el : el.querySelector(sel);
    } catch {
      continue;
    }
    if (!node) continue;
    let raw = null;
    try {
      raw = node.getAttribute(attr);
    } catch {}
    if (!raw) continue;
    if (!re) {
      const plain = String(raw).trim();
      if (plain) return plain;
      continue;
    }
    // The capture where there is one: `/p/Df-9q2xF9P-/` names the post, while
    // the whole href carries query strings that differ between two sightings of
    // it.
    const m = String(raw).match(re);
    const value = m ? (m[1] !== undefined ? m[1] : m[0]) : null;
    if (value) return value;
  }
  return null;
}

/**
 * Which items a cap shows, when the question is how many distinct posts the
 * reader has been SHOWN rather than how many are mounted.
 *
 * `capTargets` ranks by position in the mounted list, which is right wherever
 * the site keeps what it rendered. On a virtualised feed it is not: Instagram's
 * `main article` is a sliding window of about nine posts, so a limit of ten was
 * never reached — three reps at the shipped default measured 6, 9 and 9 visible
 * with 0 capped while the feed grew past 38,000px — and the same window ranks a
 * post 1st on one pass and 9th on the next.
 *
 * So rank is assigned once per key, in the order the reader first met it, and
 * remembered. A post that unmounts and comes back gets the rank it had, which
 * is what keeps a post the reader scrolled back up to from being hidden under a
 * fresh rank above the limit.
 *
 * An item with no key is shown and consumes no rank. The reader may therefore
 * see a handful of ads past the limit, which is the fail-open direction: the
 * alternative is hiding something this function cannot identify, and on a
 * post whose permalink has not rendered yet that is a post vanishing as it
 * arrives.
 *
 * `memory` is `{ rank }` and is written as well as read — the remembering is
 * the operator, and holding it here is what stops two callers disagreeing about
 * which posts the reader has had.
 */
function capSeenTargets(items, limit, memory = {}, opts = {}) {
  const list = [...(items || [])];
  if (!(memory.rank instanceof Map)) memory.rank = new Map();
  const keyOf = typeof opts.keyOf === "function" ? opts.keyOf : () => null;
  const visible = (el) => (typeof opts.laidOut === "function" ? !!opts.laidOut(el) : true);
  const max = Number.isFinite(limit) && limit > 0 ? limit : Infinity;
  /* The page's first rank. Page N is ranks [from, from + max), and because a
   * rank is assigned once per post and never reassigned, that set is fixed the
   * moment the reader arrives on the page: nothing can pop into it and nothing
   * already on it can be pushed off. What CAN happen is that the site unmounts
   * a member, and then the page shows fewer than `max` posts — which is the
   * cost of the page having a hard end, and what `capSteady: reserve` keeps
   * from collapsing the document. */
  const from = Number.isFinite(opts.from) && opts.from > 0 ? Math.floor(opts.from) : 0;

  const show = [];
  const hide = [];
  //: Every keyed item that is actually here, with its rank, for the fallback
  //: below. An unkeyed item is shown regardless and takes no part in it.
  const here = [];
  let unkeyed = 0;
  for (const el of list) {
    let key = null;
    try {
      key = keyOf(el);
    } catch {
      key = null; // a key function that throws must not blank the feed
    }
    if (!key) {
      unkeyed++;
      show.push(el);
      continue;
    }
    let rank = memory.rank.get(key);
    if (rank === undefined) {
      rank = memory.rank.size;
      memory.rank.set(key, rank);
    }
    here.push({ el, rank });
    (rank >= from && rank < from + max ? show : hide).push(el);
  }

  const ranked = memory.rank.size;
  if (!list.length) return { show: [], hide: [], stoodDown: false, unkeyed: 0, ranked };

  /* The reader's page holds nothing the site still has.
   *
   * Revealing the whole list was the old answer, and with a growing ceiling it
   * was merely wasteful; with a window it fires constantly, because a window
   * that has moved past what is mounted matches nothing. Measured: every
   * arriving post shown and nothing capped at all.
   *
   * So slide back to the first page of what IS here, which is where a reader
   * whose page has expired should land. It is deterministic, it never blanks
   * the feed, and during ordinary paging it never runs — page one's window
   * starts at rank zero, which is the oldest post the reader has met. */
  if (!show.some(visible)) {
    /* Nothing available anywhere means the DOM is mid-swap, not that the page
     * expired: decide nothing rather than hide on no information. */
    const present = here.filter((x) => visible(x.el));
    if (present.length) {
      const byRank = present.sort((a, b) => a.rank - b.rank);
      const take = new Set(
        byRank.slice(0, max === Infinity ? byRank.length : max).map((x) => x.el)
      );
      if (take.size) {
        return {
          show: [...show.filter((el) => !take.has(el)), ...[...take]],
          hide: here.filter((x) => !take.has(x.el)).map((x) => x.el),
          stoodDown: true,
          unkeyed,
          ranked,
        };
      }
    }
    return { show: list, hide: [], stoodDown: true, unkeyed, ranked };
  }
  return { show, hide, stoodDown: false, unkeyed, ranked };
}

/**
 * Which items belong to the batch the reader is on.
 *
 * A batch is one service load: every item first seen in the same pass gets the
 * same id, and the next arrival is the next batch. The reader sits on one batch
 * and presses to move between them, so a page is whatever the site chose to
 * send rather than a number the reader guessed.
 *
 * This replaces a cap with a limit, and the reason is arithmetic rather than
 * taste. Instagram keeps about eight or nine posts mounted; a limit of ten made
 * the page and the mounted set different sets, and every symptom followed from
 * that gap — four posts shown against a limit of ten, the document collapsing
 * from 15,000px to 4,762px with the reader clamped at the bottom, and a refill
 * that removed the cap entirely because a page of ten drawn from nine present
 * posts hides nothing at all.
 *
 * Identity, not position. On a feed that recreates its nodes the batch has to
 * be remembered against the item's own name, or a post that unmounts and comes
 * back joins whichever batch is current and the reader's page changes under
 * them. `memory.batch` is that map and is written here, because the remembering
 * IS the operator.
 *
 * An item with no name is shown, as it is under every other rule here: the
 * alternative is hiding something this function cannot identify, and on a post
 * whose permalink has not rendered yet that is a post vanishing as it arrives.
 */
/** Close a page, so later arrivals start the next one instead of joining it. */
function sealBatch(memory, id) {
  if (!memory || typeof id !== "number" || id < 0) return;
  memory.sealedIds = memory.sealedIds || {};
  memory.sealedIds[id] = true;
}

function batchTargets(items, current, memory = {}, opts = {}) {
  const list = [...(items || [])];
  if (!(memory.batch instanceof Map)) memory.batch = new Map();
  if (typeof memory.next !== "number") memory.next = 0;
  const keyOf = typeof opts.keyOf === "function" ? opts.keyOf : () => null;
  /* What counts as an item the reader could be shown. Availability, not
   * layout: the items of the page being switched TO are the ones this cap hid
   * on the previous pass, so a layout test would call every page empty. */
  const usable = (el) =>
    typeof opts.usable === "function" ? !!opts.usable(el) : true;
  const now = Number.isFinite(current) && current > 0 ? Math.floor(current) : 0;

  const show = [];
  const hide = [];
  const named = [];
  let unkeyed = 0;
  const fresh = [];
  for (const el of list) {
    let key = null;
    try {
      key = keyOf(el);
    } catch {
      key = null; // a key that throws must not hide a post
    }
    if (!key) {
      unkeyed++;
      show.push(el);
      continue;
    }
    named.push({ el, key });
    if (!memory.batch.has(key)) fresh.push(key);
  }

  /* Everything new in this pass joins a batch, and a batch keeps taking
   * arrivals until it holds `floor` of them.
   *
   * One pass per batch alone was faithful to "the size of a service load" and
   * unusable: measured on the live Following feed, the first response was two
   * posts and the next page was one, so the reader got a page of one post and a
   * row of numbers to walk through. The site's unit is the floor of a page, not
   * the whole of it.
   *
   * This is also what `feedPosts` now means — the fewest posts a page may hold,
   * rather than the most. It is the reader's number again, but on the side where
   * it cannot fight the site: a floor can always be met by waiting for the next
   * response, where a ceiling drifted against a mounted window the site owns. */
  if (fresh.length) {
    if (!memory.sizes) memory.sizes = Object.create(null);
    const floor = Number.isFinite(opts.floor) && opts.floor > 0 ? Math.floor(opts.floor) : 1;
    let id = memory.next - 1;
    /* A sealed page takes nothing more, however short it is.
     *
     * The floor alone trapped the reader on the last page: arrivals kept
     * topping it up towards the floor, so the next page never formed and Next
     * had nowhere to go. Measured on the live feed — pointer stuck at 2 across
     * three presses with six posts on a floor of ten. Asking for the next page
     * is the reader saying they are done with this one, so it closes. */
    const sealed = memory.sealedIds || {};
    if (id < 0 || sealed[id] || (memory.sizes[id] || 0) >= floor) {
      id = memory.next++;
      memory.sizes[id] = 0;
    }
    for (const key of fresh) {
      memory.batch.set(key, id);
      memory.sizes[id] = (memory.sizes[id] || 0) + 1;
    }
  }

  for (const { el, key } of named) {
    (memory.batch.get(key) === now ? show : hide).push(el);
  }

  const batches = memory.next;
  if (!list.length) {
    return { show: [], hide: [], batch: now, batches, unkeyed: 0, arrived: 0 };
  }
  /* The reader is on a batch the site no longer has anything from — every post
   * of it unmounted, or they pressed past the end. Showing nothing would blank
   * the feed, so fall back to the newest batch that IS here, which is where
   * they were heading. Deterministic, and it never runs while the batch they
   * are on still has a post in the DOM. */
  /* `show.length` alone was not the test. Reported on YouTube's home feed as a
   * row reading `Previous 1 2 Next page` with nothing under it: the page's items
   * were still in the rank map, so `show` was not empty, but every one of them
   * had gone from the page. A page the reader cannot be shown anything from is
   * the empty page it looks like. */
  const usableHere = show.filter(usable);
  if (!usableHere.length && named.length) {
    const live = named.filter((x) => usable(x.el));
    const pool = live.length ? live : named;
    const ids = [...new Set(pool.map((x) => memory.batch.get(x.key)))].sort(
      (a, b) => a - b
    );
    const landed = ids[ids.length - 1];
    return {
      show: named.filter((x) => memory.batch.get(x.key) === landed).map((x) => x.el),
      hide: named.filter((x) => memory.batch.get(x.key) !== landed).map((x) => x.el),
      landedFrom: now,
      batch: landed,
      batches,
      unkeyed,
      arrived: fresh.length,
      slid: true,
    };
  }
  return { show, hide, batch: now, batches, unkeyed, arrived: fresh.length };
}

/**
 * Which items a divider cut hides, and which it must leave alone.
 *
 * The boundary has to be remembered rather than re-derived. Instagram's
 * "Suggested Posts" heading unmounts once it is scrolled past — measured present
 * at scroll steps 0 and 1 and absent from step 2 on, while the feed went on
 * growing — so a cutter that looks the label up every pass stops cutting at
 * exactly the point where everything arriving is a suggestion.
 *
 * Remembering a position would not survive either: the feed is virtualised, so
 * the fifth `main article` is a different post on every pass. Identity does
 * survive, so each item is recorded as above or below the boundary when it is
 * first classified, and a later arrival is placed against the remembered items
 * still mounted. "Above a remembered cut item" is tried before "below a
 * remembered kept one" so that a followed post remounting as the reader scrolls
 * back up is not swept in.
 *
 * `memory` is `{ seen, kept, cut }` and is written as well as read: the
 * remembering is the operator, and holding it here is what stops a second
 * caller disagreeing about where the boundary was.
 */
function cutTargets(items, label, memory = {}) {
  const list = [...(items || [])];
  if (!memory.kept) memory.kept = new WeakSet();
  if (!memory.cut) memory.cut = new WeakSet();

  const live = label && label.isConnected !== false ? label : null;
  if (live) memory.seen = true;
  if (!memory.seen) return { keep: list, cut: [], boundary: false };

  const before = (a, b) => {
    try {
      return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    } catch {
      return false;
    }
  };
  const knownCut = list.filter((el) => memory.cut.has(el));
  const knownKept = list.filter((el) => memory.kept.has(el));
  const firstCut = knownCut[0] || null;
  const lastKept = knownKept[knownKept.length - 1] || null;

  const out = { keep: [], cut: [], boundary: true };
  for (const el of list) {
    let cut;
    if (memory.kept.has(el)) cut = false;
    else if (memory.cut.has(el)) cut = true;
    else if (live) cut = el === live || el.contains?.(live) === true || !before(el, live);
    else if (firstCut && before(el, firstCut)) cut = false;
    else if (lastKept && before(lastKept, el)) cut = true;
    // Nothing remembered is mounted, so the reader is past the boundary and the
    // only thing that appends there is more of what follows it.
    else cut = !firstCut && !lastKept;
    (cut ? memory.cut : memory.kept).add(el);
    (cut ? out.cut : out.keep).push(el);
  }
  return out;
}

/**
 * How many distinct items a surface has shown the reader, not how many of them
 * are mounted.
 *
 * A virtualised feed's item selector is a sliding window, not a running total:
 * measured on Instagram's home feed, `main article` fell from 13 matches (3,301
 * nodes) to 9 (2,611) as posts above the viewport unmounted while the feed kept
 * growing. Counting live matches, a page size of ten is never reached — the
 * surface never reads as full, the loader is never sealed, and "stop fetching
 * more" stops nothing.
 *
 * `memory` is `{ seen, count }` and is written: an item that has unmounted still
 * counts, because the reader was still given it.
 */
function countSeen(items, memory = {}) {
  if (!memory.seen) memory.seen = new WeakSet();
  if (!Number.isFinite(memory.count)) memory.count = 0;
  for (const el of items || []) {
    if (!el || memory.seen.has(el)) continue;
    memory.seen.add(el);
    memory.count++;
  }
  return memory.count;
}

/** A control's text rules, as a list whether it declares one or several. */
function textHideRules(control) {
  if (!control || !control.textHide) return [];
  return Array.isArray(control.textHide) ? control.textHide : [control.textHide];
}

/**
 * Where a pagination box goes, in order of preference.
 *
 * The box must appear whenever its control is on and the surface is not
 * exhausted — including when the surface has rendered nothing. The first three
 * candidates all need content to exist, so a surface with no items yet produced
 * a box that was built and never attached: no content and no box, and therefore
 * no way to ask for the first batch. The last two do not depend on an item.
 *
 * Returns `{ el, how, mode }`, where `mode` is "after" or "append", or null only
 * when there is no document to attach to at all.
 */
function placementTarget(rule, visible = [], doc = undefined) {
  const d = doc || (typeof document !== "undefined" ? document : null);
  if (!d || !rule) return null;
  const q = (sel) => {
    try {
      return sel ? d.querySelector(sel) : null;
    } catch {
      return null;
    }
  };

  const anchor = q(rule.anchor);
  if (anchor) return { el: anchor, how: "anchor", mode: "after" };

  const last = visible && visible.length ? visible[visible.length - 1] : null;
  if (last && last.parentElement) return { el: last, how: "lastVisible", mode: "after" };

  const item = q(rule.item);
  if (item && item.parentElement) {
    return { el: item.parentElement, how: "itemParent", mode: "after" };
  }

  // The surface's own box, which exists before it holds anything.
  const container = q(rule.container);
  if (container) return { el: container, how: "container", mode: "after" };

  // Last resort, so there is always a box to press. Not `main`: YouTube has none.
  const host = d.body || d.documentElement;
  return host ? { el: host, how: "body", mode: "append" } : null;
}

/* ---------------- the additive row ----------------
 *
 * One control in these packs asks a site for something instead of taking
 * something away, and this is everything about it that can be decided without a
 * network or a DOM. The request itself is in src/content/apply.js, and the
 * honest account of it is in README.md.
 */

/**
 * The same-origin path a rule may be asked to request, or null.
 *
 * The one request this extension makes must stay on the site the reader is
 * already on. A rule pack is an editable file, so "instagram.com only" cannot
 * rest on the endpoint that happens to be written there today: anything
 * carrying a scheme, a host, or a protocol-relative `//host` is refused here
 * and no request is made at all. Relative to the page means same origin, and
 * the content script only ever runs on the four sites.
 */
function sameOriginPath(endpoint) {
  if (typeof endpoint !== "string") return null;
  const path = endpoint.trim();
  if (!path.startsWith("/")) return null; // a host, a scheme, or a relative path
  if (path.startsWith("//")) return null; // protocol-relative: another origin
  // A backslash is a path separator to some url parsers and not to others, and
  // whitespace is stripped before resolution; both are ways to smuggle a host.
  if (/[\\\s]/.test(path)) return null;
  return path;
}

/**
 * The identity of the view the reader is on, for state that must not leak
 * between two views sharing a pathname.
 *
 * A pathname alone was wrong and a whole url was wrong, in opposite directions.
 *
 * Pathname alone: Instagram's two home feeds are `/` and `/?variant=following`,
 * so per-path pagination state was shared between them. The reader scrolled the
 * algorithmic feed, switched to Following, and every post there was ranked
 * against ranks already spent on the other feed — pushing all of them above the
 * limit, which stood the cap down and left the Following feed uncapped for the
 * rest of the visit.
 *
 * The whole url: query strings carry parameters that name no view at all.
 * Keying the stories row on `pathname + search` made `/?variant=following&igsh=…`
 * a page it had never seen and bought a second request, measured on the live
 * feed; keying pagination that way would reset the reader's Load-more presses
 * on any such navigation, which is the loss `pagesByPath` exists to prevent.
 *
 * So the pack names the parameters that distinguish a view, in `viewParams`,
 * and everything else in the query is ignored. Adding the next such site is a
 * line of data in a rule file.
 */
/* How the cap is asked to absorb its own reflow.
 *
 * The cap hides posts after the browser has laid them out, so the document
 * height swings between everything the site has loaded and what the cap shows.
 * Measured while scrolling the Following feed: worst single shrink 10,359px
 * with the cap on against 627px with it off, five to eight times per run, and
 * the reader's offset clamped each time
 * (tools/uat/results/scroll-jank.md).
 *
 *   "off"      what shipped: the height moves and so does the reader
 *   "anchor"   hold an element's position across the pass, so the reader stays
 *              where they were reading and the height change happens around them
 *   "reserve"  keep the document from collapsing below the height the capped
 *              page has already had, so there is nothing to clamp against
 *
 * An unknown value is "off" rather than an error: a settings blob from a newer
 * build must not break the cap on an older one.
 */
const CAP_STEADY = ["off", "anchor", "reserve"];

/* What an absent setting means. Named here and read by the store, so the
 * shipped default and the fallback cannot disagree about "unset".
 *
 * Measured on Instagram's Following feed at 0.26.0 with
 * `tools/uat/scroll_jank.py on 14 <mode>`, two runs each: "off" gave 15 and 13
 * jank events with the offset moving on its own 3 times per run, by up to
 * 707px, and the post under the middle of the viewport changing twice; "anchor"
 * gave 11 and 9, one self-move, and no change of post. "off" does not leave the
 * reader still — it lets the page's own collapse move them. */
const CAP_STEADY_DEFAULT = "anchor";

function capSteady(display) {
  const want = display && display.capSteady;
  //: Absent is the default. Present but unrecognised is "off", so a settings
  //: blob from a newer build cannot switch on viewport movement on an older
  //: one — a garbage value must not be read as consent to move the reader.
  if (want === undefined || want === null) return CAP_STEADY_DEFAULT;
  return CAP_STEADY.includes(want) ? want : "off";
}

function viewKey(pathname, search, params) {
  const path = String(pathname || "");
  const names = Array.isArray(params) ? params.filter((n) => typeof n === "string" && n) : [];
  if (!names.length) return path;
  // `URLSearchParams` does not throw for a string — checked against `%%%`,
  // `%ZZ`, a lone surrogate and `a[]=1`, all of which parse. A declared
  // parameter the site never sends is simply absent, which is the fail-open
  // direction.
  const q = new URLSearchParams(String(search || "").replace(/^\?/, ""));
  /* Sorted so two orderings of `viewParams` in a rule file are one key, and
   * each part encoded so a value cannot forge the delimiters. `get` has already
   * decoded, so a raw `a=x%26b%3Dy` would otherwise join to the same string as
   * a genuine `a=x&b=y` and collide two different views onto one page counter. */
  const parts = [];
  for (const name of [...names].sort()) {
    const value = q.get(name);
    if (value !== null) parts.push(`${encodeURIComponent(name)}=${encodeURIComponent(value)}`);
  }
  return parts.length ? `${path}?${parts.join("&")}` : path;
}

/**
 * Does this page's query carry what a rule needs?
 *
 * `paths` cannot express it. Instagram's chronological feed is `/?variant=following`
 * — the same pathname as the algorithmic feed — and the stories row belongs on
 * exactly one of them: the other already has Instagram's own tray, and a second
 * row beside it is clutter the reader did not ask for.
 */
function queryMatches(search, want) {
  if (!want) return true;
  const [key, value] = String(want).split("=");
  if (!key) return true;
  let params;
  try {
    params = new URLSearchParams(String(search || "").replace(/^\?/, ""));
  } catch {
    return false;
  }
  return value === undefined ? params.has(key) : params.get(key) === value;
}

/**
 * Hosts a face may be fetched from. Instagram's own image CDN, and nothing else.
 *
 * One suffix, because one is what the row uses: every avatar url in the tray
 * payload was on `scontent-*.cdninstagram.com` — 21 of 21 entries on
 * 2026-11-23, and 19 of 19 the round before. `.fbcdn.net` was accepted here
 * too and never exercised; it is a different registrable domain and Meta's
 * shared CDN, and README.md's "the only hosts reached are instagram.com and
 * its own image CDN" was not true of it. An arm nothing uses is an arm nobody
 * checks, so the gate is what the measurement says and the README is exactly
 * that. If Instagram ever moves faces to fbcdn.net the row shows initials —
 * the cost is a photograph, which is the fallback this gate already has, and
 * not an account or a row.
 */
const AVATAR_HOSTS = [".cdninstagram.com"];

/**
 * The avatar url a tray entry names, or null.
 *
 * The url arrives inside a response body, so "nothing is asked of anyone
 * outside Instagram" cannot rest on what that body holds today: a host outside
 * the CDN, a scheme that is not https, or a missing field all return null and
 * the row draws the account's initial instead of a face. An unusable avatar
 * costs a picture. It must never cost the entry, or the row.
 */
function avatarUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let url;
  try {
    url = new URL(raw.trim()); // a relative or malformed url throws
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  /* Suffixes with the dot, so `cdninstagram.com.example.net` is not a match:
   * the test is on the end of the host, and that name does not end in
   * `.cdninstagram.com`. */
  if (!AVATAR_HOSTS.some((suffix) => host.endsWith(suffix))) return null;
  return url.href;
}

/**
 * The stories a tray payload names, or null when it is not the shape measured.
 *
 * null and `[]` are different facts and both mean no row. null is "this is not
 * the payload this code was written against", which is what a changed API or an
 * error body looks like; `[]` is "nobody the reader follows has an unmuted
 * story". Neither may be drawn as a stub.
 *
 * Every rule here was measured on the live endpoint, 2026-11-22, by
 * tools/uat/scratch_ig_tray_fetch.py and scratch_ig_tray_vs_native.py:
 *
 * - Order is `tray`'s own array order. `ranked_position` agrees with it 20/20,
 *   and `ranker_scores.ptap` is present on only 4-5 of 20 entries — an early
 *   sort on it matched the native tray by accident of a stable sort and broke
 *   on the next call.
 * - Unseen is `entry.seen < entry.latest_reel_media`, two unix-second stamps
 *   with `seen` at 0 when never opened. There is no boolean. This reproduced
 *   the native aria-labels 12/12 on two independent loads.
 * - Muted is `entry.muted`, agreeing with `user.friendship_status.is_muting_reel`
 *   and with an independent GET /api/v1/friendships/show/<pk>/.
 *
 * The muted flag is the reader's own constraint, so its absence is treated as a
 * changed shape rather than as a tray of unmuted accounts: a payload that no
 * longer says who is muted cannot be filtered, and showing everyone would be
 * the one outcome the reader ruled out. An entry that carries neither flag while
 * its neighbours do is dropped for the same reason.
 */
function storiesFromTray(payload) {
  if (!payload || typeof payload !== "object") return null;
  if (typeof payload.status === "string" && payload.status !== "ok") return null;
  const tray = payload.tray;
  if (!Array.isArray(tray)) return null;
  if (!tray.length) return [];

  const mutedFlag = (entry) => {
    const own = entry.muted;
    const friendship = entry.user && entry.user.friendship_status;
    const reel = friendship && typeof friendship === "object" ? friendship.is_muting_reel : undefined;
    if (own === true || reel === true) return true;
    if (typeof own === "boolean" || typeof reel === "boolean") return false;
    return null; // unknown: not provably unmuted
  };

  const entries = tray.filter((e) => e && typeof e === "object");
  /* How MANY entries can answer "am I muted", not whether any one can.
   *
   * `some` accepted a payload in which a single entry still carried the flag
   * and nineteen had lost it; the per-entry test below then dropped those
   * nineteen, leaving one name — a row a reader reads as "almost nobody has a
   * story" rather than as the shape having moved. `every` is the other error:
   * one odd entry would throw away a row that is otherwise entirely readable,
   * and an entry that cannot answer is already dropped rather than assumed
   * unmuted, so one of them costs one name and no privacy.
   *
   * Measured, every entry carries it — 20 of 20 on six consecutive calls and
   * 22 of 22 live — so a minority of unanswerable entries is an oddity to drop
   * and a majority is the shape having moved. */
  const answerable = entries.filter((e) => mutedFlag(e) !== null).length;
  if (!answerable || answerable * 2 < entries.length) return null;

  const out = [];
  for (const entry of entries) {
    const user = entry.user;
    if (!user || typeof user !== "object") continue;
    const username = typeof user.username === "string" ? user.username.trim() : "";
    /* The username becomes a path segment and a piece of page text, so the
     * character set Instagram actually issues is required rather than escaped
     * after the fact. An entry outside it is dropped, which costs at worst one
     * name in the row. */
    if (!/^[A-Za-z0-9._]{1,40}$/.test(username)) continue;
    if (mutedFlag(entry) !== false) continue;
    const seen = Number(entry.seen) || 0;
    const latest = Number(entry.latest_reel_media) || 0;
    /* `full_name` is in the payload and is deliberately not carried: the only
     * thing that ever read it was a `title` tooltip the native tray has no
     * equivalent of, and a field nothing renders is a field that drifts. */
    out.push({
      username,
      unseen: latest > seen,
      href: `/stories/${username}/`,
      /* null is a usable answer here, unlike a missing username: the row falls
       * back to the account's initial and still reads. */
      avatar: avatarUrl(user.profile_pic_url),
    });
  }
  return out;
}

/**
 * The outermost box wrapping this element and nothing else of its kind.
 *
 * "Above the first post" has to mean above the post's own container. Inserting
 * directly before the `<article>` puts the row inside the first post's box,
 * where it reads as part of that post and inherits its padding. Climbing while
 * the parent still holds no OTHER match stops at the feed column, which holds
 * them all, so the element returned is the first post's wrapper — or the post
 * itself where the feed has no wrappers.
 */
function soleWrapper(el, kinSelector, maxDepth = 6, root = undefined) {
  if (!el || !kinSelector) return el || null;
  const docEl = typeof document !== "undefined" ? document.documentElement : null;
  let node = el;
  for (let depth = 0; depth < maxDepth; depth++) {
    const parent = node.parentElement;
    if (!parent || parent === root || parent === docEl) break;
    let kin;
    try {
      kin = [...parent.querySelectorAll(kinSelector)];
    } catch {
      break;
    }
    if (kin.some((other) => other !== node && !node.contains(other))) break;
    node = parent;
  }
  return node;
}

/** Controls needing JavaScript on this page, grouped by what the behaviour layer must do. */
function behavioursFor(pack, enabled, pathname) {
  const out = { redirects: [], hostRedirects: [], blockScroll: [], stopAutoplay: [],
                textHides: [], paginations: [], ancestorHides: [],
                labelCuts: [], storiesRows: [], blockHops: [], composeTiles: [] };
  if (!pack || !Array.isArray(pack.controls)) return out;

  for (const control of activeControls(pack, enabled, pathname)) {
    if (control.redirect) out.redirects.push(control.redirect);
    /* A control may declare several text rules. One surface can need two
     * different scopes: Instagram's suggested posts are articles carrying a
     * Follow button, while the "Suggested Posts" heading above them is a bare
     * span outside every article. A single scope cannot express both — widening
     * `within` to spans would let the Follow pattern match the button's own
     * label and hide that instead of the post. */
    for (const rule of textHideRules(control)) {
      out.textHides.push({ id: control.id, ...rule });
    }
    if (control.pagination) {
      /* `usesFeedSetting` sits on the control, not inside `pagination`, and the
       * paginator reads it off the rule it is handed — so it was always
       * undefined and the Feed length and Feed pages settings did nothing at
       * all. Carried across explicitly. */
      out.paginations.push({
        id: control.id,
        usesFeedSetting: !!control.usesFeedSetting,
        ...control.pagination,
      });
    }
    if (control.ancestorHide) out.ancestorHides.push({ id: control.id, ...control.ancestorHide });
    if (control.labelCut) out.labelCuts.push({ id: control.id, ...control.labelCut });
    /* The only control that asks a site for something. The label travels with
     * it because the row is drawn into the page and needs an accessible name,
     * and the one place that name is already written is the control. */
    if (control.storiesRow) {
      out.storiesRows.push({ id: control.id, label: control.label, ...control.storiesRow });
    }
    if (control.hostRedirect) out.hostRedirects.push(control.hostRedirect);
    /* The scopes, not a flag. The swipe guard swallows keys, and the keys it
     * swallows now include the space bar, which advances Reels; a listener that
     * outlives the screen it was wired for would eat space on whatever the
     * reader opened next. Carrying each control's own `paths` lets the guard
     * re-check the screen at the moment the key arrives, rather than trusting
     * the navigation that rebuilt it to have landed first. */
    if (control.blockScroll) out.blockScroll.push({ id: control.id, paths: control.paths });
    /* A list of scopes, not a flag. Pausing every media element on the page is
     * right for Instagram, LinkedIn and Reddit, but YouTube needs a scoped
     * version: its hover preview must be stopped without touching the player
     * the reader deliberately opened. `true` means the whole document. */
    if (control.stopAutoplay) {
      /* Document-wide requires the literal `true`. `within || null` read a
       * missing, empty or misspelled key as "the whole document", so one
       * mistyped character in a rule file paused the video the reader opened on
       * purpose — the outcome the scoping exists to prevent, and one no
       * validator or check could see. Dropping an unusable scope fails open:
       * the worst it leaves is the bug it was meant to fix. */
      const sa = control.stopAutoplay;
      const within =
        sa === true
          ? null
          : typeof sa.within === "string" && sa.within.trim()
            ? sa.within
            : undefined;
      if (within !== undefined && !out.stopAutoplay.some((x) => x.within === within)) {
        out.stopAutoplay.push({ id: control.id, within });
      }
    }
    /* Where a media tile must not carry the reader.
     *
     * Measured on the Following feed 2026-12-04 with
     * `tools/uat/reels_hop.py`: a feed video that is a Reel sits inside
     * `<a href="/reels/<id>/">` wrapping the video and nothing else — anchor
     * box 468x585 against a video box of 468x585 and an article of 470x689 —
     * so pressing play follows the link. The click reached the anchor, the
     * router ran `pushState` to `/reels/<id>/` and two `replaceState`, and the
     * video was STILL paused afterwards: the press neither played the video nor
     * stayed put.
     *
     * Each control carries its own `paths` so the guard can re-check the screen
     * when the click arrives, for the reason recorded on `blockScroll`: this
     * listener outlives the navigation that built it. */
    /* A compose tile in a list the site already draws.
     *
     * Separate from `storiesRow` because it adds ONE item to someone else's
     * list rather than drawing a row: on Home, Instagram's own tray is already
     * there — `div[data-pagelet='story_tray']`, measured at 630x124 with a
     * single `ul` of 13 `li` — and the injected row deliberately does not
     * appear beside it. */
    /* Every place the tile belongs, as a list.
     *
     * It used to be one selector here plus a `compose` flag inside the stories
     * row, which is one capability behind two mechanisms — and once the row
     * joined the Following switch, two different switches. A string is still
     * accepted, because a rule file written either way should work. */
    if (control.composeTile && control.composeTile.before) {
      const before = (Array.isArray(control.composeTile.before)
        ? control.composeTile.before
        : [control.composeTile.before]
      ).filter((s) => typeof s === "string" && s);
      if (before.length) {
        out.composeTiles.push({ id: control.id, paths: control.paths, before });
      }
    }
    if (Array.isArray(control.blockHop) && control.blockHop.length) {
      const into = control.blockHop.filter((p) => typeof p === "string" && p);
      if (into.length) {
        out.blockHops.push({ id: control.id, paths: control.paths, into });
      }
    }
  }
  return out;
}

/**
 * Resolve a same-origin redirect for this url, or null.
 * `$1`..`$9` in `to` are filled from the `from` match.
 *
 * The url — path and query — rather than the pathname alone. Instagram's
 * chronological feed is `/?variant=following`, so a pathname-only match could
 * not express the destination and a pathname-only input could not tell it apart
 * from the algorithmic `/`.
 *
 * `from` is tried against the url and then against the path alone, because a
 * rule anchored at the end of a path — `^/$` is the Instagram home feed — would
 * otherwise stop firing the moment the site hangs `?hl=en` off it.
 *
 * The target is always compared against the whole url, and that is what stops a
 * reload loop. The redirect is performed with location.replace, and Instagram's
 * own navigation back to Home drops the parameter (after its
 * `history.pushState({}, '', '/')` the url is a bare `/`), so this re-fires on
 * every in-app return. Comparing against the path instead would find `/`
 * unequal to `/?variant=following` for ever, and each arrival would reload.
 */
function resolveRedirect(redirects, url) {
  const full = String(url);
  const path = full.split(/[?#]/)[0];
  for (const rule of redirects || []) {
    let re;
    try {
      re = new RegExp(rule.from);
    } catch {
      continue;
    }
    const m = full.match(re) || (path === full ? null : path.match(re));
    if (!m) continue;
    const to = rule.to.replace(/\$(\d)/g, (_, d) => m[Number(d)] ?? "");
    if (to && to !== full) return to;
  }
  return null;
}

/** Which app a hostname belongs to, or null. */
/**
 * May a redirect fire on this host?
 *
 * Only on a host the pack names. Reported 2026-12-05: a link in an Instagram
 * bio goes through `https://l.instagram.com/?u=<destination>`, whose pathname
 * is `/` — exactly what `land_on_following` matches — and the reader was sent
 * to the Following feed instead of where they were going. The shim host ends
 * with `.instagram.com`, so the permissive host match accepted it.
 *
 * Deliberately stricter than `appForHost`, which stays permissive so that the
 * real locale sites — ca.linkedin.com, au.linkedin.com and the rest — keep
 * every control that only removes something. A hide firing in one place too
 * many removes a sidebar; a redirect firing in one place too many destroys a
 * link the reader chose.
 */
function hostAllowsRedirect(pack, hostname) {
  if (!pack || !Array.isArray(pack.matches)) return false;
  const host = String(hostname || "").toLowerCase();
  return pack.matches.some((h) => host === String(h).toLowerCase());
}

function appForHost(packs, hostname) {
  for (const pack of packs) {
    if (pack.matches.some((h) => hostname === h || hostname.endsWith("." + h))) return pack;
  }
  return null;
}

/**
 * Defaults: every control off, then whatever the named preset turns on.
 *
 * A control with no switch is left out of the map rather than written `false`.
 * Writing it would make the stored settings say a thing is off that is running,
 * which is the one state a reader reading their own settings cannot recover
 * from; and a preset is a set of ticks, so a control nobody can tick is not a
 * preset's business.
 */

/**
 * The controls a pack asks to be shown as one switch.
 *
 * A pack may declare `groups: [{ id, label, members: [controlId, ...] }]`.
 * Membership lives on the group rather than on each control, so the whole of
 * one switch can be read in one place — a group whose members are scattered
 * across twenty control definitions is a switch nobody can audit.
 *
 * Returns only groups whose members all exist, because a group naming a control
 * that has been deleted would render a switch that toggles nothing.
 */
function groupsFor(pack) {
  if (!pack || !Array.isArray(pack.groups)) return [];
  const byId = new Map((pack.controls || []).map((c) => [c.id, c]));
  const out = [];
  for (const g of pack.groups) {
    if (!g || typeof g.id !== "string" || typeof g.label !== "string") continue;
    const members = (Array.isArray(g.members) ? g.members : []).filter((id) =>
      byId.has(id)
    );
    if (!members.length) continue;
    out.push({ id: g.id, label: g.label, members });
  }
  return out;
}

/**
 * What the interface should draw, in order, each control exactly once.
 *
 * A group takes the position of its FIRST member, so the order a pack lists its
 * controls in is the order a reader meets them — a group that jumped to the top
 * would reshuffle a list somebody arranged on purpose.
 */
function uiRows(pack) {
  const groups = groupsFor(pack);
  const owner = new Map();
  for (const g of groups) for (const id of g.members) owner.set(id, g);
  const rows = [];
  const drawn = new Set();
  for (const control of pack && pack.controls ? pack.controls : []) {
    const g = owner.get(control.id);
    if (!g) {
      rows.push({ kind: "control", control });
      continue;
    }
    if (drawn.has(g.id)) continue;
    drawn.add(g.id);
    rows.push({
      kind: "group",
      group: g,
      controls: g.members.map((id) => pack.controls.find((c) => c.id === id)),
    });
  }
  return rows;
}

/**
 * Is this group on?
 *
 * ANY member, not all. A reader whose settings have one member on and the rest
 * off — an upgrade from before the group existed, or a preset that covered part
 * of it — must not be shown a switch that says off while something is applying
 * to the page in front of them. Turning the switch on then brings the rest up
 * to it.
 */
function groupOn(group, enabled) {
  const on = enabled || {};
  return (group.members || []).some((id) => on[id] === true);
}

/** Every member set the same way, which is what one switch means. */
function setGroup(group, enabled, on) {
  const out = { ...(enabled || {}) };
  for (const id of group.members || []) out[id] = !!on;
  return out;
}

function presetState(pack, tier) {
  const state = {};
  for (const control of pack.controls) {
    if (!isToggleable(control)) continue;
    state[control.id] = tier && tier !== "none" ? (control.tiers || []).includes(tier) : false;
  }
  /* A group is all of it or none of it.
   *
   * Tiers are declared per control, so a preset naming some members of a group
   * and not others would leave one switch reading on with part of it off — and
   * the reader has no row to see the difference on. Whichever way the members
   * lean, the whole group follows.
   */
  for (const group of groupsFor(pack)) {
    const members = group.members.filter((id) =>
      isToggleable((pack.controls || []).find((c) => c.id === id) || {})
    );
    if (!members.length) continue;
    const any = members.some((id) => state[id]);
    for (const id of members) state[id] = any;
  }
  return state;
}

// Classic script, not an ES module: MV3 content scripts do not support modules.
// The service worker reaches this via importScripts, pages via a <script> tag.
const UTAEngine = {
  OPS,
  ADDITIVE_OPS,
  ALL_OPS,
  sameOriginPath,
  queryMatches,
  viewKey,
  capSteady,
  CAP_STEADY,
  CAP_STEADY_DEFAULT,
  storiesFromTray,
  avatarUrl,
  AVATAR_HOSTS,
  isOn,
  isToggleable,
  suppressedIds,
  activeControls,
  soleWrapper,
  controlApplies,
  compileCss,
  matchesText,
  hasPatternElement,
  hasLabelElement,
  elementsFromLabel,
  ancestorToHide,
  regionBefore,
  outermost,
  innermost,
  textHideTargets,
  shouldSealLoader,
  placementTarget,
  textHideRules,
  holdPosition,
  scrollerFor,
  mediaInScope,
  isReaderGesture,
  pointInMedia,
  gestureRecent,
  gestureClaims,
  playRequested,
  GESTURE_WINDOW_MS,
  GESTURE_MAX_DEPTH,
  PLAY_REPAIR_MS,
  isReservedSpace,
  capTargets,
  itemKey,
  capSeenTargets,
  batchTargets,
  sealBatch,
  cutTargets,
  countSeen,
  behavioursFor,
  resolveRedirect,
  appForHost,
  hostAllowsRedirect,
  presetState,
  groupsFor,
  uiRows,
  groupOn,
  setGroup,
};
if (typeof globalThis !== "undefined") globalThis.UTAEngine = UTAEngine;
