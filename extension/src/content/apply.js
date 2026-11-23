/**
 * Runs at document_start on the four supported sites.
 *
 * Why an async settings read is safe here: the elements we target are built by the
 * page's own JavaScript long after document_start, so the stylesheet only has to be
 * in place before the feed renders, not before this script finishes. The <style>
 * element is attached immediately and filled a moment later, so ordering is fixed
 * even though the content arrives asynchronously.
 */
(() => {
  "use strict";

  const E = globalThis.UTAEngine;
  const S = globalThis.UTAStore;
  if (!E || !S) return; // fail open

  const STYLE_ID = "uta-style";
  let pack = null;
  let settings = null;
  let cleanupBehaviours = [];
  //: How long to let a navigation burst settle before re-wiring the behaviour
  //: layer. YouTube emits pushState then yt-navigate-finish for one navigation.
  const NAV_SETTLE_MS = 120;
  //: Which media `stopAutoplay` has already reported as unclaimed. Outside the
  //: behaviour because `applyBehaviours` tears the behaviours down and rebuilds
  //: them on every settle — at 400, 1200 and 3000ms on a load — and state kept
  //: inside the closure was rebuilt with it. Measured on
  //: youtube.com/watch?v=aircAruvnKk: one <video> fires `play` at 1340, 3002
  //: and 4171ms while YouTube relocates it from #player-wrap to
  //: #player-container-outer, and the per-install copy reported it twice.
  const unclaimedReported = new WeakSet();
  let unclaimedCount = 0;
  const MAX_UNCLAIMED = 4;
  /* The reader's last gesture, and what it landed on.
   *
   * Outside `stopAutoplay` because `applyBehaviours` tears every behaviour down
   * and builds it again for any enabled, display or gate change, and a copy
   * declared inside the install started again at zero. Measured on Reddit with
   * no_autoplay on: a video the reader had deliberately started was paused the
   * moment they toggled an unrelated control, because the fresh install saw
   * playing media and no gesture. That is a refusal, which this product does
   * not do.
   *
   * The target lives here for the same reason the clock does: the question is
   * whether the reader asked for one particular piece of media, and only the
   * element they touched answers it. */
  const gesture = { at: 0, target: null };
  /* Media this install paused, the plays it asked for, and the timers waiting
   * to ask.
   *
   * All three sit beside `gesture` and for its reason: `applyBehaviours` tears
   * the behaviours down and rebuilds them on every settle, and a rebuild
   * between the pause and the reader's press would forget which media the
   * press is owed to — the press would then be answered by nothing, which is
   * the two-press cost this repair exists to remove.
   *
   * `pausedByUs` is what keeps the repair from inventing playback: only media
   * this copy stopped can be restarted by a press. `repairPlays` keeps the
   * repair's own play event out of `playRequested` — under a scoped control the
   * gesture never lands within GESTURE_MAX_DEPTH of the <video>, so the play
   * the repair just asked for would be paused by the handler below. */
  const pausedByUs = new WeakSet();
  const repairPlays = new WeakSet();
  const repairTimers = new Set();

  /* Reloading or updating the extension invalidates this tab's context, but it
   * does not stop this script: the DOM work is plain JavaScript and carries on
   * with the rules and settings it was built with, while every `chrome.*` call
   * throws. The injected stylesheet and the inline hides stay too. The result
   * is a tab that keeps capping a feed using a build that no longer exists and
   * cannot see a settings change — one tab behaving one way and the next
   * another, which is what "half the time something is wrong" looks like after
   * a reload.
   *
   * So an orphaned copy stands down completely and leaves the page alone until
   * it is refreshed. */
  let orphaned = false;
  const contextAlive = () => {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  };
  function standDownIfOrphaned() {
    if (orphaned) return true;
    if (contextAlive()) return false;
    orphaned = true;
    for (const fn of cleanupBehaviours) {
      try {
        fn();
      } catch {}
    }
    cleanupBehaviours = [];
    for (const timer of repairTimers) clearTimeout(timer);
    repairTimers.clear();
    // A stood-down copy that keeps polling keeps calling onNavigate against a
    // build that no longer exists.
    if (urlPoll) {
      clearInterval(urlPoll);
      urlPoll = null;
    }
    try {
      style.textContent = "";
      style.remove();
    } catch {}
    console.warn(
      "[UnTrap for All] the extension was reloaded or updated, so this tab's " +
        "copy has stood down and left the page as it found it. Refresh to apply " +
        "the new build."
    );
    return true;
  }
  //: Paging progress per path, outliving each paginator instance. See the note
  //: beside `pages` for why this cannot live inside the behaviour.
  const pagesByPath = Object.create(null);
  //: Distinct items each surface has shown, per path and rule. Outside the
  //: paginator for the reason `pagesByPath` is: a rebuild would otherwise reset
  //: the tally to the size of the current sliding window.
  const countsByPath = Object.create(null);
  //: What rank each post holds in a keyed cap, per path and rule. Outside the
  //: paginator because a rebuild re-ranks every post from the current sliding
  //: window, so posts the reader had already been shown land above the limit
  //: and are hidden — the top of their own feed going as they toggle anything.
  const capMemoryByPath = Object.create(null);
  //: Where each labelCut rule's boundary is remembered, per path. Outside the
  //: behaviour because the label it was derived from has usually unmounted by
  //: the time a rebuild happens, so a lost boundary cannot be recovered.
  const cutMemoryByPath = Object.create(null);

  /* The palette this extension draws with, which is src/gate/gate.html's and
   * src/options/options.css's. Declared once here because a content script
   * cannot read a stylesheet it does not load, and the two things this
   * extension puts into a page — the Load more button and the stories row —
   * were otherwise going to carry a copy each.
   *
   * Any new value must be justified where it is introduced; none is new. */
  const INK = {
    plate: "#fff",
    ink: "#16242b",
    inkSoft: "#5a6a70",
    rule: "#aeb8b8",
    ruleFine: "#d5dcda",
    signal: "#1c6e8c",
    sans: '"Avenir Next","Segoe UI",system-ui,sans-serif',
  };

  // Attach the (empty) stylesheet synchronously so nothing can be painted above it later.
  const style = document.createElement("style");
  style.id = STYLE_ID;
  (document.head || document.documentElement).appendChild(style);

  function enabledFor() {
    return (settings?.enabled && settings.enabled[pack.app]) || {};
  }

  let lastSentCss = "";

  /**
   * A page's Content-Security-Policy can refuse a <style> element added by a
   * content script — LinkedIn's does, which is why nothing applied there while
   * other sites worked. chrome.scripting.insertCSS from the service worker is
   * not subject to the page policy, so the stylesheet goes through both paths:
   * the local element for speed, the service worker for sites that block it.
   */
  let cssInFlight = null;
  function sendCssToWorker(css) {
    if (css === lastSentCss || css === cssInFlight) return;
    const previous = lastSentCss;
    /* Recorded only once the worker confirms. Committing before the call meant
     * a rejected sendMessage — a terminating service worker answers "could not
     * establish connection" — left the guard believing the stylesheet was
     * injected, so no later paint with the same CSS would retry. On LinkedIn,
     * whose policy is the reason this path exists at all, the page then ran
     * with no stylesheet for its whole life. */
    cssInFlight = css;
    try {
      chrome.runtime
        .sendMessage({ type: "inject-css", css, previous })
        .then(() => {
          lastSentCss = css;
        })
        .catch(() => {})
        .finally(() => {
          if (cssInFlight === css) cssInFlight = null;
        });
    } catch {
      cssInFlight = null;
    }
  }

  function paint() {
    if (standDownIfOrphaned()) return;
    if (!pack || !settings) return;
    try {
      const css = E.compileCss(pack, enabledFor(), location.pathname, settings.display);
      style.textContent = css;
      sendCssToWorker(css);
    } catch (err) {
      style.textContent = ""; // fail open locally
      /* ...and in the worker, which holds its own copy on sites whose policy
       * blocks the local element. Clearing only the local one left the last
       * worker-injected stylesheet applied with nothing able to remove it,
       * which is the opposite of failing open. */
      sendCssToWorker("");
      console.warn("[UnTrap for All] stylesheet compile failed", err);
    }
  }

  /**
   * Autoplay: pause anything that starts playing without you asking.
   *
   * Pausing once is not enough — these players call play() again as soon as a video
   * scrolls into view, which is why the previous one-shot pause appeared to do
   * nothing. Instead every play event is intercepted: if it did not follow a real
   * user gesture within the last moment, it is cancelled. Pressing play yourself
   * still works, because that *is* a gesture.
   */
  function stopAutoplay(scopes) {
    const markGesture = (e) => {
      /* A gesture is the reader's, or it is not a gesture. The page dispatches
       * pointer events of its own, and under a document-wide scope — Instagram,
       * LinkedIn and Reddit — the question is only "was there a recent
       * gesture", so one synthetic pointerdown would claim every play for the
       * next 500ms and the control would do nothing at all. */
      if (!E.isReaderGesture(e)) return;
      gesture.at = Date.now();
      gesture.target = e.target instanceof Node ? e.target : null;
      repairPress(e);
    };
    const gestureOpts = { capture: true, passive: true };
    for (const type of ["pointerdown", "keydown", "touchstart"]) {
      document.addEventListener(type, markGesture, gestureOpts);
    }

    // The scope decision lives in the engine so it can be checked without a page.
    const inScope = (node) => E.mediaInScope(node, scopes);

    /* Media this extension drew, because the reader pressed something of ours,
     * is not the site autoplaying at them.
     *
     * Without this, `no_autoplay` and the stories viewer are mutually
     * exclusive: the gesture that opened the viewer vouches for the first
     * segment and nothing vouches for the ones after it, so every segment from
     * the second on is paused the instant it starts and the chain stops dead.
     * The viewer starts its media muted and only ever at the reader's own
     * press, which is the thing `no_autoplay` is there to require. */
    const drawnByUs = (node) => {
      try {
        return typeof node.closest === "function" && !!node.closest(`[${VIEWER_MARK}]`);
      } catch {
        return false;
      }
    };

    /* One press must play it, and on a reel it took two.
     *
     * Measured on instagram.com/reels/ with tools/uat/scratch_press.py: the
     * reel autoplays at 2772ms, this control pauses it at 2780ms and the site's
     * own play() rejects with AbortError. The reader's first trusted press then
     * produces no play() call at all — the site still believes the reel is
     * playing, so the press is spent on its pause path, which is a no-op on
     * already-paused media and only reveals the "Press to play" overlay, caught
     * in the same run going from 0x0 to 40x40. The second press plays.
     * presses_needed was 2 on every reel measured, with the control off as the
     * negative control: there the first press pauses, which is something the
     * reader asked for.
     *
     * So the press is honoured here. Only media this copy paused, and only
     * media under the pointer: a press elsewhere on the page must not invent
     * playback nobody asked for.
     *
     * Two prices, both the fail-open direction — a moment of unwanted video
     * against a control that cannot be overridden. A press on a button that
     * happens to sit over a stopped video plays it, and so does a drag that
     * starts on one, because a pointerdown is where the gesture is recorded and
     * nothing here waits to see whether it became a drag. */
    const pressPoint = (e) => {
      if (typeof e.clientX === "number" && typeof e.clientY === "number") {
        return [e.clientX, e.clientY];
      }
      const touch = e.touches && e.touches[0];
      return touch ? [touch.clientX, touch.clientY] : null;
    };
    const repairPress = (e) => {
      const point = pressPoint(e);
      if (!point) return; // a key press names no media
      /* The same reach the pause has, and no more: a `play` from inside a
       * shadow root never arrives here — measured in Chrome 157, a
       * non-composed one does not cross the boundary and a composed one is
       * retargeted to the host, which is not an HTMLMediaElement — so media
       * this query cannot see is media the control never paused either. */
      for (const media of document.querySelectorAll("video, audio")) {
        if (!media.paused || !pausedByUs.has(media) || !inScope(media)) continue;
        if (!E.pointInMedia(media, point[0], point[1])) continue;
        const timer = setTimeout(() => {
          repairTimers.delete(timer);
          if (!media.paused) return; // the site acted on the press itself
          repairPlays.add(media);
          try {
            Promise.resolve(media.play()).catch(() => repairPlays.delete(media));
          } catch {
            repairPlays.delete(media);
          }
        }, E.PLAY_REPAIR_MS);
        repairTimers.add(timer);
      }
    };

    /* A scope that never matches is indistinguishable from one that works:
     * both are silent, and both leave `getComputedStyle` reading "none". So
     * "the previews still play" arrives with no address, and the container can
     * only be found by remote-debugging the reader's own experiment arm — which
     * is why this control shipped reasoned rather than measured. Printing the
     * chain of an ungestured play no scope claims turns the next such report
     * into a selector. On a watch page the player the reader opened prints too,
     * because it is also ungestured; whichever chain is not that one is the
     * missing scope. Only a scoped control can have media outside its scope, so
     * the document-wide apps stay silent. */
    const scopedIds = scopes.filter((s) => s && s.within).map((s) => s.id).join(", ");
    /* Keyed on the element, not on the chain it prints: the relocation above
     * gives one element two chains, and a chain-keyed cap would spend two of
     * four slots on the player the reader opened, crowding out the preview the
     * report exists to name. */
    const chainOf = (node) => {
      const parts = [];
      for (let n = node; n && parts.length < 8; n = n.parentElement) {
        parts.push(n.tagName + (n.id ? "#" + n.id : ""));
      }
      return parts.join(" < ");
    };
    const reportUnclaimed = (video) => {
      if (!scopedIds || unclaimedCount >= MAX_UNCLAIMED) return;
      if (unclaimedReported.has(video)) return;
      unclaimedReported.add(video);
      unclaimedCount++;
      console.warn(
        `[UnTrap for All] "${scopedIds}" is on and claimed no part of media that ` +
          `started without a gesture. Container: ${chainOf(video)}`
      );
    };

    /* Scope decides before the gesture does.
     *
     * The other order is how previews got through: any press anywhere — a
     * "Related" chip in the recommended column — opened a window inside which
     * whatever started playing was treated as requested, and YouTube's hover
     * delay is 32ms. Under a scoped control the gesture question is only ever
     * about this media, and `playRequested` asks the question the scope calls
     * for: the target-bound one for a scoped entry, a recent gesture for a
     * document-wide one, whose scope holds every media element and so cannot be
     * told a preview from a player. Asking the strict question document-wide
     * made Instagram's "Press to play" overlay — not an ancestor of the
     * <video> — unable to start a reel at all. */
    const onPlay = (e) => {
      const video = e.target;
      if (!(video instanceof HTMLMediaElement)) return;
      // The play this copy asked for on the reader's behalf. Put to
      // `playRequested` it would be refused under a scoped control, which would
      // pause what the repair had just played.
      if (repairPlays.has(video)) {
        repairPlays.delete(video);
        return;
      }
      if (drawnByUs(video)) return;
      const claimed = E.playRequested(video, gesture, Date.now(), scopes);
      if (!inScope(video)) {
        // Media the reader did start is not a missing scope, so it is not a
        // report: it would crowd out the preview this diagnostic exists to name.
        if (!claimed) reportUnclaimed(video);
        return;
      }
      if (claimed) return; // you asked for this one
      try {
        video.pause();
        // Recorded so the reader's next press on this media is answered.
        pausedByUs.add(video);
      } catch {}
    };
    // Capture on document catches every media element, including ones added later.
    document.addEventListener("play", onPlay, true);

    /* Disarms the next autoplay; it does not pause what is already running.
     *
     * This sweep runs on every install, and an install happens on every
     * settings change, so pausing here reaches media that started long before
     * this copy existed and that no gesture of this copy's lifetime can vouch
     * for. On Reddit that paused the video the reader was watching when they
     * toggled an unrelated control. Only a `play` event this install actually
     * witnesses is acted on. */
    const strip = (video) => {
      if (!inScope(video) || drawnByUs(video)) return;
      try {
        video.autoplay = false;
        video.removeAttribute("autoplay");
      } catch {}
    };
    document.querySelectorAll("video, audio").forEach(strip);
    const obs = new MutationObserver((records) => {
      for (const r of records) {
        for (const node of r.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node instanceof HTMLMediaElement) strip(node);
          node.querySelectorAll?.("video, audio").forEach(strip);
        }
      }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });

    return () => {
      obs.disconnect();
      document.removeEventListener("play", onPlay, true);
      for (const type of ["pointerdown", "keydown", "touchstart"]) {
        document.removeEventListener(type, markGesture, gestureOpts);
      }
      /* An armed repair outlives this teardown otherwise, and fires 150ms later
       * against a control that is gone — the extension starting playback after
       * the reader switched it off. Measured on three reels before this line. */
      for (const timer of repairTimers) clearTimeout(timer);
      repairTimers.clear();
    };
  }

  /** YouTube keeps its own autoplay flag in the player; untick it rather than fight it. */
  function stopAutoplayNext() {
    const click = () => {
      const toggle = document.querySelector(".ytp-autonav-toggle-button[aria-checked='true']");
      if (toggle) toggle.click();
    };
    click();
    const t = setInterval(click, 2000);
    return () => clearInterval(t);
  }

  /**
   * Swipe streams: stop the advance to the next unit.
   *
   * Two earlier attempts failed for opposite reasons. Swallowing wheel events on
   * window killed scrolling across the whole page. Scoping to a list of guessed
   * container names then found nothing on Instagram and did nothing at all.
   *
   * So this looks for the element that actually scrolls — walking up from the
   * video to the first ancestor whose content overflows — and stops that one
   * scrolling, which is what advances these players. No element names involved.
   *
   * This control is path-scoped to the player's own URL, so if the thing that
   * scrolls turns out to be the document, stopping it is the intent rather than
   * a side effect: there is nothing else on that page to scroll.
   */
  function blockScroll(scopes) {
    const touched = [];
    let settleTimers = [];

    const scrollerFor = (el) => E.scrollerFor(el, document);

    const freeze = (node) => {
      if (!node || node.dataset?.utaFrozen) return;
      const prev = { overflow: node.style.overflowY, snap: node.style.scrollSnapType };
      if (node.dataset) node.dataset.utaFrozen = "1";
      node.style.setProperty("overflow-y", "hidden", "important");
      node.style.setProperty("scroll-snap-type", "none", "important");
      touched.push({ node, prev });
    };

    const apply = () => {
      const videos = [...document.querySelectorAll("video")];
      if (!videos.length) {
        // Player not built yet. Freeze the document so the stream cannot be
        // advanced in the gap, and let a later pass narrow it down.
        freeze(document.scrollingElement || document.documentElement);
        return;
      }
      const biggest = videos
        .map((v) => ({ v, area: v.getBoundingClientRect().height * v.getBoundingClientRect().width }))
        .sort((a, b) => b.area - a.area)[0].v;
      freeze(scrollerFor(biggest));
    };

    apply();
    settleTimers = [400, 1200, 3000].map((ms) => setTimeout(apply, ms));

    /* Keys advance these players too, and the space bar is one of them: on
     * Reels it moves to the next unit rather than pausing.
     *
     * The listener is on `window` rather than `document`, and swallows the
     * event outright. Window capture is the first thing on the propagation
     * path, so a handler the page put on the document cannot have run already;
     * and `stopImmediatePropagation` also stops the listeners attached at that
     * same target, which `stopPropagation` would leave to run. A guard that
     * does not stop the advance stops nothing.
     *
     * Still only on the screens the control declares, and never while the
     * reader is typing: swallowing space in a comment box would be a refusal of
     * the plainest kind. The screen is re-checked here because this listener
     * outlives the navigation away from the player — the rebuild waits for the
     * burst to settle — and the event arriving is the only honest moment to ask
     * where the reader is. */
    const navKeys = new Set(["ArrowDown", "ArrowUp", "PageDown", "PageUp", "j", "k", " "]);
    const onDeclaredScreen = () =>
      (scopes || []).some((s) => E.controlApplies(s, location.pathname));
    const keyGuard = (e) => {
      if (!navKeys.has(e.key)) return;
      if (!onDeclaredScreen()) return;
      const t = e.target;
      if (t instanceof Element && t.closest("input, textarea, [contenteditable='true']")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", keyGuard, { capture: true, passive: false });

    return () => {
      settleTimers.forEach(clearTimeout);
      window.removeEventListener("keydown", keyGuard, { capture: true });
      for (const { node, prev } of touched) {
        node.style.overflowY = prev.overflow || "";
        node.style.scrollSnapType = prev.snap || "";
        if (node.dataset) delete node.dataset.utaFrozen;
      }
    };
  }

  /**
   * Hide elements identified by their wording rather than by a selector.
   * Marks matches with an attribute and lets CSS do the hiding, so a single
   * stylesheet rule stays the only thing that changes layout.
   */
  const TEXT_MARK = "data-uta-text-hidden";
  const REGION_MARK = "data-uta-region-hidden";

  /**
   * Several mechanisms hide the same elements for different reasons — a post can
   * be both past the page cap and carrying a Suggested label. Clearing an inline
   * display without checking the others is how raising the cap un-hid suggested
   * posts. A hide is only released when no other reason remains.
   */
  const HIDE_MARKS = [TEXT_MARK, REGION_MARK, "data-uta-capped"];

  function releaseHide(el, mine) {
    el.removeAttribute(mine);
    if (HIDE_MARKS.some((m) => m !== mine && el.hasAttribute(m))) return false;
    el.style.removeProperty("display");
    return true;
  }

  function textHider(rules) {
    // Inline styles are set through the DOM rather than a stylesheet, so a strict
    // style-src policy cannot block this the way it blocks an injected <style>.
    const hide = (el, id) => {
      el.setAttribute(TEXT_MARK, id || "1");
      el.style.setProperty("display", "none", "important");
    };

    const warned = new Set();
    const scan = () => {
      for (const rule of rules) {
        let candidates;
        try {
          candidates = document.querySelectorAll(rule.within);
        } catch {
          continue;
        }
        if (!candidates.length && !warned.has(rule.id)) {
          warned.add(rule.id);
          console.warn(
            `[UnTrap for All] "${rule.id}" is on but matched no containers here. ` +
              `Selector: ${rule.within}`
          );
        }
        /* Selection and the hide gate both live in the engine, which the
         * validation probe uses too, so the two cannot disagree. */
        for (const el of E.textHideTargets(candidates, rule, (x) =>
          x.hasAttribute(TEXT_MARK)
        )) {
          hide(el, rule.id);
        }
      }
    };

    scan();
    let pending = null;
    /* Coalesced to the next animation frame, not a 250ms timer.
     *
     * A MutationObserver callback and a frame callback both run before the
     * browser paints, so a post matched there is never shown. The timer let it
     * paint first: a suggested post appeared for about a quarter of a second
     * and then vanished, and on a feed that appends continuously that is a
     * steady flicker. Reported as posts "quickly being seen for a moment and
     * then removed".
     *
     * A frame is also a tighter budget than 250ms, so the scan is skipped
     * entirely unless an element was actually added — on a feed whose `within`
     * matches hundreds of nodes, scanning every frame regardless would be the
     * wrong trade. */
    const obs = new MutationObserver((records) => {
      if (pending) return;
      let added = false;
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType === 1) {
            added = true;
            break;
          }
        }
        if (added) break;
      }
      if (!added) return;
      pending = requestAnimationFrame(() => {
        pending = null;
        scan();
      });
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });

    return () => {
      obs.disconnect();
      if (pending) cancelAnimationFrame(pending);
      document.querySelectorAll(`[${TEXT_MARK}]`).forEach((el) => releaseHide(el, TEXT_MARK));
    };
  }

  /**
   * Pagination by display cap.
   *
   * An earlier version hid the site's loading sentinel. That works where loading
   * is triggered by observing that element — YouTube and Reddit — but Instagram's
   * Explore grid kept scrolling regardless, because nothing we can hide is what
   * drives its fetch.
   *
   * Capping what is shown needs no knowledge of how the site loads: beyond the
   * current page, items are hidden, so the page stops growing and the scroll
   * ends. The button raises the cap by one page. The site may still fetch in the
   * background, but an endless feed is no longer presented.
   */
  const PAGER_MARK = "data-uta-pager";
  //: Where the paginator records what it decided, for the validation report.
  const PAGER_STATE = "data-uta-pager-state";
  const CAPPED_MARK = "data-uta-capped";
  //: How long a Load-more press waits for the site to answer, and how often it
  //: re-nudges the loader inside that window. 5s with a single nudge was
  //: measured to fail 1 trial in 4; 8s with a nudge every 400ms succeeded 10/10.
  const FETCH_WINDOW_MS = 8000;
  const FETCH_NUDGE_MS = 400;

  function paginator(rules) {
    const sheet = document.createElement("style");
    (document.head || document.documentElement).appendChild(sheet);
    /* How far the reader has paged is kept outside the paginator, because the
     * paginator is rebuilt on every history write — including a `replaceState`
     * that changes only a query string, and `popstate`.
     *
     * Resetting it threw away the reader's work: eight presses on the home
     * feed, click a video, press Back, and the feed collapsed from ~96 items
     * to 12 with the rest re-hidden and the scroll position clamped to a much
     * shorter document. Keyed by path, so a genuinely different page starts at
     * page one. */
    const pageKey = location.pathname;
    pagesByPath[pageKey] = pagesByPath[pageKey] || {};
    const pageStore = pagesByPath[pageKey];
    countsByPath[pageKey] = countsByPath[pageKey] || Object.create(null);
    const countStore = countsByPath[pageKey];
    capMemoryByPath[pageKey] = capMemoryByPath[pageKey] || Object.create(null);
    const capStore = capMemoryByPath[pageKey];
    const pages = {
      get: (id) => pageStore[id] || 1,
      set: (id, n) => {
        pageStore[id] = n;
      },
    };
    const warned = new Set();
    const state = {};
    const publish = () => {
      try {
        document.documentElement.setAttribute(PAGER_STATE, JSON.stringify(state));
      } catch {}
    };

    const items = (rule) => {
      try {
        return E.outermost(document.querySelectorAll(rule.item));
      } catch {
        return [];
      }
    };

    /**
     * How much of the surface the reader has been given.
     *
     * Mounted matches answer that only where the site keeps what it rendered.
     * Where it does not — `cumulative: true` — the count is of distinct items
     * ever seen, because a sliding window never reaches a page size and the
     * surface then never reads as full. The cap still works on what is mounted:
     * an unmounted item has nothing to hide.
     */
    const counted = (rule) => {
      const mounted = items(rule);
      if (!rule.cumulative) return mounted.length;
      countStore[rule.id] = countStore[rule.id] || { seen: new WeakSet(), count: 0 };
      return E.countSeen(mounted, countStore[rule.id]);
    };

    /**
     * The Feed length setting is for feeds. A rule opts in with usesFeedSetting;
     * otherwise its own pageSize wins. Without that, a number tuned for Instagram
     * posts also capped YouTube's related column, and at 1 that looks like the
     * recommendations vanishing rather than being paginated.
     */
    const pageSize = (rule) => {
      const perApp = settings?.display?.feedPosts;
      const fromSettings = perApp && typeof perApp === "object" ? perApp[pack.app] : perApp;
      if (rule.usesFeedSetting && Number.isFinite(fromSettings)) return Math.max(1, fromSettings);
      if (Number.isFinite(rule.pageSize)) return Math.max(1, rule.pageSize);
      return 8;
    };

    /** A ceiling on how many times the feed can be extended in one visit. */
    /* How many times Load more may be pressed.
     *
     * The ceiling is the reader's own "Feed pages" setting wherever it is set,
     * not a per-rule number they cannot see. A rule's `maxPages` is only the
     * fallback. The old arrangement gated this on `usesFeedSetting`, which the
     * paginator never received, so comments and the related column were walled
     * at ten presses with no way to raise it: a reader on a busy video had 140
     * comments loaded, pressed through the ceiling, and the button then
     * vanished leaving 40 of them hidden for good.
     *
     * `pageSize` stays opt-in per rule — how *many* items a page holds is
     * genuinely feed-specific, while the number of pages is a preference. */
    const maxPages = (rule) => {
      const fromSettings = settings?.display?.feedPages;
      const value = Number.isFinite(fromSettings)
        ? fromSettings
        : Number.isFinite(rule.maxPages) ? rule.maxPages : 0;
      return value > 0 ? value : Infinity;
    };

    const fetchingIds = new Set();
    //: Set by this behaviour's cleanup. An open fetch window outlived its
    //: paginator and kept nudging and scrolling the next page the reader opened.
    let torndown = false;

    /**
     * Hide the site's loader so it stops fetching on scroll — except while we are
     * deliberately letting one page through. Without that window the button had
     * nothing to fetch: it walked through the items already loaded and then
     * removed itself, which read as disappearing after a few clicks.
     */
    const sealLoaders = () => {
      if (fetchingIds.size) {
        sheet.textContent = "";
        /* The stylesheet is not the only thing hiding a loader: cropAfter puts
         * an inline display:none on trailing loaders, and nothing released it
         * for the page's lifetime. Left on, the loader has no box, its observer
         * never fires, and the fetch window closes having loaded nothing —
         * Load more would show "Loading…" for the full 5s and add no items.
         * sync() re-crops once the window shuts. */
        document
          .querySelectorAll(`[${CAPPED_MARK}="trailing"]`)
          .forEach((el) => releaseHide(el, CAPPED_MARK));
        return;
      }
      const blocks = rules
        .filter((r) => Array.isArray(r.loader) && r.loader.length)
        // Not before a page's worth has arrived: on comments the loader is also
        // what fetches the first batch.
        .filter((r) =>
          E.shouldSealLoader(counted(r), pageSize(r) * (pages.get(r.id) || 1))
        )
        .map((r) => `${r.loader.join(",\n")} { display:none !important }`);
      sheet.textContent = blocks.join("\n\n");
    };

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    /** Let the site fetch one more page, then seal it again. */
    async function fetchOnePage(rule, want) {
      if (!Array.isArray(rule.loader) || !rule.loader.length) return;
      const before = items(rule).length;
      // Against what the reader has been given, not what is mounted: on a
      // virtualised feed the two differ and the mounted figure never catches up.
      if (counted(rule) >= want) return;
      fetchingIds.add(rule.id);
      sealLoaders();
      /* Wrapped, because `fetching` gates the seal: sealLoaders() clears the
       * stylesheet while it is true and cropAfter() returns early. A throw
       * anywhere below would leave it stuck on for the life of the page, and
       * the feed would then scroll for ever with nothing able to re-seal it. */
      try {

      /* Releasing the loader is not enough, and neither is scrolling to it once.
       *
       * These sites fetch when the loader enters the viewport, so a released
       * but off-screen loader never fires. They also replace that element as
       * they re-render, which leaves the element we scrolled to stale and its
       * replacement below the fold again. Measured on a watch page over
       * repeated trials: releasing alone gained nothing on 1 trial in 4 and
       * timed out at the full window; re-finding and re-scrolling each pass
       * succeeded on 10 of 10, and the related column needed up to 7 nudges
       * over 2.8s to get there. One nudge is a coin toss, which is what "it
       * sometimes just never loads" was.
       *
       * The scroll this does is ours, not the reader's, but restoring it is
       * not this function's job: the caller anchors on an element instead,
       * because by the time the window closes the page is a different height
       * and a pixel offset no longer means the same place. */
      const selector = rule.loader.join(",");

      /* Growth cannot be measured by count alone on a virtualised feed.
       * Instagram unmounts posts above the viewport as it scrolls, so a trial
       * measured the count *falling* by 4 while the fetch was working: the
       * count-only condition then burns the whole window and the press reports
       * nothing loaded. The last item's identity changes when anything is
       * appended, whether or not the total rose. */
      const lastItem = () => {
        const all = items(rule);
        return all.length ? all[all.length - 1] : null;
      };
      const wasLast = lastItem();
      const grewSince = () => items(rule).length > before || lastItem() !== wasLast;

      const deadline = Date.now() + FETCH_WINDOW_MS;
      while (Date.now() < deadline && !grewSince()) {
        // torn down, so stop: the loop outlived its paginator otherwise and
        // went on scrolling whatever page the reader had navigated to.
        if (torndown) break;
        let loader = null;
        try {
          /* The LAST match, not the first. A sentinel sits at the end of a
           * feed, but `querySelector` returns document order — on Reddit the
           * first match was a page-level wrapper above all the content, so the
           * nudge yanked the reader to the top of the page every 400ms for the
           * whole window and fetched nothing. */
          const found = document.querySelectorAll(selector);
          loader = found.length ? found[found.length - 1] : null;
        } catch {}
        if (loader) {
          // The stylesheet is already clear, but a loader cropped inline still
          // carries its own display:none.
          releaseHide(loader, CAPPED_MARK);
          try {
            loader.scrollIntoView({ block: "center" });
          } catch {}
        }
        await sleep(FETCH_NUDGE_MS);
      }

      } finally {
        fetchingIds.delete(rule.id);
        sealLoaders();
      }
    }

    function button(rule) {
      const el = document.createElement("button");
      el.type = "button";
      el.setAttribute(PAGER_MARK, rule.id);
      el.dataset.utaWired = "1";
      el.textContent = rule.label || "Load more";
      el.style.cssText =
        "display:block;margin:16px auto;padding:10px 20px;font:600 14px/1 system-ui,sans-serif;" +
        `color:${INK.ink};background:${INK.plate};border:1px solid ${INK.rule};` +
        "border-radius:2px;cursor:pointer";
      el.addEventListener("click", async () => {
        const next = Math.min((pages.get(rule.id) || 1) + 1, maxPages(rule));
        pages.set(rule.id, next);

        /* Hold the reader's place against an element, not a pixel.
         *
         * Restoring a saved scrollTop moved them: between the press and the
         * end of the fetch the page is a different height — items under the cap
         * are revealed, the cap re-applies, a virtualised feed unmounts what
         * scrolled past — so the same offset lands somewhere else, and if the
         * page shrank the browser clamps it higher. Reported as being thrown up
         * the page when pressing Load more at the bottom.
         *
         * The anchor is the last item they could already see, so it stays
         * exactly where it is and the new items appear below it. */
        const laidOut = (node) =>
          node && node.getClientRects && node.getClientRects().length > 0;
        const seen = items(rule).filter(laidOut);
        const anchor = seen.length ? seen[seen.length - 1] : el;
        const restorePosition = E.holdPosition(anchor);

        el.disabled = true;
        el.textContent = "Loading…";
        await fetchOnePage(rule, pageSize(rule) * next);
        // The paginator may have been replaced while the window was open; the
        // rest of this handler belongs to an instance that no longer exists.
        if (torndown || !el.isConnected) return;
        el.disabled = false;
        /* Back to the plain label whether or not anything arrived. These sites
         * do not always answer — measured at roughly 1 press in 3 on YouTube
         * search — and the button still being there is the affordance to press
         * again. An earlier version said so in words; the label is the wrong
         * place for it. */
        el.textContent = rule.label || "Load more";
        sync();

        // Once layout has settled, put the anchor back where it was.
        requestAnimationFrame(restorePosition);
      });
      return el;
    }

    /**
     * Put the button after the feed container where one is named.
     *
     * Appending it inside the container made it a cell of YouTube's CSS grid, so
     * it laid out as a grid item and was effectively invisible. Placing it after
     * the container keeps it a block in normal flow.
     */
    const place = (rule, el, visible) => {
      // The order of preference, and the guarantee that something is always
      // chosen, live in the engine so they can be checked without a browser.
      const target = E.placementTarget(rule, visible, document);
      if (!target) return;
      if (target.mode === "append") target.el.appendChild(el);
      else target.el.insertAdjacentElement("afterend", el);
    };

    /**
     * Is the button somewhere other than where place() would put it?
     *
     * Asking "does it have a next sibling" was wrong: in normal layout it
     * always does (the loader, the comments, the capped-but-present items), so
     * place() ran on every pass. With an anchor that is a positional no-op,
     * which still queues mutation records, which this behaviour's own observer
     * sees — a ~3 Hz write loop that never settles for as long as the tab is
     * open. Compare against the intended position instead.
     */
    const misplaced = (rule, el, visible) => {
      if (!el.isConnected) return true;
      if (rule.anchor) {
        try {
          const box = document.querySelector(rule.anchor);
          if (box) return box.nextElementSibling !== el;
        } catch {}
      }
      const last = visible[visible.length - 1];
      if (last?.parentElement) return last.nextElementSibling !== el;
      return false;
    };

    /**
     * Crop the loader that trails the button — and nothing else.
     *
     * Two earlier versions were too broad. Hiding every later sibling swallowed
     * the comments on a watch page. Also hiding anything that "looked empty" hid
     * ytd-comments while it was still loading. Only a declared loader goes.
     */
    const cropAfter = (rule, el) => {
      /* Not while a fetch window is open. sync() runs on a 300ms debounce from
       * the observer, so a mutation during the window would put the inline
       * hide straight back on the loader that sealLoaders just released,
       * leaving the rest of the 5s deadline to expire with nothing loaded. The
       * click handler calls sync() after the window shuts, which re-crops. */
      if (fetchingIds.has(rule.id)) return;
      // Nor before a page's worth exists: same reason as sealLoaders. Hiding
      // the comments continuation at load stops comments arriving at all.
      if (!E.shouldSealLoader(counted(rule), pageSize(rule) * (pages.get(rule.id) || 1))) {
        return;
      }
      const loaders = Array.isArray(rule.loader) ? rule.loader.join(",") : "";
      let sib = el.nextElementSibling;
      while (sib) {
        const next = sib.nextElementSibling;
        if (sib.hasAttribute(CAPPED_MARK) || sib.hasAttribute(PAGER_MARK)) {
          sib = next;
          continue;
        }
        // Only a declared loader. The previous "looks empty" rule hid
        // ytd-comments before its comments had loaded — at that moment it has no
        // text and no media — and nothing ever released it.
        let isLoader = false;
        try {
          isLoader = !!loaders && (sib.matches(loaders) || !!sib.querySelector(loaders));
        } catch {}
        if (isLoader) {
          sib.setAttribute(CAPPED_MARK, "trailing");
          sib.style.setProperty("display", "none", "important");
        }
        sib = next;
      }
    };

    const sync = () => {
      if (standDownIfOrphaned()) return;
      sealLoaders();
      for (const rule of rules) {
        const all = items(rule);
        if (!all.length) {
          // Nothing matched: say so once, rather than looking enabled and doing nothing.
          if (!warned.has(rule.id)) {
            warned.add(rule.id);
            console.warn(
              `[UnTrap for All] "${rule.id}" is on but matched no items here. ` +
                `Selector: ${rule.item}`
            );
          }
          /* An empty surface that declares a loader can still fill, and the box
           * is the only way to ask it to — so the box is still offered. Bailing
           * here made `placementTarget`'s container and body fallbacks
           * unreachable from the runtime, which is the whole point of them:
           * comments that had not rendered got no box, and with no box nothing
           * could request the first batch. With no loader there is genuinely
           * nothing to fetch, so there is nothing to offer. */
          const canFill = Array.isArray(rule.loader) && rule.loader.length > 0;
          if (!canFill) continue;
          const existingEmpty = [...document.querySelectorAll(`[${PAGER_MARK}="${rule.id}"]`)];
          let box = existingEmpty[0];
          for (const extra of existingEmpty.slice(1)) extra.remove();
          if (!box || !box.dataset.utaWired) {
            const fresh = button(rule);
            if (box) box.replaceWith(fresh);
            box = fresh;
          }
          if (misplaced(rule, box, [])) place(rule, box, []);
          state[rule.id] = {
            pages: pages.get(rule.id) || 1,
            maxPages: maxPages(rule),
            pageSize: pageSize(rule),
            items: 0,
            given: counted(rule),
            visible: 0,
            limit: pageSize(rule) * (pages.get(rule.id) || 1),
            exhausted: false,
            usesFeedSetting: !!rule.usesFeedSetting,
          };
          continue;
        }
        const limit = pageSize(rule) * (pages.get(rule.id) || 1);

        /* An item occupies a slot only if the reader can actually see it. The
         * marks cover our own JS hides; a stylesheet hide carries no
         * attribute, so layout is the honest test — without it a Short removed
         * by hide_shorts still consumed one of the page's slots.
         *
         * The cap also stands down rather than leaving the surface blank. On a
         * single-page navigation this behaviour is rebuilt while the site is
         * still swapping the DOM, and capping a set that is momentarily all
         * hidden produced an empty page that nothing later recovered. */
        const slotVisible = (el) =>
          !HIDE_MARKS.some((m) => el.hasAttribute(m)) &&
          el.getClientRects().length > 0;

        /* Some feeds rebuild their items as you scroll rather than keeping
         * them. Measured on Instagram: of three article nodes tagged and then
         * scrolled past, none survived — all nine articles afterwards were new
         * elements. Hiding by INDEX against a set that is destroyed and
         * recreated means the decision lands on different posts every pass, so
         * posts appear to swap places and the layout jumps.
         *
         * A `key` is what makes such a feed cappable: rank is assigned to the
         * post rather than to its node, so a post that unmounts and comes back
         * keeps the rank it had. Without one the index cap is all there is, and
         * a rule on a feed that recreates its nodes says `capItems: false`
         * rather than hide by index. */
        const capsItems = rule.capItems !== false;
        const keyed = capsItems && !!rule.key;
        if (keyed) capStore[rule.id] = capStore[rule.id] || {};
        const decision = !capsItems
          ? { show: all, hide: [], stoodDown: false }
          : keyed
            ? E.capSeenTargets(all, limit, capStore[rule.id], {
                keyOf: (el) => E.itemKey(el, rule.key),
                laidOut: slotVisible,
              })
            : E.capTargets(all, limit, slotVisible);
        const { show, hide, stoodDown } = decision;

        for (const el of show) {
          if (el.hasAttribute(CAPPED_MARK)) releaseHide(el, CAPPED_MARK);
        }
        for (const el of hide) {
          if (!el.hasAttribute(CAPPED_MARK)) {
            el.setAttribute(CAPPED_MARK, rule.id);
            el.style.setProperty("display", "none", "important");
          }
        }
        if (stoodDown && !warned.has(rule.id + ":blank")) {
          warned.add(rule.id + ":blank");
          console.warn(
            `[UnTrap for All] "${rule.id}" stood down: capping would have left ` +
              `nothing visible here.`
          );
        }
        const visible = show.filter(slotVisible);

        // No button at the ceiling — the feed ends for this visit. Running out of
        // already-loaded items is not exhaustion when a loader exists, because
        // pressing the button can fetch more.
        const atCeiling = (pages.get(rule.id) || 1) >= maxPages(rule);
        const canFetchMore = Array.isArray(rule.loader) && rule.loader.length > 0;
        const given = counted(rule);
        const exhausted = atCeiling || (given <= limit && !canFetchMore);

        /* A key that names nothing is a cap that cannot bind, and it looks
         * exactly like a working one: every post shown, nothing marked, and the
         * feed scrolling for ever. Only once the surface has handed over more
         * than a page — before that a post whose link has not rendered yet is
         * the ordinary state, and warning there would cry wolf on every load.
         * Said with the selector, so the next report is an address rather than
         * "it still scrolls". */
        if (keyed && decision.ranked === 0 && given > limit &&
            !warned.has(rule.id + ":nokey")) {
          warned.add(rule.id + ":nokey");
          console.warn(
            `[UnTrap for All] "${rule.id}" could not name a single one of ` +
              `${all.length} items, so the cap cannot hold. Key: ` +
              `${[].concat(rule.key.from || []).join(", ")}`
          );
        }

        // Dedupe from the DOM: these feeds re-render by cloning subtrees, which
        // duplicates any button we inserted and leaves the clones untracked.
        const existing = [...document.querySelectorAll(`[${PAGER_MARK}="${rule.id}"]`)];
        let el = existing[0];
        for (const extra of existing.slice(1)) extra.remove();

        /* The decision is recorded where the validation report can read it.
         * A report could say a surface had 140 items and no button, and nothing
         * could distinguish "the cap hit its page ceiling" from "the behaviour
         * never ran" — the two have opposite fixes. */
        state[rule.id] = {
          pages: pages.get(rule.id) || 1,
          maxPages: maxPages(rule),
          pageSize: pageSize(rule),
          items: all.length,
          //: Distinct items ever mounted. Equal to `items` unless the rule is
          //: cumulative, and the pair is how a report tells a feed that
          //: unmounted half of itself from one that never filled.
          given,
          visible: visible.length,
          limit,
          exhausted,
          usesFeedSetting: !!rule.usesFeedSetting,
          capsItems,
          //: Distinct POSTS the cap has ranked, and how many mounted items it
          //: could not name. `given` counts nodes, so on a feed that recreates
          //: them the two diverge, and the pair is what tells a cap that is
          //: holding from one whose key has stopped matching.
          ranked: keyed ? decision.ranked : undefined,
          unkeyed: keyed ? decision.unkeyed : undefined,
        };

        if (exhausted) {
          el?.remove();
          continue;
        }
        if (!el) {
          el = button(rule);
        } else if (!el.dataset.utaWired) {
          const fresh = button(rule);
          el.replaceWith(fresh);
          el = fresh;
        }
        if (misplaced(rule, el, visible)) place(rule, el, visible);
        cropAfter(rule, el);
      }
      publish();
    };

    sync();
    let pending = null;
    const obs = new MutationObserver(() => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        sync();
      }, 300);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });

    return () => {
      torndown = true;
      obs.disconnect();
      if (pending) clearTimeout(pending);
      sheet.remove();
      document.documentElement.removeAttribute(PAGER_STATE);
      document.querySelectorAll(`[${PAGER_MARK}]`).forEach((b) => b.remove());
      document.querySelectorAll(`[${CAPPED_MARK}]`).forEach((el) => releaseHide(el, CAPPED_MARK));
    };
  }

  /**
   * Hide a region identified by structure rather than by a selector. Used where
   * every selector guess has failed because the markup is generated and changing.
   */
  function ancestorHider(rules) {
    const MARK = REGION_MARK;

    const warned = new Set();
    const scan = () => {
      for (const rule of rules) {
        const scope = document.querySelector(rule.root || "main") || document.body;
        let anchors = [];
        try {
          anchors = rule.anchor ? [...document.querySelectorAll(rule.anchor)] : [];
        } catch {}

        // No link to climb from: find the band by position and composition instead.
        if (!anchors.length && rule.region) {
          const band = E.regionBefore(scope, rule.region);
          if (band && !band.hasAttribute(MARK)) {
            band.setAttribute(MARK, rule.id);
            band.style.setProperty("display", "none", "important");
          }
          if (!band && !warned.has(rule.id)) {
            warned.add(rule.id);
            console.warn(`[UnTrap for All] "${rule.id}" found nothing to hide here.`);
          }
          continue;
        }
        if (!anchors.length && !warned.has(rule.id)) {
          warned.add(rule.id);
          console.warn(`[UnTrap for All] "${rule.id}" matched no anchor. Selector: ${rule.anchor}`);
        }
        for (const anchor of anchors) {
          const target = E.ancestorToHide(anchor, rule.stopIfContains, rule.maxDepth, scope);
          if (!target || target.hasAttribute(MARK)) continue;
          target.setAttribute(MARK, rule.id);
          target.style.setProperty("display", "none", "important");
        }
      }
    };

    scan();
    let pending = null;
    const obs = new MutationObserver(() => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        scan();
      }, 300);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });

    return () => {
      obs.disconnect();
      if (pending) clearTimeout(pending);
      document.querySelectorAll(`[${MARK}]`).forEach((el) => releaseHide(el, MARK));
    };
  }

  /**
   * Collapse space these feeds reserve for content that is no longer shown.
   *
   * The feed is virtualised: a container carries an inline height sized for the
   * posts it expects, so hiding posts leaves the reserved height behind as empty
   * scroll. Clearing the inline height on the ancestors of what we kept, and on
   * spacer elements with no visible content, gives the page back its real height.
   */
  const SPACE_MARK = "data-uta-relaxed";
  /* The floor the spacer test needs, and did not have: `MIN_SPACER_PX` was
   * referenced here and declared nowhere, so relaxHeights threw
   * `ReferenceError: MIN_SPACER_PX is not defined` at the spacer loop every
   * time it ran — measured three times on one Instagram load, with 0
   * `data-uta-relaxed` elements on the page. The relaxer has therefore never
   * reclaimed anything, and no check caught it because none exercises that
   * loop against a real inline height.
   *
   * 400px because reserved space for a virtualised feed is hundreds of pixels
   * tall — Instagram's measured 1,594px to 7,493px — while the icon chrome the
   * size test exists to protect is tens. */
  const MIN_SPACER_PX = 400;

  function relaxHeights(root) {
    const scope = root || document.querySelector("main") || document.body;

    // Ancestors of the content we kept, up to the scope.
    const anchors = [...scope.querySelectorAll("article, [data-uta-pager]")];
    for (const anchor of anchors) {
      let node = anchor.parentElement;
      for (let depth = 0; node && node !== scope.parentElement && depth < 10; depth++) {
        const inline = node.style;
        if (inline && (inline.height || inline.minHeight)) {
          node.setAttribute(SPACE_MARK, "1");
          inline.setProperty("height", "auto", "important");
          inline.setProperty("min-height", "0", "important");
        }
        /* Instagram reserves its room below the feed as padding rather than
         * height, and that is what keeps the document tall after the cap has
         * hidden the posts: measured padding-bottom climbing 0 -> 4,800 ->
         * 7,493px with 5,798px of empty space under the Load more button, which
         * the reader scrolls into and which keeps the site fetching. Pinning it
         * flat stopped the growth — scrollHeight held between 6,598 and 7,891px
         * over five scrolls to the bottom against 2,744 -> 18,052 before.
         *
         * Only a reserved-space-sized pad is touched, so ordinary padding on a
         * container that happens to hold an article is left alone. */
        if (inline && parseFloat(inline.paddingBottom) >= MIN_SPACER_PX) {
          node.setAttribute(SPACE_MARK, "1");
          /* Kept so the teardown can put it back. `removeProperty` would not:
           * the override and the site's own value are the same declaration, so
           * dropping it leaves 0 rather than the 1,600px that was there, and a
           * reader switching the control off would get a feed with its spacing
           * gone. */
          if (node.dataset && node.dataset.utaPadWas === undefined) {
            node.dataset.utaPadWas = inline.paddingBottom;
          }
          inline.setProperty("padding-bottom", "0", "important");
        }
        node = node.parentElement;
      }
    }

    /* Spacer elements: an inline height, nothing visible inside, and big
     * enough to be reserved space rather than a piece of furniture.
     *
     * The size test is the important one. Without it this stripped icon
     * chrome: a watch page carries hundreds of `<svg style="height:100%">` and
     * `<span style="height:24px">` wrappers, which hold no text and no article
     * or image, so every one of them was given `height:auto !important`.
     * Reserved space for a virtualised feed is hundreds of pixels tall; an
     * icon is not. */
    for (const el of scope.querySelectorAll('[style*="height"]')) {
      if (el.hasAttribute(SPACE_MARK)) continue;
      if (el.querySelector("article, img, video, canvas, svg, iframe, [data-uta-pager]")) continue;
      if (el.matches("svg, iframe, img, video, canvas")) continue;
      if ((el.textContent || "").trim().length > 0) continue;
      if (!E.isReservedSpace(el, MIN_SPACER_PX)) continue;
      el.setAttribute(SPACE_MARK, "1");
      el.style.setProperty("height", "auto", "important");
      el.style.setProperty("min-height", "0", "important");
    }
  }

  function spaceRelaxer() {
    relaxHeights();
    let pending = null;
    const obs = new MutationObserver(() => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        relaxHeights();
      }, 350);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true,
      attributeFilter: ["style"] });
    return () => {
      obs.disconnect();
      if (pending) clearTimeout(pending);
      document.querySelectorAll(`[${SPACE_MARK}]`).forEach((el) => {
        el.removeAttribute(SPACE_MARK);
        el.style.removeProperty("height");
        el.style.removeProperty("min-height");
        if (el.dataset && el.dataset.utaPadWas !== undefined) {
          el.style.setProperty("padding-bottom", el.dataset.utaPadWas);
          delete el.dataset.utaPadWas;
        } else {
          el.style.removeProperty("padding-bottom");
        }
      });
    };
  }

  /**
   * Cut a feed at a divider.
   *
   * Where one label marks a boundary and everything the feed renders at or
   * after it is of the same kind, there is no per-item label to match. The
   * divider and the items below it are hidden.
   *
   * The boundary is remembered rather than looked up afresh each pass: the
   * label unmounts once the reader scrolls past it, and a cut that re-derives
   * its boundary then finds nothing and silently stops working. E.cutTargets
   * carries that rule and the memory lives outside the behaviour, so a rebuild
   * does not throw away a boundary that can no longer be observed.
   *
   * Prefer `textHide` where each item carries its own label. Instagram's
   * suggested posts do: cutting them from a heading above the run hid 35 of 37
   * articles, followed posts included.
   */
  function labelCutter(rules) {
    const key = location.pathname;
    cutMemoryByPath[key] = cutMemoryByPath[key] || Object.create(null);
    const memories = cutMemoryByPath[key];
    const warned = new Set();

    const scan = () => {
      for (const rule of rules) {
        const scope = document.querySelector(rule.scope || "main") || document.body;
        const memory = (memories[rule.id] = memories[rule.id] || { seen: false });
        const found = E.elementsFromLabel(scope, rule.contains, rule.item, rule.maxLabelChars);
        let all = [];
        try {
          all = E.outermost(scope.querySelectorAll(rule.item));
        } catch {}
        /* One node per item, and the classification in the engine: the cut has
         * to agree with itself across passes, and an inner-plus-wrapper pair
         * would be classified on both sides of the same boundary. */
        const { cut, boundary } = E.cutTargets(all, found && found.label, memory);
        if (!boundary) {
          if (!warned.has(rule.id)) {
            warned.add(rule.id);
            console.warn(`[UnTrap for All] "${rule.id}" found no divider here.`);
          }
          continue;
        }
        const targets = found && found.label ? [found.label, ...cut] : cut;
        for (const el of targets) {
          if (el.hasAttribute(TEXT_MARK)) continue;
          el.setAttribute(TEXT_MARK, rule.id);
          el.style.setProperty("display", "none", "important");
        }
      }
    };

    scan();
    let pending = null;
    const obs = new MutationObserver(() => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        scan();
      }, 300);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });

    return () => {
      obs.disconnect();
      if (pending) clearTimeout(pending);
      document.querySelectorAll(`[${TEXT_MARK}]`).forEach((el) => releaseHide(el, TEXT_MARK));
    };
  }

  /* ---------------- the stories row ----------------
   *
   * The one place this extension asks a site for something. Everything else
   * here removes or delays what the site already sent.
   *
   * Why a request at all: Instagram's Following feed is never sent the tray.
   * Measured with every control off — `/?variant=following` renders no
   * `story_tray` element, no story button and no `reels_tray` payload in any
   * script tag, while `/` renders all three — so there is nothing local to
   * render from and nothing to scrape. The tray's avatars are buttons opening a
   * modal, so `a[href^='/stories/']` matches 0 on both feeds; a story is
   * reachable only by url, and `/stories/<username>/` renders the viewer.
   *
   * What is asked for, and of whom: GET /api/v1/feed/reels_tray/ on the origin
   * the reader is already on, with the reader's own cookie jar, which is the
   * same request Instagram's web app makes for itself on the other feed. No
   * third party is contacted, nothing is stored, and nothing is reported
   * anywhere. The claim this replaces is rewritten in README.md.
   */

  /* One request per page, per rule, and never a second one after a failure.
   *
   * Held outside the behaviour for the reason `pagesByPath` is: `applyBehaviours`
   * tears every behaviour down and rebuilds it on each navigation settle —
   * three times on a real load — so a cache inside the closure would be one
   * request per rebuild. The document is the scope that bounds it: a real
   * navigation is a new document and a new content script.
   *
   * Keyed by rule id and NOT by the url. The query decides whether the row
   * belongs on this view, which `queryMatches` has already settled before this
   * map is read; it says nothing about the answer, since the tray is the
   * reader's own stories list and is the same on either feed. Keyed by
   * `pathname + search`, an in-app navigation that changed one parameter was a
   * view this page had never seen, and "one request per page load" became one
   * per parameter — measured on the live feed, where a pushState to
   * `/?variant=following&igsh=…` bought a second request. */
  const trayByRule = Object.create(null);
  /* The viewer outlives the row, for the same reason the tray answer does:
   * `applyBehaviours` tears every behaviour down and rebuilds it on each
   * navigation settle, and Instagram's own feed was measured pushState-ing a
   * parameter onto the url while the reader sits there. A viewer owned by the
   * behaviour would close itself mid-story, and the gallery responses it has
   * already fetched would be paid for again. The document is the scope that
   * bounds it. */
  const viewerByRule = Object.create(null);
  const STORIES_MARK = "data-uta-stories";
  const STORIES_ITEM = "data-uta-story";
  const STORIES_STATE = "data-uta-stories-state";
  const STORY_AVATAR = "data-uta-avatar";
  const STORY_NAME = "data-uta-story-name";
  const VIEWER_MARK = "data-uta-viewer";
  const VIEWER_STATE = "data-uta-viewer-state";
  const VIEWER_SEG = "data-uta-seg";
  const VIEWER_STAGE = "data-uta-stage";
  const VIEWER_BTN = "data-uta-viewer-btn";
  const VIEWER_LEFT = "data-uta-viewer-left";
  //: Both clocks are the engine's, so a check reads the shipped number rather
  //: than a copy of it.
  const VIEWER_TIMEOUT_MS = E.STORY_TIMEOUT_MS;
  const SEEN_DWELL_MS = E.STORY_SEEN_DWELL_MS;
  //: How long the one request is given. Measured at 319-461 ms over six
  //: consecutive calls (tools/uat/scratch_ig_tray_stability.py), so this is an
  //: order of magnitude of slack. Past it the reader gets no row, rather than a
  //: fetch left pending for the life of the page.
  const STORIES_TIMEOUT_MS = 8000;

  /** The csrf token Instagram's own web app sends. Readable: it is not httpOnly. */
  function csrfToken() {
    const m = String(document.cookie || "").match(/(?:^|;\s*)csrftoken=([^;]*)/);
    return m ? m[1] : "";
  }

  /**
   * Ask once, and answer with the stories or with null.
   *
   * Fail open in both directions the product needs: loudly in the console, so a
   * reader who wonders why there is no row can find out, and silently in the
   * page, so a failure is an absent row rather than a broken feed or an error
   * the reader has to dismiss. Every arm returns null — a non-200, an
   * unparseable body, a shape this code was not written against, a timeout, a
   * rate limit — and null is drawn as nothing at all.
   *
   * Header ablation measured all three headers to be optional today (the
   * session cookie is what authenticates), and they are sent anyway: they are
   * what Instagram's own web app sends, and `x-ig-app-id` is the one most
   * likely to become mandatory.
   */
  function fetchTray(rule) {
    const path = E.sameOriginPath(rule.endpoint);
    if (!path) {
      console.warn(
        `[UnTrap for All] "${rule.id}" names the endpoint ${String(rule.endpoint)}, ` +
          "which is not a same-origin path. No request was made and no row is shown."
      );
      return Promise.resolve(null);
    }
    const headers = { "x-requested-with": "XMLHttpRequest" };
    if (rule.appId) headers["x-ig-app-id"] = String(rule.appId);
    const token = csrfToken();
    if (token) headers["x-csrftoken"] = token;

    let abort = null;
    let timer = null;
    try {
      abort = new AbortController();
      timer = setTimeout(() => abort.abort(), STORIES_TIMEOUT_MS);
    } catch {}

    return Promise.resolve()
      .then(() =>
        fetch(path, {
          method: "GET",
          credentials: "include",
          headers,
          cache: "no-store",
          signal: abort ? abort.signal : undefined,
        })
      )
      .then((res) => {
        if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : "no response"}`);
        return res.json();
      })
      .then((payload) => {
        const stories = E.storiesFromTray(payload);
        /* null is not an empty tray. It means the payload is not the one this
         * was measured against, and guessing at a changed shape is how a row
         * half-renders or shows a muted account. */
        if (stories === null) {
          throw new Error("the response is not the tray shape this was measured against");
        }
        return stories;
      })
      .catch((err) => {
        console.warn(
          `[UnTrap for All] "${rule.id}" could not read the stories tray, so no row ` +
            "is shown. Nothing was retried.",
          err
        );
        return null;
      })
      .then((value) => {
        if (timer) clearTimeout(timer);
        return value;
      });
  }

  /* ---------------- the chained viewer ----------------
   *
   * Clicking an avatar plays the story on the feed, and chains to the next
   * account the way Instagram's own viewer does. Every cheaper route was
   * measured and is dead: /stories/<user>/ and /stories/<user>/<media_id>/ both
   * land on an interstitial, a pushState to either moves the url and renders no
   * viewer, and a trusted click on an anchor this extension injected is a full
   * page load, because Instagram only intercepts clicks on its own anchors.
   *
   * So the media is fetched the way the native viewer fetches it, and drawn
   * here. The two doc_ids live in rules/instagram.json because they rotate.
   *
   * Everything in here falls back to that same dead-but-working route:
   * /stories/<username>/ reaches the story, interstitial and all, and a reader
   * who cannot see a story because our viewer broke is the one outcome this
   * feature is not allowed to produce.
   */

  /** The fb_dtsg token, which the gallery query will not answer without. */
  let dtsgCache;
  function dtsgToken() {
    if (dtsgCache !== undefined) return dtsgCache;
    const pattern = /"DTSGInitialData",\s*\[\],\s*\{"token":"([^"]+)"/;
    let found = "";
    /* The script elements first. The token lives in one of them, and
     * serialising the whole document to find it costs about a megabyte of
     * string on a signed-in feed. The full serialisation stays as the fallback
     * for a page that moves it into an attribute. */
    for (const script of document.querySelectorAll("script")) {
      const m = pattern.exec(script.textContent || "");
      if (m) {
        found = m[1];
        break;
      }
    }
    if (!found) {
      const m = pattern.exec(document.documentElement.innerHTML || "");
      if (m) found = m[1];
    }
    dtsgCache = found;
    return found;
  }

  /* The viewer's only navigation, behind one name.
   *
   * `location.assign` cannot be intercepted: measured on Chrome 157, it is a
   * non-configurable own property of the Location instance, `defineProperty`
   * throws TypeError and a plain assignment silently does not take. A test page
   * therefore cannot observe the fail-open navigation without being navigated
   * away mid-suite, and this is the most important behaviour in the feature.
   * The destination is recorded on the document either way, so a live check can
   * read where the reader was sent. Production sets no hook. */
  function leaveFor(path) {
    try {
      document.documentElement.setAttribute(VIEWER_LEFT, path);
    } catch {}
    const hook = globalThis.UTA_LEAVE_HOOK;
    if (typeof hook === "function") {
      hook(path);
      return;
    }
    location.assign(path);
  }

  /**
   * One account's story media, or null.
   *
   * null is the only failure signal the caller needs, because every failure has
   * the same answer: send the reader to Instagram's own story page. The arms
   * that return it were each measured as an HTTP 200 (tools/uat/
   * scratch_gql_ablate.py, scratch_gql_min.py) — a rotted doc_id answers with
   * `errors` and no `data`, a missing required variable answers with a reel
   * whose `items` is empty, and a missing fb_dtsg answers error 1357004 — so
   * the status code is not what decides this. `E.storiesFromReel` does.
   */
  function fetchReel(rule, cfg, pk) {
    const token = dtsgToken();
    if (!token) {
      return Promise.resolve({ reel: null, why: "the page carries no fb_dtsg token" });
    }
    const vars = { reel_ids_arr: [String(pk)] };
    /* Measured required: without it the server returns
     * missing_required_variable_value and a reel with no items at all. It is
     * named in the rule file beside the doc_id because the two rotate
     * together. */
    if (cfg.providerVar) vars[cfg.providerVar] = true;
    const form = new URLSearchParams({
      doc_id: cfg.galleryDocId,
      variables: JSON.stringify(vars),
      fb_dtsg: token,
      server_timestamps: "true",
      fb_api_caller_class: "RelayModern",
      __a: "1",
      __comet_req: "7",
    });
    if (cfg.galleryName) form.set("fb_api_req_friendly_name", cfg.galleryName);

    const headers = {
      "content-type": "application/x-www-form-urlencoded",
      "x-requested-with": "XMLHttpRequest",
    };
    if (rule.appId) headers["x-ig-app-id"] = String(rule.appId);
    const csrf = csrfToken();
    if (csrf) headers["x-csrftoken"] = csrf;
    if (cfg.galleryName) headers["x-fb-friendly-name"] = cfg.galleryName;

    let abort = null;
    let timer = null;
    try {
      abort = new AbortController();
      timer = setTimeout(() => abort.abort(), VIEWER_TIMEOUT_MS);
    } catch {}

    return Promise.resolve()
      .then(() =>
        fetch(cfg.graphql, {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          headers,
          body: form.toString(),
          signal: abort ? abort.signal : undefined,
        })
      )
      .then((res) => {
        if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : "no response"}`);
        return res.json();
      })
      .then((payload) => {
        const reel = E.storiesFromReel(payload, Math.floor(Date.now() / 1000));
        if (!reel) {
          throw new Error(
            "the response is not the shape this was measured against — the doc_id may " +
              "have rotated"
          );
        }
        return { reel, why: "" };
      })
      .catch((err) => ({ reel: null, why: String((err && err.message) || err) }))
      .then((out) => {
        if (timer) clearTimeout(timer);
        return out;
      });
  }

  /**
   * Tell Instagram a segment was seen. The only write this extension makes.
   *
   * Its own switch, its own control, and silent on failure: a write that fails
   * must not interrupt viewing, and there is nothing the reader could do about
   * it if it were reported. The variables are the ones the native viewer sends,
   * captured verbatim from its traffic (tools/uat/gql_capture.json).
   */
  function postSeen(rule, cfg, reelId, segment) {
    const token = dtsgToken();
    if (!token || !cfg.seenDocId) return Promise.resolve(false);
    const form = new URLSearchParams({
      doc_id: cfg.seenDocId,
      variables: JSON.stringify({
        reelId: String(reelId),
        reelMediaId: String(segment.mediaPk),
        reelMediaOwnerId: String(reelId),
        reelMediaTakenAt: Number(segment.takenAt) || 0,
        viewSeenAt: Math.floor(Date.now() / 1000),
      }),
      fb_dtsg: token,
      server_timestamps: "true",
      fb_api_caller_class: "RelayModern",
      __a: "1",
      __comet_req: "7",
    });
    if (cfg.seenName) form.set("fb_api_req_friendly_name", cfg.seenName);
    const headers = {
      "content-type": "application/x-www-form-urlencoded",
      "x-requested-with": "XMLHttpRequest",
    };
    if (rule.appId) headers["x-ig-app-id"] = String(rule.appId);
    const csrf = csrfToken();
    if (csrf) headers["x-csrftoken"] = csrf;
    if (cfg.seenName) headers["x-fb-friendly-name"] = cfg.seenName;
    return Promise.resolve()
      .then(() =>
        fetch(cfg.graphql, {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          headers,
          body: form.toString(),
        })
      )
      .then((res) => !!(res && res.ok))
      .catch(() => false);
  }

  /**
   * The viewer itself: one per rule, opened at an index in the row.
   *
   * The chain is the row's own order, which is the tray's array order, which is
   * the order Instagram's own viewer uses. Muted accounts are not in it because
   * they are not in the row — the filter is in `E.storiesFromTray`, upstream of
   * both, so there is no second place for it to disagree.
   */
  function chainedViewer(rule, cfg, stories) {
    /* An account with no usable pk cannot be fetched, so it is not a link in
     * the chain. Its own avatar still navigates. */
    const chain = stories.filter((s) => s.pk);
    const reels = new Map();
    const written = new Set();
    const api = { open: null, close: null, destroy: null, canOpen: null };

    let overlay = null;
    let parts = null;
    let at = -1;
    let seg = 0;
    let reel = null;
    let advanceTimer = null;
    let seenTimer = null;
    let failTimer = null;
    let remaining = 0;
    let startedAt = 0;
    let paused = false;
    let muted = true;
    let warned = false;
    let dead = false;
    let opener = null;

    const stamp = (state, extra) => {
      if (dead) return;
      const story = at >= 0 ? chain[at] : null;
      try {
        document.documentElement.setAttribute(
          VIEWER_STATE,
          JSON.stringify({
            rule: rule.id,
            state,
            user: at,
            username: story ? story.username : "",
            seg,
            segs: reel ? reel.segments.length : 0,
            muted,
            paused,
            wrote: written.size,
            seenWrite: !!(cfg.seenWrite && cfg.seenDocId),
            ...extra,
          })
        );
      } catch {}
    };

    const clearTimers = () => {
      if (advanceTimer) clearTimeout(advanceTimer);
      if (seenTimer) clearTimeout(seenTimer);
      if (failTimer) clearTimeout(failTimer);
      advanceTimer = seenTimer = failTimer = null;
    };

    /* The one path out of here that is not "the reader closed it". Says why
     * once per page — a chain that breaks on every account must not fill the
     * console — then leaves for the route that has always worked. */
    const bail = (username, why) => {
      if (!warned) {
        warned = true;
        console.warn(
          `[UnTrap for All] "${rule.id}" could not play this story in the feed ` +
            `(${why}). Opening Instagram's own story page instead.`
        );
      }
      stamp("left", { why });
      const target = username ? `/stories/${username}/` : "/";
      close({ keepState: true });
      leaveFor(target);
    };

    function close(opts) {
      clearTimers();
      if (overlay) {
        overlay.remove();
        overlay = null;
        parts = null;
      }
      document.removeEventListener("keydown", onKey, true);
      reel = null;
      at = -1;
      seg = 0;
      paused = false;
      if (!(opts && opts.keepState)) stamp("closed");
      /* Back to the avatar that opened it. A dialog that returns focus to the
       * top of the document costs a keyboard reader their place in the row. */
      if (opener && opener.isConnected) {
        try {
          opener.focus();
        } catch {}
      }
      opener = null;
    }

    function onKey(ev) {
      if (!overlay || dead) return;
      const key = ev.key;
      if (key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        close();
        return;
      }
      if (key === "ArrowRight") {
        ev.preventDefault();
        ev.stopPropagation();
        advance();
        return;
      }
      if (key === "ArrowLeft") {
        ev.preventDefault();
        ev.stopPropagation();
        back();
        return;
      }
      if (key === " " || key === "Spacebar") {
        /* Space advances Reels on Instagram. While this dialog is open the key
         * belongs to it, and the press must not reach the page underneath. */
        ev.preventDefault();
        ev.stopPropagation();
        setPaused(!paused);
      }
    }

    const button = (label, onClick, wide, mark) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      //: Named so a check can press the control the reader presses, rather
      //: than calling the function behind it and proving nothing about it.
      if (mark) b.setAttribute(VIEWER_BTN, mark);
      b.style.cssText =
        `appearance:none;background:transparent;border:1px solid ${INK.rule};` +
        `color:${INK.plate};font:400 ${wide ? "11.5" : "13"}px/1 ${INK.sans};` +
        `padding:5px ${wide ? "8" : "7"}px;cursor:pointer;border-radius:2px`;
      b.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        onClick();
      });
      return b;
    };

    /** The shell, built once per opening and thrown away on close. */
    function mount() {
      overlay = document.createElement("div");
      overlay.setAttribute(VIEWER_MARK, rule.id);
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", rule.heading || "Stories");
      overlay.tabIndex = -1;
      overlay.style.cssText =
        `position:fixed;inset:0;z-index:2147483646;background:${INK.ink};` +
        `display:flex;align-items:center;justify-content:center;` +
        `font:400 13px/1.4 ${INK.sans};color:${INK.plate}`;

      const panel = document.createElement("div");
      panel.style.cssText =
        "position:relative;display:flex;flex-direction:column;gap:7px;" +
        "width:min(94vw,414px);max-height:94vh";

      const bars = document.createElement("div");
      bars.style.cssText = "display:flex;gap:3px;height:3px";

      const head = document.createElement("div");
      head.style.cssText = "display:flex;align-items:center;gap:7px";
      const who = document.createElement("span");
      who.style.cssText = `font:600 13px/1 ${INK.sans};flex:1;overflow:hidden;` +
        "text-overflow:ellipsis;white-space:nowrap";
      const pauseBtn = button("Pause", () => setPaused(!paused), true, "pause");
      const soundBtn = button("Unmute", () => setMuted(!muted), true, "sound");
      const closeBtn = button("Close", () => close(), false, "close");
      closeBtn.setAttribute("aria-label", "Close");
      head.append(who, pauseBtn, soundBtn, closeBtn);

      const stage = document.createElement("div");
      stage.setAttribute(VIEWER_STAGE, "");
      stage.style.cssText =
        `position:relative;background:${INK.ink};border:1px solid ${INK.rule};` +
        "aspect-ratio:9/16;max-height:78vh;overflow:hidden;cursor:pointer;" +
        "display:flex;align-items:center;justify-content:center";
      // Tap to advance, which is how the native viewer behaves.
      stage.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        advance();
      });

      const note = document.createElement("p");
      note.style.cssText =
        `margin:0;text-align:center;font:400 12px/1.4 ${INK.sans};color:${INK.ruleFine}`;

      const nav = document.createElement("div");
      nav.style.cssText = "display:flex;gap:6px;justify-content:center";
      nav.append(button("Back", () => back(), true, "back"),
                 button("Next", () => advance(), true, "next"));

      panel.append(bars, head, stage, nav, note);
      overlay.appendChild(panel);
      (document.body || document.documentElement).appendChild(overlay);
      document.addEventListener("keydown", onKey, true);
      parts = { panel, bars, who, stage, note, pauseBtn, soundBtn };
      try {
        overlay.focus();
      } catch {}
    }

    function setMuted(next) {
      muted = !!next;
      if (parts) {
        parts.soundBtn.textContent = muted ? "Unmute" : "Mute";
        const media = parts.stage.querySelector("video");
        if (media) media.muted = muted;
      }
      stamp("playing");
    }

    function setPaused(next) {
      paused = !!next;
      if (parts) parts.pauseBtn.textContent = paused ? "Play" : "Pause";
      const media = parts && parts.stage.querySelector("video");
      if (paused) {
        if (advanceTimer) {
          clearTimeout(advanceTimer);
          advanceTimer = null;
          remaining = Math.max(0, remaining - (Date.now() - startedAt));
        }
        if (seenTimer) {
          clearTimeout(seenTimer);
          seenTimer = null;
        }
        if (media) media.pause();
      } else {
        if (media) media.play().catch(() => {});
        if (remaining > 0) runClock(remaining);
      }
      stamp(paused ? "paused" : "playing");
    }

    function runClock(ms) {
      if (advanceTimer) clearTimeout(advanceTimer);
      remaining = ms;
      startedAt = Date.now();
      advanceTimer = setTimeout(() => {
        advanceTimer = null;
        advance();
      }, ms);
    }

    /* The seen write, armed only by a segment that has actually rendered.
     *
     * Three gates, and all three are the reader's: the switch is on, the
     * segment drew something, and it was still on screen a moment later. A
     * story skipped past before it rendered never reaches the timer, and a
     * segment already written is never written twice. */
    function armSeen(segment) {
      if (!cfg.seenWrite || !cfg.seenDocId) return;
      if (!reel || !reel.reelId || !segment.mediaPk) return;
      if (written.has(segment.mediaPk)) return;
      const wasAt = at;
      const wasSeg = seg;
      if (seenTimer) clearTimeout(seenTimer);
      seenTimer = setTimeout(() => {
        seenTimer = null;
        if (dead || !overlay) return;
        if (at !== wasAt || seg !== wasSeg) return; // the reader moved on
        if (written.has(segment.mediaPk)) return;
        written.add(segment.mediaPk);
        const reelId = reel.reelId;
        postSeen(rule, cfg, reelId, segment).then((ok) => {
          if (!ok) stamp("playing", { seenFailed: true });
          else stamp("playing");
        });
      }, SEEN_DWELL_MS);
    }

    /** One segment on the stage, with the clock started only once it shows. */
    function show(index) {
      if (!overlay || !reel) return;
      const story = chain[at];
      const segment = reel.segments[index];
      if (!segment) {
        advance();
        return;
      }
      seg = index;
      clearTimers();
      paused = false;
      remaining = 0;
      parts.pauseBtn.textContent = "Pause";
      parts.who.textContent = story.username;
      parts.note.textContent = "";
      parts.stage.textContent = "";

      // Segment indicators: done, current, to come.
      parts.bars.textContent = "";
      reel.segments.forEach((_, i) => {
        const bar = document.createElement("span");
        bar.setAttribute(VIEWER_SEG, i < index ? "done" : i === index ? "current" : "todo");
        bar.style.cssText =
          `flex:1;height:3px;background:${i <= index ? INK.plate : INK.inkSoft}`;
        parts.bars.appendChild(bar);
      });

      let shown = false;
      const onShown = () => {
        if (shown || dead) return;
        shown = true;
        if (failTimer) {
          clearTimeout(failTimer);
          failTimer = null;
        }
        stamp("playing");
        runClock(segment.ms);
        armSeen(segment);
      };

      if (segment.kind === "video") {
        const video = document.createElement("video");
        /* Muted, always, and the reader unmutes. The premise of this extension
         * is that media does not start making noise at you. */
        video.muted = muted;
        video.autoplay = true;
        video.playsInline = true;
        video.setAttribute("playsinline", "");
        video.preload = "auto";
        if (segment.poster) video.poster = segment.poster;
        video.style.cssText = "width:100%;height:100%;object-fit:contain;display:block";
        video.addEventListener("loadeddata", onShown);
        video.addEventListener("playing", onShown);
        video.addEventListener("ended", () => advance());
        // An expired story's url 404s, and a 404 here is the black screen.
        video.addEventListener("error", () =>
          bail(story.username, "the video would not load")
        );
        video.src = segment.url;
        parts.stage.appendChild(video);
        video.play().catch(() => {});
      } else {
        const img = document.createElement("img");
        img.alt = segment.alt || `Story by ${story.username}`;
        img.style.cssText = "width:100%;height:100%;object-fit:contain;display:block";
        img.addEventListener("load", onShown);
        img.addEventListener("error", () =>
          bail(story.username, "the photo would not load")
        );
        img.src = segment.url;
        parts.stage.appendChild(img);
      }

      failTimer = setTimeout(() => {
        failTimer = null;
        if (!shown) bail(story.username, "the media did not start in time");
      }, VIEWER_TIMEOUT_MS);
      stamp("loading");
    }

    function advance() {
      if (!overlay) return;
      if (reel && seg + 1 < reel.segments.length) {
        show(seg + 1);
        return;
      }
      // The chain: the next account in the row's order, as the native viewer does.
      openUser(at + 1);
    }

    function back() {
      if (!overlay) return;
      if (reel && seg > 0) {
        show(seg - 1);
        return;
      }
      if (at > 0) {
        openUser(at - 1);
        return;
      }
      show(0);
    }

    function openUser(index) {
      if (!overlay || dead) return;
      if (index < 0 || index >= chain.length) {
        // The end of the chain is the end of the viewing, not a wrap-around.
        close();
        return;
      }
      at = index;
      seg = 0;
      reel = null;
      clearTimers();
      const story = chain[index];
      parts.who.textContent = story.username;
      parts.bars.textContent = "";
      parts.stage.textContent = "";
      parts.note.textContent = "Loading…";
      stamp("loading");

      if (!reels.has(story.pk)) reels.set(story.pk, fetchReel(rule, cfg, story.pk));
      const want = story.pk;
      reels.get(story.pk).then(({ reel: got, why }) => {
        if (dead || !overlay) return;
        if (at !== index || chain[at].pk !== want) return; // the reader moved on
        if (!got) {
          bail(story.username, why || "the story could not be read");
          return;
        }
        reel = got;
        parts.note.textContent = "";
        show(0);
      });
    }

    /* Orphan and adopt, which is how "the behaviour rebuilt" is told apart from
     * "the reader switched the control off". Both arrive here as a teardown.
     * The rebuild re-adopts within the same turn, so the timer never fires; a
     * switch-off never re-adopts, and the viewer closes. Without this the only
     * two options are a viewer that shuts mid-story on a pushState, or one that
     * keeps playing after the control is off. */
    let orphanTimer = null;
    api.orphan = () => {
      if (orphanTimer) clearTimeout(orphanTimer);
      orphanTimer = setTimeout(() => {
        orphanTimer = null;
        api.destroy();
      }, 0);
    };
    api.adopt = () => {
      if (orphanTimer) clearTimeout(orphanTimer);
      orphanTimer = null;
      return !dead;
    };
    api.isOpen = () => !!overlay;
    api.canOpen = () => chain.length > 0;
    api.open = (story, trigger) => {
      const index = chain.indexOf(story);
      if (dead || index < 0) return false;
      opener = trigger || null;
      if (!overlay) mount();
      openUser(index);
      return true;
    };
    api.close = () => close();
    api.destroy = () => {
      dead = true;
      if (orphanTimer) clearTimeout(orphanTimer);
      orphanTimer = null;
      close({ keepState: true });
      try {
        document.documentElement.removeAttribute(VIEWER_STATE);
      } catch {}
    };
    return api;
  }

  /**
   * One avatar in the row: a ring, a picture, and the name beneath it.
   *
   * The fallback is layered rather than scripted. The initial sits in the ring
   * and the picture is drawn on top of it, so an avatar that 404s, a reader with
   * images off and a payload with no `profile_pic_url` all leave a letter and a
   * name rather than a hole — with no error handler having to fire. The `onerror`
   * below only removes the broken element, which is a tidy-up, not the fallback.
   *
   * The ring is not the accessible name. A screen reader cannot read a border,
   * so "new story" stays in the `aria-label` exactly as it was when this row was
   * type, and the picture is `alt=""` because the name is already beside it.
   */
  function storyAvatar(story, viewer) {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.setAttribute(STORIES_ITEM, story.unseen ? "unseen" : "seen");
    link.href = story.href;
    if (story.name) link.title = story.name;
    link.setAttribute(
      "aria-label",
      story.unseen ? `${story.username}, new story` : story.username
    );
    link.style.cssText =
      "display:flex;flex-direction:column;align-items:center;gap:4px;width:68px;" +
      "text-decoration:none;cursor:pointer";

    const ring = document.createElement("span");
    ring.setAttribute(STORY_AVATAR, story.avatar ? "ok" : "none");
    ring.style.cssText =
      "position:relative;display:block;width:54px;height:54px;border-radius:50%;" +
      `box-sizing:border-box;padding:2px;overflow:hidden;background:${INK.plate};` +
      `border:2px solid ${story.unseen ? INK.signal : INK.ruleFine}`;

    const initial = document.createElement("span");
    initial.setAttribute("aria-hidden", "true");
    initial.textContent = (story.username[0] || "?").toUpperCase();
    initial.style.cssText =
      "position:absolute;inset:2px;border-radius:50%;display:flex;" +
      `align-items:center;justify-content:center;background:${INK.ruleFine};` +
      `color:${INK.inkSoft};font:600 19px/1 ${INK.sans}`;
    ring.appendChild(initial);

    if (story.avatar) {
      const img = document.createElement("img");
      img.alt = "";
      img.src = story.avatar;
      img.width = 50;
      img.height = 50;
      img.loading = "lazy";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      img.style.cssText =
        "position:absolute;inset:2px;width:50px;height:50px;border-radius:50%;" +
        "object-fit:cover;display:block";
      img.addEventListener("error", () => {
        img.remove();
        ring.setAttribute(STORY_AVATAR, "failed");
      });
      ring.appendChild(img);
    }

    const name = document.createElement("span");
    name.setAttribute(STORY_NAME, "");
    name.textContent = story.username;
    name.style.cssText =
      `max-width:68px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;` +
      `font:${story.unseen ? "600" : "400"} 11px/1.2 ${INK.sans};` +
      `color:${story.unseen ? INK.ink : INK.inkSoft}`;

    link.append(ring, name);
    /* The click is intercepted only when the viewer can actually open. With no
     * viewer — a rotted doc_id, an entry with no reel id — the anchor is left
     * exactly as it was, and the reader lands on /stories/<username>/. Modified
     * and middle clicks are left alone too: a reader asking for a new tab is
     * asking the browser, not us. */
    if (viewer && story.pk) {
      link.addEventListener("click", (ev) => {
        if (ev.defaultPrevented || ev.button !== 0) return;
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
        if (!viewer.open(story, link)) return;
        ev.preventDefault();
      });
    }
    item.appendChild(link);
    return item;
  }

  /**
   * Draw the row, and put it above the first post.
   *
   * The node is built detached and attached in one insertion, so there is no
   * state in which the reader sees half a row.
   */
  function storiesRow(rules) {
    let torndown = false;
    const stamp = {};
    //: Which viewers this build of the row adopted, so the teardown can orphan
    //: exactly those and no others.
    const adopted = new Set();
    /**
     * The viewer for a rule, or null when the rule cannot run one.
     *
     * null is the whole fail-open story for a rotted doc_id: no viewer is
     * built, no click is intercepted, and every avatar is the plain link to
     * /stories/<username>/ that this row shipped with.
     */
    const viewerFor = (rule, stories) => {
      const cfg = E.storiesViewer(rule);
      if (!cfg) return null;
      let viewer = viewerByRule[rule.id];
      if (viewer && !viewer.adopt()) viewer = null;
      if (!viewer) {
        viewer = chainedViewer(rule, cfg, stories);
        viewerByRule[rule.id] = viewer;
      }
      if (!viewer.canOpen()) return null;
      adopted.add(viewer);
      return viewer;
    };
    const publish = () => {
      if (torndown) return;
      try {
        document.documentElement.setAttribute(STORIES_STATE, JSON.stringify(stamp));
      } catch {}
    };

    const build = (rule, stories) => {
      const row = document.createElement("nav");
      row.setAttribute(STORIES_MARK, rule.id);
      /* The landmark's name is what the row IS, not what the switch is called:
       * "Show a stories row on the Following feed" is a sentence about a
       * setting, and a screen reader announcing it as a navigation landmark
       * reads as the control, not as the stories. */
      row.setAttribute("aria-label", rule.heading || "Stories");
      row.style.cssText =
        `display:block;margin:0 0 12px;padding:9px 12px;background:${INK.plate};` +
        `border:1px solid ${INK.rule};font:400 13px/1.4 ${INK.sans};color:${INK.ink}`;

      if (rule.heading) {
        const heading = document.createElement("p");
        heading.textContent = rule.heading;
        heading.style.cssText =
          `margin:0 0 7px;font:600 10.5px/1 ${INK.sans};letter-spacing:.09em;` +
          `color:${INK.inkSoft}`;
        row.appendChild(heading);
      }

      /* A row that scrolls sideways at a narrow viewport and wraps at a wide
       * one is two layouts; this is one. Twenty accounts wrap onto as many
       * lines as the column gives them, at 320px and at 1800px alike. */
      const list = document.createElement("ul");
      list.style.cssText =
        "list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:9px 7px";
      const viewer = viewerByRule[rule.id];
      for (const story of stories) {
        list.appendChild(storyAvatar(story, adopted.has(viewer) ? viewer : null));
      }
      row.appendChild(list);
      return row;
    };

    const place = (rule, stories) => {
      const scope = document.querySelector(rule.scope || "main");
      if (!scope) return false;
      if (scope.querySelector(`[${STORIES_MARK}="${rule.id}"]`)) return true;
      const kin = rule.above || "article";
      let first;
      try {
        first = scope.querySelector(kin);
      } catch {
        return false;
      }
      // No post yet. The observer below tries again; an empty feed gets no row.
      if (!first) return false;
      const anchor = E.soleWrapper(first, kin, rule.maxDepth, scope);
      if (!anchor || !anchor.parentElement) return false;
      anchor.parentElement.insertBefore(build(rule, stories), anchor);
      return true;
    };

    const live = [];
    for (const rule of rules) {
      /* The row belongs on one of the two feeds that share this pathname. The
       * other one has Instagram's own tray on it. */
      if (!E.queryMatches(location.search, rule.query)) {
        stamp[rule.id] = { state: "off-feed", reason: `needs ?${rule.query}` };
        continue;
      }
      if (!(rule.id in trayByRule)) {
        stamp[rule.id] = { state: "asking", requested: rule.endpoint };
        trayByRule[rule.id] = fetchTray(rule);
      }
      live.push([rule, trayByRule[rule.id]]);
    }
    publish();

    const settled = new Map();
    const draw = () => {
      if (torndown) return;
      for (const [rule] of live) {
        if (!settled.has(rule.id)) continue;
        const stories = settled.get(rule.id);
        if (!stories || !stories.length) continue;
        if (document.querySelector(`[${STORIES_MARK}="${rule.id}"]`)) continue;
        if (place(rule, stories)) {
          stamp[rule.id] = { state: "shown", shown: stories.length };
          publish();
        }
      }
    };

    for (const [rule, promise] of live) {
      promise.then((stories) => {
        settled.set(rule.id, stories);
        /* Adopted here rather than where the row is drawn: a build whose feed
         * has no post yet draws nothing, and a viewer the reader is watching
         * must not depend on the first post being present at that instant.
         * This handler runs on every build — the tray answer is cached, so it
         * is a microtask, which is still ahead of the orphan timer. */
        if (stories && stories.length) viewerFor(rule, stories);
        stamp[rule.id] =
          stories === null
            ? { state: "no-row", reason: "the request failed or the shape changed" }
            : stories.length
              ? { state: "ready", shown: stories.length }
              : { state: "no-row", reason: "no unmuted story to show" };
        publish();
        draw();
      });
    }

    draw();
    let pending = null;
    const obs = new MutationObserver(() => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        draw();
      }, 300);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });

    return () => {
      torndown = true;
      obs.disconnect();
      if (pending) clearTimeout(pending);
      document.querySelectorAll(`[${STORIES_MARK}]`).forEach((el) => el.remove());
      adopted.forEach((viewer) => viewer.orphan());
      try {
        document.documentElement.removeAttribute(STORIES_STATE);
      } catch {}
    };
  }

  function applyBehaviours() {
    if (standDownIfOrphaned()) return;
    cleanupBehaviours.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
    cleanupBehaviours = [];
    if (!pack || !settings) return;

    let b;
    try {
      b = E.behavioursFor(pack, enabledFor(), location.pathname);
    } catch {
      return;
    }

    /* REDIRECT first: no point wiring behaviours for a page we are leaving.
     *
     * Path and query, because a destination can be a query —
     * `/?variant=following` is Instagram's chronological feed — and because the
     * engine's "an unchanged target is no redirect" rule can only hold if it
     * can see that the query is already there. The site's own navigation back
     * to Home drops the parameter and this re-fires, so without the query in
     * the input every return would be a reload of a reload. */
    const here = location.pathname + location.search;
    const to = E.resolveRedirect(b.redirects, here);
    if (to) {
      location.replace(to + location.hash);
      return;
    }

    if (b.stopAutoplay?.length) cleanupBehaviours.push(stopAutoplay(b.stopAutoplay));
    if (b.stopAutoplayNext) cleanupBehaviours.push(stopAutoplayNext());
    if (b.blockScroll?.length) cleanupBehaviours.push(blockScroll(b.blockScroll));
    if (b.textHides?.length) cleanupBehaviours.push(textHider(b.textHides));
    if (b.paginations?.length) cleanupBehaviours.push(paginator(b.paginations));
    if (b.ancestorHides?.length) cleanupBehaviours.push(ancestorHider(b.ancestorHides));
    if (b.labelCuts?.length) cleanupBehaviours.push(labelCutter(b.labelCuts));
    if (b.storiesRows?.length) cleanupBehaviours.push(storiesRow(b.storiesRows));
    /* Reserved height is left behind by *our* hiding, so this only runs when
     * something actually hides. A pagination that does not cap items leaves no
     * gap, and relaxing heights on a virtualised feed strips the very values
     * its layout depends on. */
    const capsAnything = (b.paginations || []).some((r) => r.capItems !== false);
    if (b.textHides?.length || b.ancestorHides?.length || b.labelCuts?.length || capsAnything) {
      cleanupBehaviours.push(spaceRelaxer());
    }
  }

  /* ---------------- SPA navigation ---------------- */

  /* One rewire per navigation, after the site has started rendering it.
   *
   * YouTube fires `pushState` and then `yt-navigate-finish` for a single
   * navigation, and `replaceState` for things as small as a timestamp in the
   * query. Each one tore the behaviours down and rebuilt them, so the first
   * rewire ran against the *previous* page's DOM under the new URL and the
   * outcome depended on which landed first — a feed that was sometimes capped,
   * sometimes not, and sometimes blank.
   *
   * The stylesheet is repainted immediately, because it is path-scoped and
   * cheap and getting it wrong shows. The behaviour layer, which observes and
   * mutates, is coalesced and runs once the burst has settled. */
  let navPending = null;
  function onNavigate() {
    paint(); // path-scoped controls differ per screen, and this is idempotent
    if (navPending) clearTimeout(navPending);
    navPending = setTimeout(() => {
      navPending = null;
      applyBehaviours();
    }, NAV_SETTLE_MS);
  }

  /* Patching history is not enough, and on three of the four sites it does
   * nothing at all.
   *
   * A content script runs in an isolated world with its own JS globals, so the
   * `history.pushState` replaced below is the isolated world's, not the page's.
   * When the site navigates from the main world the patch never runs. Measured:
   * with land_on_following on, Instagram was redirected to ?variant=following on
   * load, and an in-app pushState back to "/" left the reader on the default
   * feed with the recommender running and no re-fire. YouTube only ever worked
   * because `yt-navigate-finish` is a DOM event, and events cross worlds.
   *
   * `popstate` covers back and forward. Nothing covers a pushState from the
   * page, so the url itself is watched. One string compare on a timer is the
   * cost of noticing a navigation the page took without telling anyone. */
  const URL_POLL_MS = 400;
  let seenUrl = location.href;
  let urlPoll = null;

  function onUrlMaybeChanged() {
    if (location.href === seenUrl) return;
    seenUrl = location.href;
    onNavigate();
  }

  function patchHistory() {
    for (const method of ["pushState", "replaceState"]) {
      const original = history[method];
      history[method] = function (...args) {
        const result = original.apply(this, args);
        queueMicrotask(onNavigate);
        return result;
      };
    }
    window.addEventListener("popstate", onNavigate);
    // YouTube fires this on every SPA navigation; harmless elsewhere.
    window.addEventListener("yt-navigate-finish", onNavigate);
    urlPoll = setInterval(onUrlMaybeChanged, URL_POLL_MS);
  }

  /* ---------------- boot ---------------- */

  (async () => {
    try {
      const [packs, loaded] = await Promise.all([S.loadPacks(), S.loadSettings()]);
      pack = E.appForHost(packs, location.hostname);
      settings = loaded;
      if (!pack) return;
      onNavigate();
      patchHistory();

      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes.settings) return;
        const next = S.deepDefaults(changes.settings.newValue);
        /* Rebuilding is not free: it tears down every behaviour, which resets
         * the paginator to page one and re-creates every observer. The time
         * heartbeat writes the whole settings object every 15 seconds while a
         * supported app is focused, so reacting to any write would throw away
         * Load-more progress twice a minute. Only what changes the page counts;
         * `time` does not. */
        const pageState = (s) =>
          JSON.stringify({ enabled: s.enabled, display: s.display, gate: s.gate });
        const affectsPage = pageState(settings) !== pageState(next);
        settings = next;
        if (affectsPage) onNavigate(); // live update, no reload
      });
    } catch (err) {
      console.warn("[UnTrap for All] boot failed, page left untouched", err);
    }
  })();
})();
