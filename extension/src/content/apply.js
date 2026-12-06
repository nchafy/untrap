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
   * cannot read a stylesheet it does not load, and the Load more button — the
   * one thing this extension draws in its own voice — was otherwise going to
   * carry a copy.
   *
   * Kept whole, including the tokens nothing here uses yet: it is a mirror of
   * gate.html's `:root` and test/wiring.test.js compares it key by key, so a
   * hue added to the gate and not to this list fails rather than drifting.
   *
   * The stories row is not drawn from this. It copies Instagram's own tray, so
   * its colours and sizes are measurements and live in `STORY`.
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

  /* Opening a story from the injected row, in Instagram's own viewer.
   *
   * The Following feed is never sent a stories tray, which is why the row
   * exists; it is also why a story opened from the row cannot chain. Measured
   * on the live site:
   *
   *   native tray click     viewer boots, 2,166 nodes, chains kiteway ->
   *                         prattfinearts on its own, Next and Previous
   *   /stories/<user>/      362-node stub: no video, no progress bar, no arrows
   *   pushState + popstate  viewer boots with ONE account in context; no Next
   *                         control appears, because there is nothing next
   *   SCRIPTED tray click   identical to the trusted one: boots and chains
   *
   * So the chain comes from entering the viewer through the tray, and an
   * untrusted click does that just as well. The row therefore hands the reader
   * to the feed that HAS a tray, clicks the account they asked for, and lets
   * Instagram do the rest. Nothing private is called: no doc_id, no mutation,
   * nothing that can rotate.
   *
   * The marker is in `sessionStorage` rather than the url because the url
   * cannot carry it: `resolveRedirect` matches `^/$` against the path as well
   * as the whole string, so `/?anything` on the home feed is still redirected
   * to the Following feed by `land_on_following` and the tray is never reached.
   *
   * The loop closes itself. When the reader shuts the viewer the url returns to
   * `/`, the marker is long gone, and `land_on_following` — if they have it on —
   * carries them back to the Following feed without this knowing anything
   * about it. */
  //: Instagram's own tray item, which is what the hop clicks. The pagelet
  //: name is the same attribute `hide_stories_tray` hides, and the label prefix
  //: is Instagram's own wording, measured.
  const STORY_TRAY_ITEM =
    "div[data-pagelet='story_tray'] div[aria-label^='Story by ']";
  const HOP_KEY = "uta-story-hop";
  //: The tray is fetched after first paint. Measured clickable at about six
  //: seconds on a cold load, so this is comfortable slack rather than a guess;
  //: past it the reader is left on a feed that has a tray they can click
  //: themselves, which is the fail-open direction.
  const HOP_WAIT_MS = 12000;
  const HOP_POLL_MS = 400;
  const HOP_HIDE = "data-uta-hop";

  function hopPending() {
    try {
      return sessionStorage.getItem(HOP_KEY);
    } catch {
      return null; // a page that denies storage simply never hops
    }
  }

  function clearHop() {
    try {
      sessionStorage.removeItem(HOP_KEY);
    } catch {}
  }

  /** Ask for a story in the tray the way a pointer would. */
  function clickTrayItem(username) {
    let items = [];
    try {
      items = [...document.querySelectorAll(STORY_TRAY_ITEM)];
    } catch {
      return false;
    }
    const want = `story by ${String(username).toLowerCase()},`;
    const pick = items.find((el) =>
      (el.getAttribute("aria-label") || "").toLowerCase().startsWith(want)
    );
    if (!pick) return false;
    /* The image, not the wrapper: the handler is delegated, and the wrapper is
     * what carries the label rather than what a pointer lands on. */
    const target = pick.querySelector("img") || pick;
    const r = target.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const opts = {
      bubbles: true,
      cancelable: true,
      view: window,
      button: 0,
      clientX: r.left + r.width / 2,
      clientY: r.top + r.height / 2,
    };
    try {
      target.dispatchEvent(new PointerEvent("pointerdown", opts));
      target.dispatchEvent(new MouseEvent("mousedown", opts));
      target.dispatchEvent(new PointerEvent("pointerup", opts));
      target.dispatchEvent(new MouseEvent("mouseup", opts));
      target.dispatchEvent(new MouseEvent("click", opts));
    } catch {
      return false;
    }
    return true;
  }

  /* Run the hop if one is pending. Returns true while it owns the page, so the
   * caller leaves the redirect alone — otherwise `land_on_following` sends the
   * reader to the feed with no tray and the story never opens. */
  function runStoryHop() {
    const username = hopPending();
    if (!username) return false;
    if (location.pathname !== "/") return false;

    /* The feed is hidden for the hop, not because it must be, but because a
     * tool whose subject is the recommender should not flash the recommender on
     * the way to a story. It is a hide, not a block: the hop clears it. */
    const veil = document.createElement("style");
    veil.setAttribute(HOP_HIDE, username);
    veil.textContent = "main article { visibility: hidden !important }";
    (document.head || document.documentElement).appendChild(veil);

    const started = Date.now();
    const give_up = () => {
      clearHop();
      veil.remove();
    };
    const tick = () => {
      if (!hopPending()) return; // another pass got there first
      if (clickTrayItem(username)) {
        clearHop();
        /* Left in place for a moment: the viewer paints over the feed, and
         * removing the veil in the same frame shows the recommender behind it. */
        setTimeout(() => veil.remove(), 1500);
        return;
      }
      if (Date.now() - started > HOP_WAIT_MS) {
        /* No tray, or the account is not in it any more — a story expires in
         * 24 hours. The reader is left on a feed that has a tray, which is
         * something they can act on, rather than anything refused. */
        console.warn(
          `[UnTrap for All] could not open ${username}'s story from the tray; ` +
            `the tray is on this page if it is still there`
        );
        give_up();
        return;
      }
      setTimeout(tick, HOP_POLL_MS);
    };
    tick();
    return true;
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
      if (!inScope(video)) return;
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
   * Keep a press on a video from being a navigation.
   *
   * Measured on Instagram's Following feed 2026-12-04 with
   * `tools/uat/reels_hop.py`: a feed video that is a Reel sits inside
   * `<a href="/reels/<id>/">` that wraps the video and nothing else — anchor
   * box 468x585 against a video box of 468x585, inside an article of 470x689.
   * Pressing the middle of the video to unpause it hit that anchor, the router
   * ran `pushState` to `/reels/<id>/` followed by two `replaceState`, and the
   * video was still paused on arrival. The press neither played the video nor
   * left the reader where they were.
   *
   * ENTRY IS NOT REFUSED, which the product line requires. Only an anchor that
   * wraps a video is swallowed, so the Reels tab and every ordinary link still
   * navigate; and the same post is linked from outside the anchor as
   * `/p/<id>/` — measured on the same post — so the reel itself stays one click
   * away, in the post view rather than the swipe feed.
   *
   * The screen is re-checked when the click arrives rather than when the
   * listener is wired, for the reason recorded on `blockScroll`: this listener
   * outlives the navigation that built it.
   */
  function blockHop(scopes) {
    const onDeclaredScreen = (s) =>
      !s.paths || E.controlApplies(s, location.pathname);

    /* Does this href land somewhere a tile must not carry the reader?
     *
     * Resolved against the document rather than string-matched, so a relative
     * href, a protocol-relative one and an absolute same-origin URL all answer
     * the same question. A cross-origin href is not ours to judge. */
    const hopsInto = (href) => {
      let path;
      try {
        const u = new URL(href, location.href);
        if (u.origin !== location.origin) return null;
        path = u.pathname;
      } catch {
        return null; // an unparseable href must not break the press
      }
      for (const s of scopes || []) {
        if (!onDeclaredScreen(s)) continue;
        for (const pattern of s.into || []) {
          let re;
          try {
            re = new RegExp(pattern);
          } catch {
            continue; // a bad pattern in a rule file disables itself, nothing else
          }
          if (re.test(path)) return { id: s.id, path };
        }
      }
      return null;
    };

    const guard = (e) => {
      try {
        //: A modified click is the reader asking for a new tab or window. That
        //: is a deliberate route to the reel and must be left alone.
        if (e.defaultPrevented || e.button !== 0) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const t = e.target;
        if (!(t instanceof Element)) return;
        const a = t.closest("a[href]");
        if (!a) return;
        //: Only a tile standing in for a play control. An anchor with no video
        //: in it is an ordinary link — swallowing those is how this would turn
        //: into a refusal.
        const video = a.querySelector("video");
        if (!video) return;
        const hop = hopsInto(a.getAttribute("href"));
        if (!hop) return;

        e.preventDefault();
        e.stopImmediatePropagation();

        /* Do what the press meant. Without this the control is only a
         * cancellation: measured, the site's own handler leaves the video
         * paused on the way out, so swallowing the click alone would leave a
         * press that does nothing at all. */
        if (video.paused) {
          const p = video.play();
          //: A rejected play() — an autoplay policy, a detached element — must
          //: not surface as an unhandled rejection.
          if (p && typeof p.catch === "function") p.catch(() => {});
        } else {
          video.pause();
        }
      } catch {
        //: Fail open. A throw here would swallow the click and do nothing with
        //: it, which is the one outcome worse than the hop.
      }
    };

    //: Window capture is the first thing on the propagation path, so the
    //: site's own handler cannot have run already. `stopImmediatePropagation`
    //: also stops listeners on that same target, which `stopPropagation`
    //: would leave to run.
    window.addEventListener("click", guard, { capture: true, passive: false });
    return () => window.removeEventListener("click", guard, { capture: true });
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
  //: Which page the reader is on, per rule, as JSON on the document. On the DOM
  //: rather than in a closure because a closure keyed by the view let the press
  //: and the report read different objects.
  const PAGE_AT = "data-uta-page-at";
  /* The row every pager control sits in, and what placement manages. Controls
   * as siblings could not work: `misplaced` requires the pager to be directly
   * after the feed, so whichever one was not there got re-placed every pass and
   * the two rewrote each other at frame rate. */
  const PAGER_BOX = "data-uta-pager-box";
  //: One page number in the row, carrying the page it goes to.
  const PAGER_PAGE = "data-uta-page-to";
  const PAGER_PREV = "data-uta-pager-prev";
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
     * shorter document. So a genuinely different VIEW starts at page one, and
     * nothing else resets it — `E.viewKey` carries which parameters make a view
     * different, and why a pathname alone is not enough on Instagram. */
    const pageKey = E.viewKey(location.pathname, location.search, pack && pack.viewParams);
    pagesByPath[pageKey] = pagesByPath[pageKey] || {};
    const pageStore = pagesByPath[pageKey];
    countsByPath[pageKey] = countsByPath[pageKey] || Object.create(null);
    const countStore = countsByPath[pageKey];
    capMemoryByPath[pageKey] = capMemoryByPath[pageKey] || Object.create(null);
    const capStore = capMemoryByPath[pageKey];
    /* Which page the reader is on, kept on the document rather than in here.
     *
     * It used to live in a store keyed by the view, and the press and the
     * report then read different objects whenever a rebuild resolved a
     * different key: measured in the suite, the press ran and its own counter
     * moved while the page in front of the reader never changed, and stamping
     * the button with its view did not fix it. An attribute has one value,
     * survives every rebuild, and cannot be two things at once. */
    const pages = {
      /* Keyed by the view as well as the rule. Instagram's two home feeds
       * share a pathname and send different posts; a pointer keyed by rule
       * alone put the reader on page two of a feed they had just arrived at.
       * That is the leak `viewKey` exists to stop, and the DOM is only the
       * store, not an excuse to forget it. */
      at: (id) => `${pageKey}|${id}`,
      get: (id) => {
        try {
          const raw = document.documentElement.getAttribute(PAGE_AT);
          const all = raw ? JSON.parse(raw) : {};
          const n = Number(all[`${pageKey}|${id}`]);
          return Number.isFinite(n) && n >= 1 ? n : 1;
        } catch {
          return 1;
        }
      },
      set: (id, n) => {
        try {
          const raw = document.documentElement.getAttribute(PAGE_AT);
          const all = raw ? JSON.parse(raw) : {};
          all[`${pageKey}|${id}`] = n;
          document.documentElement.setAttribute(PAGE_AT, JSON.stringify(all));
        } catch {}
      },
      /* Where the reader asked to go, when it did not exist yet.
       *
       * Kept beside the pointer and for the same reason: the press that asked
       * is routinely gone before the answer arrives — its button is replaced
       * when the row changes, and the whole paginator is rebuilt on any
       * navigation settle inside the fetch window. An intent on the document
       * outlives all three, so whichever pass sees the page arrive honours it. */
      want: (id) => {
        try {
          const raw = document.documentElement.getAttribute(PAGE_AT);
          const all = raw ? JSON.parse(raw) : {};
          const n = Number(all[`${pageKey}|${id}|want`]);
          return Number.isFinite(n) && n >= 1 ? n : 0;
        } catch {
          return 0;
        }
      },
      /* How long an explicit ask holds the slide off. Long enough for the
       * site to answer a scroll back — measured at 319-461ms for Instagram's
       * tray and up to 2.8s for YouTube's related column to fill — and short
       * enough that a page which genuinely cannot be shown does not leave the
       * reader looking at nothing. */
      asked: (id) => {
        try {
          const raw = document.documentElement.getAttribute(PAGE_AT);
          const all = raw ? JSON.parse(raw) : {};
          const n = Number(all[`${pageKey}|${id}|ask`]);
          return Number.isFinite(n) && n >= 1 ? n : 0;
        } catch {
          return 0;
        }
      },
      askedUntil: (id) => {
        try {
          const raw = document.documentElement.getAttribute(PAGE_AT);
          const all = raw ? JSON.parse(raw) : {};
          const n = Number(all[`${pageKey}|${id}|until`]);
          return Number.isFinite(n) ? n : 0;
        } catch {
          return 0;
        }
      },
      setAsked: (id, n, ms) => {
        try {
          const raw = document.documentElement.getAttribute(PAGE_AT);
          const all = raw ? JSON.parse(raw) : {};
          /* Its own key, NOT the one `want` uses.
           *
           * `want` means "advance to this page when it appears", which the Next
           * handler sets and `sync` consumes and clears. An ask means "hold
           * this page while the site answers", which is the opposite errand on
           * the same number. Sharing the key, the want-honouring cleared the
           * ask on the very next pass and the slide moved the reader anyway —
           * pressing 1 still landed on page 4. */
          if (n) {
            all[`${pageKey}|${id}|ask`] = n;
            all[`${pageKey}|${id}|until`] = Date.now() + ms;
          } else {
            delete all[`${pageKey}|${id}|ask`];
            delete all[`${pageKey}|${id}|until`];
          }
          document.documentElement.setAttribute(PAGE_AT, JSON.stringify(all));
        } catch {}
      },
      setWant: (id, n) => {
        try {
          const raw = document.documentElement.getAttribute(PAGE_AT);
          const all = raw ? JSON.parse(raw) : {};
          if (n) all[`${pageKey}|${id}|want`] = n;
          else delete all[`${pageKey}|${id}|want`];
          document.documentElement.setAttribute(PAGE_AT, JSON.stringify(all));
        } catch {}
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
    /* Whether picking a page has to scroll the reader back to the top of the
     * section.
     *
     * Only a surface paged by LOAD does. Its feed drops what has scrolled far
     * above, and scrolling back is the only thing that re-mounts it — measured
     * on Instagram, which recreates its article nodes. A surface paged by
     * POSITION already holds every page in the document, so picking one must
     * leave the reader where they were: asked for on the comments, the related
     * rail, and the home, subscription and search feeds.
     *
     * A rule names its items only where the feed recreates them, so the key is
     * what tells the two apart. Read by the press and published in the state,
     * from here, so the two cannot drift. */
    const scrollsBack = (rule) => rule.capItems !== false && !!rule.key;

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

    /* Keep the document from collapsing below the height this capped page has
     * already had.
     *
     * The reader is clamped because the document shrinks under them: the site
     * appends, the page grows to 10,000-16,000px, the cap hides what arrived
     * and the height drops back to about 4,700px. A spacer that holds the
     * high-water mark means the scrollable range stops moving, so there is
     * nothing for the browser to clamp against.
     *
     * The mark is per view and per rule, and is reset when the cap's own page
     * changes — a Load-more press is a deliberate growth and must not be
     * measured against the old page's height.
     */
    const RESERVE_MARK = "data-uta-reserve";
    const reserveHigh = Object.create(null);

    function reserveFor(rule) {
      const anchor = document.querySelector(rule.anchor || "main") || document.body;
      let pad = anchor.querySelector(`[${RESERVE_MARK}="${rule.id}"]`);
      if (!pad) {
        pad = document.createElement("div");
        pad.setAttribute(RESERVE_MARK, rule.id);
        pad.setAttribute("aria-hidden", "true");
        pad.style.cssText = "display:block;width:100%;pointer-events:none";
        anchor.appendChild(pad);
      }
      return pad;
    }

    /* The two writes and the read below each force a layout, and the cap now
     * runs on a frame rather than a 300ms timer, so doing this every pass cost
     * what it was meant to save: measured over 12s of scrolling, p95 frame time
     * 17.7ms against 9.3ms with the strategy off, and 41 dropped frames against
     * 15. So it re-measures only when the capped set has actually changed —
     * which is the only thing that can have moved the height. */
    const reserveSeen = Object.create(null);

    function reserveHeight(rule, before) {
      const key = `${rule.id}@${pages.get(rule.id) || 1}`;
      //: This rule's own hides. Unscoped, a second pager on the same page —
      //: the related rail beside the comments on a watch page — made this
      //: re-measure every time the other one capped anything.
      const signature = document.querySelectorAll(
        `[${CAPPED_MARK}="${rule.id}"]`
      ).length;
      const pad = reserveFor(rule);
      if (reserveSeen[key] === signature && pad.style.height) return;
      reserveSeen[key] = signature;
      //: Measured without our own spacer in it, or the mark chases itself
      //: upward one pass at a time.
      pad.style.height = "0px";
      const bare = document.documentElement.scrollHeight;
      /* The height to hold is the one from BEFORE the hides ran.
       *
       * Seeding from `bare` instead meant the high-water mark only ever saw
       * collapsed heights: on a page's first pass it was unset, `high` became
       * the collapsed `bare`, and the spacer was 0 at exactly the moment the
       * document shortened. Measured on Instagram at 0.26.0, the document still
       * shortened 8 times with reserve on, worst 10271px. */
      const high = Math.max(reserveHigh[key] || 0, before || 0, bare);
      reserveHigh[key] = high;
      const fill = Math.max(0, high - bare);
      pad.style.height = `${fill}px`;
    }

    function dropReserve(rule) {
      document
        .querySelectorAll(`[${RESERVE_MARK}="${rule.id}"]`)
        .forEach((el) => el.remove());
    }

    /* "Next page", not "Load more".
     *
     * The press used to raise a ceiling, so three presses left thirty posts on
     * one document and the feed had no end — the shape this control exists to
     * remove. It now moves the reader to the next page and the previous one
     * goes, so the label has to say which: the two do visibly different things
     * to the page in front of the reader. One definition, because a rule file
     * may override it for a surface where "page" is the wrong word. */
    const NEXT_LABEL = "Next page";
    //: How long an explicit page request holds the slide off while the site
    //: answers a scroll back. YouTube's related column took up to 2.8s to fill
    //: in an earlier measurement; this is that with room to spare.
    const ASK_MS = 4000;

    /* One page number, Previous, or Next: the same control with a different
     * errand, so they are built from one place and cannot drift apart. */
    function pageLink(rule, label, to, mark) {
      const el = document.createElement("button");
      el.type = "button";
      el.setAttribute(mark, mark === PAGER_PAGE ? String(to) : rule.id);
      el.dataset.utaWired = pageKey;
      el.textContent = label;
      const plain = mark === PAGER_PAGE;
      el.style.cssText =
        "display:inline-block;margin:0 6px;padding:" +
        (plain ? "2px 4px" : "6px 12px") +
        `;font:${plain ? "400" : "600"} 14px/1 system-ui,sans-serif;` +
        `color:${INK.signal};background:transparent;` +
        `border:${plain ? "none" : `1px solid ${INK.rule}`};cursor:pointer`;
      el.addEventListener("click", () => {
        const target = Math.max(1, Math.min(to, maxPages(rule)));
        pages.set(rule.id, target);
        /* Recorded as an ask, so the slide leaves it alone while the site
         * answers. */
        pages.setAsked(rule.id, target, ASK_MS);
        /* Whether this moves the reader depends on whether the surface needs
         * to be scrolled back before it can show the page.
         *
         * A surface paged by position has every item of every page already in
         * the document — the comments, the related rail, the home, subscription
         * and search feeds. Nothing has to be provoked, so nothing moves, and
         * the reader keeps the place they were reading. That is what was asked
         * for, twice.
         *
         * A surface paged by load cannot do that. Its feed recreates nodes and
         * drops what has scrolled far above, so the items of an early page are
         * not in the document to be shown, and scrolling back is the only thing
         * that makes the site re-mount them. There the scroll is the difference
         * between the page appearing and a blank section. */
        if (scrollsBack(rule)) {
          const box = document.querySelector(`[${PAGER_BOX}="${rule.id}"]`);
          const start =
            (rule.anchor && document.querySelector(rule.anchor)) ||
            (rule.container && document.querySelector(rule.container)) ||
            (box && box.parentElement);
          if (start) {
            try {
              start.scrollIntoView({ block: "start", behavior: "auto" });
            } catch {}
          }
          sync();
        } else {
          const hold = landOnPage(rule);
          sync();
          settleHold(hold);
        }
      });
      return el;
    }

    /** The page the reader is on, as ink rather than as a link. */
    function pageHere(n) {
      const el = document.createElement("span");
      el.setAttribute(PAGER_PAGE, String(n));
      el.dataset.utaHere = "1";
      el.textContent = String(n);
      el.setAttribute("aria-current", "page");
      el.style.cssText =
        "display:inline-block;margin:0 6px;padding:2px 4px;" +
        `font:700 14px/1 system-ui,sans-serif;color:${INK.ink}`;
      return el;
    }

    /* The row the reader navigates with: Previous, every load that has arrived,
     * and Next. A load that has not arrived has no number, because there is
     * nothing to show for it — Next is how more arrive. */
    function fillRow(rule, box, current, batches, canNext) {
      const upTo = Math.min(Math.max(batches, 1), maxPages(rule));
      box.textContent = "";
      if (current > 1) {
        box.appendChild(pageLink(rule, "Previous", current - 1, PAGER_PREV));
      }
      for (let n = 1; n <= upTo; n++) {
        box.appendChild(
          n === current ? pageHere(n) : pageLink(rule, String(n), n, PAGER_PAGE)
        );
      }
      if (canNext) box.appendChild(button(rule));
      box.dataset.utaRow = `${current}/${upTo}/${canNext ? 1 : 0}/${pageKey}`;
    }

    /** The box the row lives in, which is the thing placement moves. */
    function pagerBox(rule) {
      const box = document.createElement("nav");
      box.setAttribute(PAGER_BOX, rule.id);
      box.setAttribute("aria-label", "Pages");
      box.style.cssText =
        "display:block;margin:16px auto;padding:0;text-align:center";
      return box;
    }

    /* Keep the reader where they are across a page change.
     *
     * `scrollTo(0)` sent them to the top of the tab, away from the video and
     * from whatever they were reading. Landing on the new page's first item was
     * no better for the related rail: that rail begins at the top of a watch
     * page, so its "start" is the top of the tab — measured, the reader went
     * from y=2013 to y=76, which is the same complaint.
     *
     * So nothing moves. The pager row is the anchor because it is what the
     * reader pressed, and `holdPosition` corrects the drift the page change
     * causes around it. The new page's items are then where the old ones were.
     *
     * Returns the restore, which the caller runs AFTER the change. A surface
     * with no row yet returns a no-op rather than guessing. */
    /* Corrected over several frames, not one.
     *
     * One frame left the reader 493px from where they were on the related rail:
     * the page change alters the rail's height, and the site goes on reflowing
     * after the frame in which the hide landed. `holdPosition` measures against
     * its ORIGINAL capture every time, so repeated calls converge rather than
     * compounding. Four frames was enough to bring the measured drift to the
     * tens of pixels; a timer would be guessing at the site's pace. */
    const settleHold = (restore, frames = 4) => {
      let n = 0;
      const step = () => {
        restore();
        if (++n < frames) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };

    const landOnPage = (rule) => {
      /* How far the pager row MOVED, not what the offset was.
       *
       * A page change replaces every item in the section, so none of them can
       * be the anchor: the old page's items are precisely the ones being
       * hidden. The row survives the swap, and at press time it is on screen by
       * definition, because the reader just clicked a button inside it.
       *
       * Re-applying the old scrollTop looks equivalent and is not. Hiding a
       * page shortens the document, and where the reader was sitting past the
       * new maximum the browser clamps, so the old number is unreachable:
       * measured on YouTube search at build 0.26.0, a press at y=6023 landed at
       * y=4845, -1178px, while the comments and the related rail — whose
       * sections barely change height — held at +0px with the same code. A
       * correction by the row's own displacement cannot be clamped away,
       * because it asks for a delta rather than a destination.
       *
       * Where the section does not change height this is a no-op, which is the
       * +0px those two surfaces already measured. */
      const box = rule && document.querySelector(`[${PAGER_BOX}="${rule.id}"]`);
      /* The element that actually scrolls around the row, not the document's.
       *
       * LinkedIn scrolls `main#workspace` — measured in engine.js at
       * scrollHeight 24110 against a document height of 1200 — so writing
       * `document.scrollingElement` there moves nothing at all, silently. Both
       * LinkedIn paginated rules are unkeyed, so both reach this branch. */
      const scroller = E.scrollerFor(box || document.body);
      const was = box ? box.getBoundingClientRect().top : null;
      const offset = scroller ? scroller.scrollTop : 0;
      return () => {
        if (!scroller) return;
        if (box && box.isConnected && was !== null) {
          const moved = box.getBoundingClientRect().top - was;
          if (Math.abs(moved) >= 1) scroller.scrollTop += moved;
          return;
        }
        //: No row to hold against — a rule with no pager, or one torn down
        //: mid-press. The offset is all there is, and clamping is better than
        //: leaving the reader wherever the reflow dropped them.
        if (scroller.scrollTop !== offset) scroller.scrollTop = offset;
      };
    };

    function button(rule) {
      const el = document.createElement("button");
      el.type = "button";
      el.setAttribute(PAGER_MARK, rule.id);
      /* Stamped with the view it belongs to, not just "wired".
       *
       * A button already carrying this mark is reused across rebuilds,
       * which is right within one view and wrong across two. Per-view state
       * is keyed by `pageKey`, so a button left in the DOM from another view
       * keeps a handler that writes THAT view's page counter: measured in
       * the suite, the press ran and its counter moved while the page the
       * reader was looking at never changed. */
      el.dataset.utaWired = pageKey;
      el.textContent = rule.label || NEXT_LABEL;
      el.style.cssText =
        "display:inline-block;margin:0 6px;padding:6px 12px;" +
        "font:600 14px/1 system-ui,sans-serif;" +
        `color:${INK.ink};background:${INK.plate};border:1px solid ${INK.rule};` +
        "border-radius:2px;cursor:pointer";
      el.addEventListener("click", async () => {
        /* Where the reader is now. The pointer does NOT move yet: moving first
         * put them on a page with no load behind it, the content slid back to
         * the newest load that existed, and the row highlighted nothing because
         * it had never drawn that number. The second press worked only because
         * the fetch had produced the load by then — which is the "takes two
         * clicks" report and the "nothing highlighted" report, one cause. */
        const from = pages.get(rule.id);
        /* If the next load is already here, go there now.
         *
         * The site prefetches, so most presses have somewhere to go without
         * asking for anything. Fetching first regardless made the press do
         * nothing for up to the whole 8s window, which is worse than the double
         * press it replaced. */
        const haveNow = Math.max(1, (state[rule.id] && state[rule.id].batches) || 1);
        /* Nowhere to go yet: close this page so what arrives next starts the
         * one after it rather than topping this one up towards the floor. */
        if (from + 1 > haveNow) {
          E.sealBatch(capStore[rule.id], from - 1);
          //: Recorded before the fetch, because the press may not be here when
          //: the answer is.
          if (from + 1 <= maxPages(rule)) pages.setWant(rule.id, from + 1);
        }
        if (from + 1 <= Math.min(haveNow, maxPages(rule))) {
          const hold = landOnPage(rule);
          pages.set(rule.id, from + 1);
          sync();
          settleHold(hold);
          return;
        }

        el.disabled = true;
        el.textContent = "Loading…";
        //: Enough for one more load than the reader already has. The old
        //: argument was a ceiling, `pageSize * page`, which stopped asking once
        //: the page number outran what the site had sent.
        await fetchOnePage(rule, counted(rule) + pageSize(rule));
        // The paginator may have been replaced while the window was open; the
        // rest of this handler belongs to an instance that no longer exists.
        /* The paginator going away ends this; our own button going away does
         * not.
         *
         * Bailing on `!el.isConnected` lost the press: the row is rebuilt when
         * the number of loads changes, which is exactly what the fetch just
         * did, so the button that was pressed is routinely gone by the time the
         * window closes. Measured on the live feed, that produced a perfect
         * alternation — press, nothing, press, moves — which is the "takes two
         * clicks" report. The pointer does not need the element that asked for
         * it to move. */
        if (torndown) return;
        if (el.isConnected) {
          el.disabled = false;
          /* Back to the plain label whether or not anything arrived. These
           * sites do not always answer — measured at roughly 1 press in 3 on
           * YouTube search — and the button still being there is the affordance
           * to press again. An earlier version said so in words; the label is
           * the wrong place for it. */
          el.textContent = rule.label || NEXT_LABEL;
        }
        /* Give whatever arrived a batch before choosing where to go, then go
         * only as far as there is a page. If the site answered with nothing,
         * `have` is unchanged and the reader stays put with the button still
         * there to press — which is the honest outcome of a load that did not
         * come, rather than a page number pointing at nothing. */
        /* One sync to give the arrival a batch; the pointer then moves in
         * `sync` itself, from the ask recorded above. Setting it here as well
         * was the bug: it only worked when this handler outlived the window. */
        /* Held against the row rather than the item captured before the press:
         * that item belonged to the old page, which this change has hidden, so
         * holding against it put the reader nowhere useful. */
        const holdSlow = landOnPage(rule);
        sync();
        sync();
        settleHold(holdSlow);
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
            limit: pageSize(rule),
            from: pageSize(rule) * ((pages.get(rule.id) || 1) - 1),
            exhausted: false,
            usesFeedSetting: !!rule.usesFeedSetting,
            steady: E.capSteady(settings.display),
          };
          continue;
        }
        /* One page's worth, and where that page starts — not a ceiling
         * that grows with every press. `pages` is now which page the reader is
         * on rather than how many they have unlocked, so page 3 shows the third
         * ten rather than the first thirty. */
        const limit = pageSize(rule);
        const from = limit * ((pages.get(rule.id) || 1) - 1);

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
        /* Availability, not visibility, is what decides a page.
         *
         * `slotVisible` asks whether the reader can see an item, which is right
         * for counting how full a page is and wrong for choosing what goes on
         * it: the next page's posts are precisely the ones this cap hid on the
         * previous pass, so judging the window by layout made them look absent,
         * the window looked empty, and the fallback slid back to page one. The
         * reader could never leave page one. A post we hid is still a post the
         * site has; a post another control hid is not ours to show. */
        const capAvailable = (el) =>
          !HIDE_MARKS.some((m) => m !== CAPPED_MARK && el.hasAttribute(m));

        const capsItems = rule.capItems !== false;
        //: The same predicate the press reads, so the decision to scroll back
        //: and the decision to page by load cannot disagree.
        const keyed = scrollsBack(rule);
        if (capsItems) capStore[rule.id] = capStore[rule.id] || {};
        /* The page is one service load, so the item's name is all this needs —
         * no limit, no window, and nothing for the reader's number to drift
         * against. A rule with a `key` names posts by permalink because its
         * feed recreates the nodes; the other three keep theirs, so a mark on
         * the element is name enough and survives a rebuild. */
        /* Two ways to page, and which one a surface gets is decided by
         * whether its items can be named.
         *
         * A rule with a `key` names its items by permalink, because its feed
         * recreates the nodes — Instagram does, measured. Those get batches:
         * the load an item arrived on, remembered against its name, so a post
         * cannot change page under the reader.
         *
         * A rule with no key cannot name anything that survives the site
         * reusing a node. Marking the ELEMENT instead was wrong and was
         * reported as it: YouTube recycles comment and related nodes, so a node
         * that once held the fifth comment kept page one's mark after it was
         * reused for the forty-fifth, and pages held a scrambled mix. Position
         * is the right identity for a feed that keeps its own order, it is what
         * these rules capped by before, and it remembers nothing to get wrong.
         *
         * The page size is the reader's number for both. For position it is the
         * page exactly; for batches it is the floor under one. */
        const size = Math.max(1, pageSize(rule) || 1);
        const atPage = Math.max(1, pages.get(rule.id));
        let decision;
        if (!capsItems) {
          decision = { show: all, hide: [], batch: 0, batches: 0, unkeyed: 0, arrived: 0 };
        } else if (keyed) {
          decision = E.batchTargets(all, atPage - 1, capStore[rule.id], {
            keyOf: (el) => E.itemKey(el, rule.key),
            //: Ours to show unless another control has taken it. Not layout:
            //: this page's own items are hidden by us until this pass runs.
            usable: capAvailable,
            //: The fewest posts a page may hold. A service load alone was two
            //: posts on the live feed, and the page after it was one.
            floor: size,
          });
        } else {
          const positional = E.capTargets(all, size, capAvailable, (atPage - 1) * size);
          /* How many pages there are to offer. Counted from what the surface
           * has handed over in total rather than from what is mounted, so the
           * numbers in the row do not shrink when the site unmounts something. */
          const totalPages = Math.max(1, Math.ceil(Math.max(counted(rule), all.length) / size));
          decision = {
            show: positional.show,
            hide: positional.hide,
            batch: atPage - 1,
            batches: totalPages,
            unkeyed: 0,
            arrived: 0,
            slid: false,
          };
        }
        const { show, hide } = decision;
        //: `pages` is one-based for the reader; a batch id is zero-based.
        const stoodDown = !!decision.slid;
        /* If the cap had to land somewhere other than where the reader was, the
         * pointer follows it.
         *
         * Without this the row highlighted the page they asked for while the
         * section showed another one. Seen in a validation report as
         * `no_infinite_related ... page 6/10, showing 0 of 20`: page six still
         * existed as a number, every item of it had gone from the page, and the
         * cap landed on the newest page it could while the row went on saying
         * six. A row that names a page the reader is not looking at is worse
         * than a row with one number in it. */
        /* The pointer follows a slide — unless the reader asked for this page
         * and the ask has not lapsed. Pressing 1 landed them on the last page
         * without this: page one's items are the first the site unmounts, the
         * slide saw an empty page, and the pointer followed it. */
        const askedFor = pages.asked(rule.id);
        const askLive =
          askedFor === pages.get(rule.id) && Date.now() < pages.askedUntil(rule.id);
        if (decision.slid && typeof decision.batch === "number" && !askLive) {
          const landed = decision.batch + 1;
          if (pages.get(rule.id) !== landed) pages.set(rule.id, landed);
          //: The ask cannot be met, so it stops holding the slide off.
          if (askedFor) pages.setAsked(rule.id, 0, 0);
        } else if (askLive && !decision.slid) {
          //: Met. Nothing left to hold off.
          pages.setAsked(rule.id, 0, 0);
        }

        /* Absorbing the cap's own reflow, if the reader asked for it.
         *
         * The anchor is read BEFORE anything is hidden and restored after, so
         * the element they were reading keeps its place on screen while the
         * height changes around it. The one they are reading is the last
         * visible item starting above the middle of the viewport — not the
         * first in the feed, which may be far above them.
         *
         * `holdPosition` returns a no-op for an anchor it cannot measure, and
         * corrects nothing when the drift is zero, so the quiet passes cost a
         * `getBoundingClientRect` and nothing else. */
        const steady = E.capSteady(settings.display);
        let restore = null;
        if (steady === "anchor") {
          const mid = window.innerHeight / 2;
          const onScreen = all.filter(slotVisible);
          let anchor = null;
          for (const el of onScreen) {
            const top = el.getBoundingClientRect().top;
            if (top <= mid) anchor = el;
            else break;
          }
          restore = E.holdPosition(anchor || onScreen[0] || null);
        }

        /* The document's height with this page's posts still in flow. Taken
         * before the hides because that is the number reserve exists to hold,
         * and it cannot be recovered afterwards. */
        const heightBeforeHides = document.documentElement.scrollHeight;
        for (const el of show) {
          if (el.hasAttribute(CAPPED_MARK)) releaseHide(el, CAPPED_MARK);
        }
        for (const el of hide) {
          if (!el.hasAttribute(CAPPED_MARK)) {
            el.setAttribute(CAPPED_MARK, rule.id);
            el.style.setProperty("display", "none", "important");
          }
        }
        if (restore) restore();
        if (steady === "reserve") reserveHeight(rule, heightBeforeHides);
        else dropReserve(rule);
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
          //: Where this page starts, so a report can tell page three from a
          //: ceiling of thirty. The two were indistinguishable while the cap
          //: grew cumulatively, and they have opposite fixes.
          from,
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
          unkeyed: decision.unkeyed,
          /* Whether picking a page on this surface moves the reader.
           *
           * Only a surface paged by load has to be scrolled back, because its
           * feed drops what has scrolled far above and nothing else re-mounts
           * it. A surface paged by position already holds every page, so
           * picking one keeps the reader where they were — asked for on the
           * comments, the related rail, and the home, subscription and search
           * feeds. */
          scrollsBack: scrollsBack(rule),
          //: Which service load the reader is on, and how many have arrived.
          batch: decision.batch,
          batches: decision.batches,
          arrived: decision.arrived,
          slid: decision.slid || false,
        };

        /* One box, placed; its contents rebuilt only when they would differ.
         *
         * The signature matters as much as the box: writing the row on every
         * pass is a mutation this behaviour's own observer sees, which at frame
         * coalescing is a loop that never settles. It is the same trap the
         * sibling buttons fell into, reached from the other side. */
        const boxes = [...document.querySelectorAll(`[${PAGER_BOX}="${rule.id}"]`)];
        for (const extra of boxes.slice(1)) extra.remove();
        let box = boxes[0];
        const canNext = !exhausted;
        /* The reader can only be on a page that exists. A pointer past the end
         * draws a row with nothing in ink, and the site dropping loads can
         * reach that state without any press at all. Written back, so the next
         * press counts from where they actually are. */
        const have = Math.max(1, decision.batches || 1);
        let here = pages.get(rule.id);
        /* The reader asked for a page that did not exist. If it does now, that
         * is where they go — whoever is running by then. */
        const wanted = pages.want(rule.id);
        if (wanted && wanted <= Math.min(have, maxPages(rule))) {
          here = wanted;
          pages.set(rule.id, here);
          pages.setWant(rule.id, 0);
        } else if (wanted && wanted > maxPages(rule)) {
          //: Past the ceiling is not a page they can have; forget the ask
          //: rather than holding it for ever.
          pages.setWant(rule.id, 0);
        }
        if (here > have) {
          here = have;
          pages.set(rule.id, here);
        }
        const upTo = Math.min(Math.max(decision.batches || 1, 1), maxPages(rule));
        const want = `${here}/${upTo}/${canNext ? 1 : 0}/${pageKey}`;

        //: Nothing to navigate and nothing to fetch: the row would be one
        //: number and no way out of it, which is furniture rather than a control.
        if (!canNext && upTo <= 1) {
          box?.remove();
          continue;
        }
        if (!box) box = pagerBox(rule);
        /* Rebuilt when the signature changes OR when the box no longer holds
         * what that signature claims.
         *
         * The signature alone was not enough: these feeds re-render by cloning
         * subtrees, and measured on the live Following feed the Next button
         * ended up outside the box with an unmarked parent while the box still
         * said it contained one. The row then offered numbers and no way
         * forward. Checking the contents costs two queries and cannot loop,
         * because a refill makes the condition false. */
        const numbersIn = box.querySelectorAll(`[${PAGER_PAGE}]`).length;
        const nextIn = !!box.querySelector(`[${PAGER_MARK}]`);
        const intact = numbersIn === upTo && nextIn === canNext;
        if (box.dataset.utaRow !== want || !intact) {
          fillRow(rule, box, here, decision.batches || 1, canNext);
        }
        /* A clone of THIS rule's button outside its row is litter, and it
         * answers presses the row no longer owns.
         *
         * Scoped to the rule, which it was not: `[data-uta-pager]` matches
         * every pager on the page, so on a watch page the related rail's pass
         * deleted the comments' Next button and the comments pass deleted the
         * rail's. Whichever ran last kept its own, and the other was left as a
         * row of numbers with no way forward — reported as Load more not
         * working on the related column and as comments being unable to reach
         * the next page, which were the same line of code. */
        for (const stray of document.querySelectorAll(`[${PAGER_MARK}="${rule.id}"]`)) {
          if (!box.contains(stray)) stray.remove();
        }
        if (misplaced(rule, box, visible)) place(rule, box, visible);

        cropAfter(rule, box);
      }
      publish();
    };

    sync();
    let pending = null;
    let dirty = false;
    /* Coalesced to the next animation frame, not a 300ms timer.
     *
     * The timer is how long the document stays as tall as everything the site
     * has loaded before the cap shrinks it back, and scroll anchoring reacts to
     * layout. Measured with the timer, scrolling the Following feed: height
     * oscillating 11,898 -> 6,420, 15,803 -> 6,186 and 10,802 -> 5,463, worst
     * single shrink 9,617px, and the reader's offset pulled back 583px. With
     * the control off the worst shrink is 626px, which is the site's own
     * unmounting. A frame callback runs before the browser paints, so the tall
     * layout is never one the reader's position is resolved against.
     *
     * Our own hides are attribute and style writes, which this observer does
     * not watch, and our own button and capped marks are ignored below, so a
     * pass cannot feed itself. */
    const ours = (n) =>
      n.nodeType === 1 &&
      (n.hasAttribute(PAGER_MARK) || n.hasAttribute(CAPPED_MARK));
    const obs = new MutationObserver((records) => {
      let touched = false;
      for (const r of records) {
        if ([...r.addedNodes].some((n) => !ours(n)) ||
            [...r.removedNodes].some((n) => !ours(n))) {
          touched = true;
          break;
        }
      }
      if (!touched) return;
      /* A mutation arriving while a frame is already pending must not be
       * dropped. `if (pending) return` alone lost it: the queued pass had
       * already read the DOM, so the posts that arrived after it stayed
       * uncapped until some later mutation happened to schedule another pass.
       * Live, that showed as mounted posts climbing 25 -> 33 -> 40 while the
       * capped count lagged at 21 -> 29 -> 36. */
      dirty = true;
      if (pending) return;
      const run = () => {
        pending = null;
        dirty = false;
        sync();
        if (dirty && !torndown) pending = requestAnimationFrame(run);
      };
      pending = requestAnimationFrame(run);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });

    return () => {
      torndown = true;
      obs.disconnect();
      if (pending) cancelAnimationFrame(pending);
      sheet.remove();
      document.querySelectorAll(`[${RESERVE_MARK}]`).forEach((el) => el.remove());
      document.documentElement.removeAttribute(PAGER_STATE);
      document.querySelectorAll(`[${PAGER_MARK}]`).forEach((b) => b.remove());
      document.querySelectorAll(`[${PAGER_BOX}]`).forEach((b) => b.remove());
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
    // Per view, not per path: the two home feeds differ in what they send, so a
    // boundary found on one is not a boundary on the other.
    const key = E.viewKey(location.pathname, location.search, pack && pack.viewParams);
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
  const STORIES_MARK = "data-uta-stories";
  const STORIES_ITEM = "data-uta-story";
  const STORIES_STATE = "data-uta-stories-state";
  const STORIES_RING = "data-uta-story-ring";
  const STORIES_NAME = "data-uta-story-name";
  const STORIES_COMPOSE = "data-uta-story-compose";
  const STORIES_COMPOSE_GLYPH = "data-uta-story-compose-glyph";
  //: On the row this control adds on its own, so switching it off takes back
  //: exactly what it added.
  const STORIES_COMPOSE_LIST = "data-uta-story-compose-row";
  /* How long the tile's observer waits before looking again. The same 300ms
   * the stories row's own observer uses: long enough that a burst of feed
   * mutations costs one pass, short enough that a rebuilt tray gets its tile
   * back before a reader reaches for it. */
  const COMPOSE_SETTLE_MS = 300;
  //: Carries the username, so a check can tell "the face fell back" from "the
  //: wrong item fell back".
  const STORIES_INITIAL = "data-uta-story-initial";
  //: How long the one request is given. Measured at 319-461 ms over six
  //: consecutive calls (tools/uat/scratch_ig_tray_stability.py), so this is an
  //: order of magnitude of slack. Past it the reader gets no row, rather than a
  //: fetch left pending for the life of the page.
  const STORIES_TIMEOUT_MS = 8000;

  /* The native tray, measured off Instagram's own DOM and canvas on 2026-11-23
   * by tools/uat/native_tray_geom.py, on the signed-in feed at `/`. The reader
   * asked for the row to be identical to the one they already know, so every
   * number here is a measurement and not a taste: the container 630x124, the
   * item 90x102 on a 104px pitch, the avatar 74x74 with the circle on its
   * parent rather than on the image, the ring box 89x89 concentric with it, the
   * name 12px/16px in a fixed 66px box (66x16 on 4 of 4 items, long names and
   * short), and the system font stack.
   *
   * The ring is a LINEAR gradient, not a conic one. Sampled at 24 angles on the
   * stroke's own radius, the colour is symmetric about the 45°–225° axis —
   * 0° and 90° agree to 1/255, 135° and 315° to 1/255, 180° and 270° to 2/255 —
   * and no conic gradient is symmetric about an axis. The stops below are those
   * samples, each placed at (1 + cos(θ − 45°)) / 2 along it, which is why they
   * bunch towards the purple end. A radial alpha sweep puts the stroke between
   * r=40 and r=42.5 of the 89px box, so the mask is an annulus there and the
   * ring is transparent inside it — a disc in the page's colour would be a
   * white hole on a dark-mode feed. */
  const STORY = {
    item: 90,
    itemHeight: 102,
    //: One item's left edge to the next's, measured at one distinct value of 104
    //: across all eleven intervals of a 12-item native tray (r4_pitch.py). The
    //: item is 90 wide, so 14px of air sits between two faces. Laid end to end
    //: the row reads as a strip rather than as a tray.
    pitch: 104,
    ring: 89,
    ringInner: 40,
    ringOuter: 42.5,
    avatar: 74,
    nameWidth: 66,
    /* Where the item's 12px of slack goes. Native puts the avatar at 4..78 and
     * the name at 86..102, flush to the bottom (r4_vstack.py): 8px of air
     * between face and name and none below it. Centring 74+16 in 102 instead
     * puts the name at 80..96, which leaves the face touching it, 6px of dead
     * space under it, and the 89px ring box overlapping the name by 7.5px —
     * a ray straight down at the stroke's radius reads name ink instead of ring.
     * With these the ring runs -3.5..85.5 and clears the name by 0.5px, and the
     * name's own 16px line-height carries it to the item's 102. Both numbers
     * sit on the avatar cell: native's name element carries no margin. */
    avatarTop: 4,
    nameTop: 86,
    ink: "rgb(12, 16, 20)",
    //: A seen account's username, which Instagram greys where it keeps the ink
    //: for an unseen one. 4.93:1 against the rgb(255,255,255) measured behind
    //: the name on the light feed, so it still reads.
    inkSeen: "rgb(106, 113, 122)",
    //: The flat ring Instagram draws for a story already seen, and the tile a
    //: missing face falls back to. One measured grey, used for both.
    seen: "rgb(219, 223, 228)",
    sans: '-apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  };
  /* Instagram's own values on a dark feed, measured against its tray with
   * `prefers-color-scheme: dark` emulated (tools/uat/r6_dark_native.py):
   * background rgb(12,16,20), unseen name rgb(245,245,245) at 17.51:1, seen
   * name rgb(168,168,168) at 8.03:1, and the flat seen ring rgb(39,43,50).
   *
   * Without this the row shipped the light ink unconditionally and the unseen
   * username — the one thing the row exists to surface — was painted
   * rgb(12,16,20) on a rgb(12,16,20) background: contrast 1.00, invisible,
   * while the deliberately de-emphasised seen names stayed readable. The
   * unseen ring is NOT here: its gradient is opaque where the stroke is and
   * transparent inside, so it reads the same on either theme, which is why the
   * mask is an annulus rather than a disc. */
  const STORY_DARK = {
    ink: "rgb(245, 245, 245)",
    inkSeen: "rgb(168, 168, 168)",
    seen: "rgb(39, 43, 50)",
  };

  /* Which palette the feed is in, read off the page rather than off
   * `prefers-color-scheme`.
   *
   * Instagram has its own appearance setting, so a reader can be on a dark feed
   * with the OS in light mode; a media query would then paint a light row onto
   * a dark page. The background the row is actually drawn against answers both
   * cases at once, and answering it the same way the row is drawn is what
   * "identical" means here.
   *
   * No hysteresis, because the input is not continuous in practice: the two
   * measured backgrounds are rgb(255,255,255) and rgb(12,16,20), relative
   * luminance 1.0 and 0.006, with nothing in between to oscillate around. Both
   * edges are checked in test/stories.test.html. A theme changed after the row
   * is drawn is picked up on the next redraw, not instantly. */
  const DARK_LUMA_BELOW = 0.5;

  function channelLuma(v) {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  /** The nearest ancestor background that is not transparent, as [r,g,b]. */
  function paintedBehind(el) {
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      let bg = "";
      try {
        bg = getComputedStyle(node).backgroundColor || "";
      } catch {
        return null;
      }
      const m = bg.match(/rgba?\(([^)]+)\)/);
      if (!m) continue;
      const parts = m[1].split(",").map((n) => parseFloat(n));
      if (parts.length > 3 && parts[3] === 0) continue; // transparent: keep going
      if (parts.length >= 3 && parts.every((n) => Number.isFinite(n))) {
        return [parts[0], parts[1], parts[2]];
      }
    }
    return null;
  }

  /** Instagram's palette for the theme the feed is actually in. */
  function feedPalette(anchor) {
    const rgb = paintedBehind(anchor || document.body);
    // A background we cannot read is treated as light, which is what the row
    // shipped as: the failure direction is the one already in the field.
    if (!rgb) return STORY;
    const luma =
      0.2126 * channelLuma(rgb[0]) +
      0.7152 * channelLuma(rgb[1]) +
      0.0722 * channelLuma(rgb[2]);
    return luma < DARK_LUMA_BELOW ? { ...STORY, ...STORY_DARK } : STORY;
  }

  //: The middle of the stroke: where the ring's colour was read.
  STORY.ringRadius = (STORY.ringInner + STORY.ringOuter) / 2;
  //: Derived, so the two measured edges stay the only numbers to keep true.
  STORY.itemGap = STORY.pitch - STORY.item;
  STORY.faceGap = STORY.nameTop - STORY.avatarTop - STORY.avatar;

  /* The native stroke's colour, read off its canvas at 15° steps from the
   * gradient's own axis to the other end of it (225° round to 45°, with 0°
   * straight up and clockwise). The other half of the circle repeats these to
   * within 2/255, which is what identified the gradient as linear.
   */
  const STORY_RING_SAMPLES = [
    [225, "255,198,0"], [210, "255,191,0"], [195, "255,178,0"], [180, "255,158,0"],
    [165, "255,130,0"], [150, "255,90,27"], [135, "255,44,67"], [120, "254,1,107"],
    [105, "238,1,140"], [90, "225,0,169"], [75, "214,0,189"], [60, "211,0,197"],
    [45, "211,0,197"],
  ];

  /**
   * Those samples as a CSS gradient.
   *
   * Each sample sits where that point of the ring projects onto the gradient's
   * axis: p = ½ + cos(θ − 45°)·r / L. L is the axis's own length, and for a 45°
   * gradient on a square box that is the box's DIAGONAL, side·√2 — not the
   * side. Measured with the √2 left out, the row's ends came back 50/255 short
   * of the native yellow and 35/255 short of its purple, because every stop had
   * been pushed towards the middle; with it in, the worst channel difference
   * over 24 angles is single figures.
   */
  const STORY_RING_UNSEEN = (() => {
    const axis = STORY.ring * Math.SQRT2;
    const stops = STORY_RING_SAMPLES.map(([deg, rgb]) => {
      const p = 0.5 + (Math.cos(((deg - 45) * Math.PI) / 180) * STORY.ringRadius) / axis;
      return `rgb(${rgb}) ${(p * 100).toFixed(2)}%`;
    });
    return `linear-gradient(45deg,${stops.join(",")})`;
  })();
  //: The annulus, feathered half a pixel either side so the edge is as smooth
  //: as the canvas stroke it copies.
  const STORY_RING_MASK =
    `radial-gradient(circle,transparent ${STORY.ringInner - 0.4}px,#000 ` +
    `${STORY.ringInner + 0.1}px,#000 ${STORY.ringOuter - 0.1}px,transparent ` +
    `${STORY.ringOuter + 0.4}px)`;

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

  /**
   * Draw the row, and put it above the first post.
   *
   * The tray the reader already knows, rebuilt on the feed Instagram never
   * sends it to: the faces, the gradient ring, the name underneath, at the
   * sizes in `STORY`. The faces come from Instagram's own image CDN, the host
   * the page's own photographs come from, and `E.avatarUrl` refuses any other
   * host rather than loading it — the url arrives in a response body, so the
   * claim about where this row looks cannot rest on that body.
   *
   * The node is built detached and attached in one insertion, so there is no
   * state in which the reader sees half a row.
   */
  /* The tile that opens the story composer.
   *
   * One definition, drawn on two surfaces: first in the injected Following row,
   * and in a row of its own beside Instagram's tray on Home. Every number and
   * colour is the row's — `STORY` and the palette read off the feed — so it
   * sits at the same pitch and the same ink as the faces beside it.
   *
   * The one thing it does not copy is the ring. Instagram's own "Your story"
   * carries no gradient: it is the flat seen ring with a plus, and that is what
   * this draws.
   *
   * A `button`, where the accounts are links. Those have a url; this has
   * nowhere to point, because the composer exists only in a window the service
   * worker opens and puts a User-Agent rule on. A link that cannot be opened in
   * a new tab should not pretend to be one.
   */

  /* The photo is chosen HERE, in the feed, on the reader's own click.
   *
   * Chrome will not open a file picker for a script: measured,
   * `showPicker()` raises NotAllowedError with
   * `navigator.userActivation.isActive === false`. The reader's press on this
   * tile IS a user gesture, and it is the only one available — activation does
   * not cross into another tab. So the picker has to be opened from here, in
   * the same turn as the press, before anything is awaited.
   *
   * The input is thrown away after each use. A single long-lived one left a
   * previous choice in `files`, so a reader who opened the picker and cancelled
   * got the photo they picked last time.
   */
  function pickStoryPhoto() {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      //: What Instagram's own composer accepts, measured off its input. Not
      //: `image/*`: offering a reader a HEIC it will refuse is a worse
      //: experience than not offering it.
      input.accept = "image/jpeg,image/png,image/avif";
      input.style.cssText =
        "position:fixed;left:-9999px;width:1px;height:1px;opacity:0";
      document.body.appendChild(input);
      let done = false;
      const finish = (file) => {
        if (done) return;
        done = true;
        input.remove();
        resolve(file || null);
      };
      input.addEventListener("change", () => finish(input.files && input.files[0]));
      /* A cancelled picker fires `cancel` in current Chrome and nothing at all
       * in older ones, so the promise is also released when the window regains
       * focus with no file. Without that a cancel left this pending for ever
       * and the tile stopped responding. */
      input.addEventListener("cancel", () => finish(null));
      window.addEventListener("focus", () => setTimeout(() => finish(null), 800),
        { once: true });
      input.click();
    });
  }

  //: Bytes, not the File. Extension messaging structure-clones its payload and
  //: a File does not survive the trip, so the photo crosses as base64 and is
  //: rebuilt on the other side.
  async function photoForTransfer(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let s = "";
    //: In chunks: one `apply` over a multi-megabyte array overflows the stack.
    for (let i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return { name: file.name, type: file.type, size: file.size, b64: btoa(s) };
  }

  const composeCell = (P) => {
    const cell = document.createElement("span");
    //: The accounts' geometry exactly. See `avatarCell` for why both margins
    //: sit on this box rather than on the name.
    cell.style.cssText =
      `position:relative;display:flex;align-items:center;justify-content:center;` +
      `width:${STORY.avatar}px;height:${STORY.avatar}px;flex:0 0 auto;` +
      `margin:${STORY.avatarTop}px 0 ${STORY.faceGap}px`;

    const ring = document.createElement("span");
    ring.setAttribute(STORIES_RING, "seen");
    ring.style.cssText =
      `position:absolute;left:50%;top:50%;width:${STORY.ring}px;height:${STORY.ring}px;` +
      `margin:${-STORY.ring / 2}px 0 0 ${-STORY.ring / 2}px;` +
      `background:${P.seen};` +
      `-webkit-mask-image:${STORY_RING_MASK};mask-image:${STORY_RING_MASK};` +
      `pointer-events:none`;
    cell.appendChild(ring);

    const clip = document.createElement("span");
    clip.style.cssText =
      `display:flex;align-items:center;justify-content:center;` +
      `width:${STORY.avatar}px;height:${STORY.avatar}px;` +
      `border-radius:50%;overflow:hidden;background:${P.seen}`;
    /* The plus at the weight the initial tile uses for a letter, so an empty
     * face reads as the same kind of thing. The name is on the button, not
     * here, or a screen reader announces the tile twice. */
    const plus = document.createElement("span");
    plus.setAttribute(STORIES_COMPOSE_GLYPH, "1");
    plus.setAttribute("aria-hidden", "true");
    plus.textContent = "+";
    plus.style.cssText = `display:block;font:400 30px/1 ${STORY.sans};color:${P.ink}`;
    clip.appendChild(plus);
    cell.appendChild(clip);
    return cell;
  };

  const composeItem = (P) => {
    const item = document.createElement("li");
    item.style.cssText = `flex:0 0 ${STORY.item}px;margin:0;padding:0`;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute(STORIES_COMPOSE, "1");
    //: Instagram's own wording for this tile, read off the mobile tray.
    btn.setAttribute("aria-label", "Your story");
    btn.style.cssText =
      `display:flex;flex-direction:column;align-items:center;justify-content:center;` +
      `width:${STORY.item}px;height:${STORY.itemHeight}px;` +
      `background:none;border:0;padding:0;cursor:pointer;font:inherit;` +
      `color:${P.ink}`;
    btn.addEventListener("click", () => {
      /* The picker opens HERE, in this turn.
       *
       * Chrome refuses a file picker to a script — measured, `showPicker()`
       * raises NotAllowedError with `navigator.userActivation.isActive ===
       * false` — and user activation does not cross into another tab. This
       * press is the only gesture there will be, so the photo is chosen in the
       * feed and the window opens afterwards carrying it.
       *
       * Nothing is done to the page either way. The window, its User-Agent
       * rule and the handover belong to the service worker, and a refused ask —
       * a worker that is starting, a permission that was declined — must leave
       * the feed exactly as it was.
       */
      (async () => {
        let file = null;
        try {
          file = await pickStoryPhoto();
        } catch (err) {
          console.warn("[UnTrap for All] could not open the photo picker", err);
          return;
        }
        //: Cancelled. No window: opening one the reader backed out of is worse
        //: than doing nothing.
        if (!file) return;

        let photo = null;
        try {
          photo = await photoForTransfer(file);
        } catch (err) {
          //: The window still opens, just without the photo in it. That is the
          //: behaviour before any of this existed, which is survivable.
          console.warn("[UnTrap for All] could not read the photo", err);
        }

        try {
          const res = await chrome.runtime.sendMessage({
            type: "open-story-composer",
            photo,
          });
          if (res && res.ok === false) {
            console.warn(
              "[UnTrap for All] the story composer did not open:", res.error
            );
          }
        } catch (err) {
          console.warn("[UnTrap for All] could not ask for the composer", err);
        }
      })();
    });
    btn.appendChild(composeCell(P));

    const name = document.createElement("span");
    name.setAttribute(STORIES_NAME, "1");
    name.textContent = "Your story";
    //: The accounts' own name styling at the unseen ink: this tile is not a
    //: story that has been watched, so the greyed ink would misread.
    name.style.cssText =
      `display:block;width:${STORY.nameWidth}px;max-width:100%;overflow:hidden;` +
      `text-overflow:ellipsis;white-space:nowrap;text-align:center;margin-top:0;` +
      `font:400 12px/16px ${STORY.sans};color:${P.ink}`;
    btn.appendChild(name);

    item.appendChild(btn);
    return item;
  };

  /**
   * The tile in a row of its own, beside something the site drew.
   *
   * Home already has Instagram's tray, and the injected stories row is
   * Following-only on purpose — it declares `query=variant=following`, because
   * a second full row beside the native one would duplicate it. So on Home the
   * tile needs somewhere of its own.
   *
   * NOT inside their list. Measured on the signed-in Home feed 2026-12-04 with
   * the tile inserted into `div[data-pagelet='story_tray'] ul`: their items sit
   * on a 104px pitch from left=295 and are positioned by their own code, so our
   * item took a slot that code does not know about — ours and their item [2]
   * both landed at left=295, their 1px sentinel was pushed out to left=2672,
   * and the list's clientWidth collapsed to 91 against the tray's own 630. Two
   * faces on top of each other is not a working page, and this engine has to
   * leave one.
   */
  function composeTile(rules) {
    const MARK = STORIES_COMPOSE_LIST;

    const place = (rule, selector, slot) => {
      if (rule.paths && !E.controlApplies(rule, location.pathname)) return;
      let kin;
      try {
        kin = document.querySelector(selector);
      } catch {
        return; // a bad selector in a rule file disables itself and nothing else
      }
      if (!kin || !kin.parentElement) return;
      /* Already placed, and still in front of what it belongs in front of. The
       * tray is replaced wholesale as the reader moves, so this runs often and
       * has to be cheap and idempotent.
       *
       * Marked per SLOT, not per rule. One control now names several places —
       * Instagram's own tray on Home, the injected row on Following — and a
       * single mark per rule FREEZES THE PAGE: the second placement finds the
       * first one's mark, removes it, inserts its own, the observer fires on
       * that, and the two take turns for ever. Measured: with one mark per rule
       * the content-script suite stops answering and the CDP socket times out.
       * It is not a cosmetic difference. */
      const mine = document.querySelector(`[${MARK}="${rule.id}:${slot}"]`);
      if (mine) {
        if (mine.nextElementSibling === kin) return;
        mine.remove();
      }

      //: Read off the surface it will sit on, before it is in the document,
      //: the way the row reads it: Instagram's ink for the reader's theme.
      const P = feedPalette(kin.parentElement);
      const row = document.createElement("nav");
      row.setAttribute(MARK, `${rule.id}:${slot}`);
      row.setAttribute("aria-label", "Your story");
      row.style.cssText = "display:block;margin:0;padding:0";
      const list = document.createElement("ul");
      list.style.cssText =
        `list-style:none;margin:0;padding:11px 0;display:flex;` +
        `gap:${STORY.itemGap}px`;
      list.appendChild(composeItem(P));
      row.appendChild(list);
      kin.parentElement.insertBefore(row, kin);
    };

    const run = () => {
      for (const rule of rules) {
        //: One tile per place the rule names. A feed shows one of them: the
        //: native tray on Home, the injected row on Following.
        for (const [slot, selector] of (rule.before || []).entries()) {
        try {
          place(rule, selector, slot);
        } catch (err) {
          /* Named, and one rule's failure does not stop the next. A throw here
           * was silent once: the tile's helpers lived in another closure and
           * the ReferenceError left no tile and no word about it. */
          console.warn("[UnTrap for All] could not place the story tile", err);
        }
        }
      }
    };

    run();
    /* The tray is rebuilt on navigation and on its own paging, so one pass at
     * setup loses the tile within seconds.
     *
     * COALESCED, on a trailing timer, the way every other observer in this file
     * is. Calling straight through ran four `document.querySelector` passes
     * over the whole document for every mutation batch Instagram produced, and
     * a feed being scrolled produces them without pause — so the extension
     * spent the main thread on itself, which is scroll jank it caused. */
    let pending = null;
    const obs = new MutationObserver(() => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        run();
      }, COMPOSE_SETTLE_MS);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });

    return () => {
      obs.disconnect();
      if (pending) clearTimeout(pending);
      document.querySelectorAll(`[${MARK}]`).forEach((el) => el.remove());
    };
  }

  function storiesRow(rules) {
    let torndown = false;
    /* What this behaviour decided, for the validation report — and only where
     * it decided something. A control that is off this view publishes nothing:
     * the stamp names the extension, and writing it onto the page's own <html>
     * on every load of the algorithmic feed put an identifying attribute on a
     * surface where the control does nothing and asks for nothing. The report
     * does not lose the fact — `off-feed` is the engine's answer to
     * `queryMatches`, which src/shared/probe.js now asks for itself rather than
     * reading it back off the page. */
    const stamp = {};
    const publish = () => {
      if (torndown) return;
      try {
        if (!Object.keys(stamp).length) {
          document.documentElement.removeAttribute(STORIES_STATE);
          return;
        }
        document.documentElement.setAttribute(STORIES_STATE, JSON.stringify(stamp));
      } catch {}
    };

    /* The account's first character, on the measured grey.
     *
     * A face that will not load must leave something readable rather than a
     * hole: the item keeps its 74px circle, its ring and its name, and loses
     * only the photograph. Built fresh on each call because the same node
     * cannot sit in two items. */
    const initialTile = (story, P) => {
      const tile = document.createElement("span");
      tile.setAttribute(STORIES_INITIAL, story.username);
      tile.textContent = (story.username[0] || "?").toUpperCase();
      tile.style.cssText =
        `display:flex;align-items:center;justify-content:center;width:100%;height:100%;` +
        `font:400 30px/1 ${STORY.sans};color:${P.ink}`;
      return tile;
    };

    /* The ring, the clip and the face, concentric.
     *
     * The ring is absolutely positioned and 15px wider than the cell on
     * purpose: the native canvas is 89px behind a 74px avatar, so the layout
     * box is the avatar's and the ring overhangs it. A ring inside the clip
     * would be a ring the clip ate. */
    const avatarCell = (story, P) => {
      const cell = document.createElement("span");
      /* Both margins are the item's slack, not decoration. The ring is centred
       * on this box, so the 4px above moves the ring with the face and keeps
       * its 0.5px of clearance over the name. The 8px below belongs here and
       * not on the name: native's name carries no margin at all, and the air
       * is inside its 86-tall avatar wrapper. Two margins hold the same four
       * edges with one node fewer. */
      cell.style.cssText =
        `position:relative;display:flex;align-items:center;justify-content:center;` +
        `width:${STORY.avatar}px;height:${STORY.avatar}px;flex:0 0 auto;` +
        `margin:${STORY.avatarTop}px 0 ${STORY.faceGap}px`;

      const ring = document.createElement("span");
      ring.setAttribute(STORIES_RING, story.unseen ? "unseen" : "seen");
      ring.style.cssText =
        `position:absolute;left:50%;top:50%;width:${STORY.ring}px;height:${STORY.ring}px;` +
        `margin:${-STORY.ring / 2}px 0 0 ${-STORY.ring / 2}px;` +
        `background:${story.unseen ? STORY_RING_UNSEEN : P.seen};` +
        `-webkit-mask-image:${STORY_RING_MASK};mask-image:${STORY_RING_MASK};` +
        `pointer-events:none`;
      cell.appendChild(ring);

      const clip = document.createElement("span");
      clip.style.cssText =
        `display:block;width:${STORY.avatar}px;height:${STORY.avatar}px;` +
        `border-radius:50%;overflow:hidden;background:${P.seen}`;
      cell.appendChild(clip);

      if (!story.avatar) {
        clip.appendChild(initialTile(story, P));
        return cell;
      }
      const img = document.createElement("img");
      //: The link carries the accessible name, so an alt here would announce
      //: every account twice.
      img.alt = "";
      img.decoding = "async";
      img.style.cssText =
        `display:block;width:${STORY.avatar}px;height:${STORY.avatar}px;` +
        `object-fit:cover;border-radius:0`;
      img.addEventListener(
        "error",
        () => {
          if (img.parentElement === clip) clip.replaceChild(initialTile(story, P), img);
        },
        { once: true }
      );
      img.src = story.avatar;
      clip.appendChild(img);
      return cell;
    };

    const build = (rule, stories) => {
      /* Read before the row is in the document, off the surface it will be
       * drawn onto, so the names are Instagram's own ink for the theme the
       * reader is actually in rather than the light ink unconditionally. */
      const P = feedPalette(document.querySelector(rule.scope || "main"));
      const row = document.createElement("nav");
      row.setAttribute(STORIES_MARK, rule.id);
      /* The landmark's name is what the row IS, not what a switch is called.
       * Instagram's own tray carries no name at all, which is the one place
       * this row deliberately does more than copy it. */
      row.setAttribute("aria-label", rule.name || "Stories");
      //: The container Instagram ships: block, no padding, no margin, no
      //: background, nothing clipped at this level.
      row.style.cssText = "display:block;margin:0;padding:0;overflow-x:visible";

      /* The 22px the native container's 124px height holds over its 102px
       * items, and the scroller. Instagram pages its tray with an arrow
       * button; this scrolls, which reaches the same accounts with no state to
       * get wrong, and nothing is unreachable either way.
       *
       * `scrollbar-width:none` is load-bearing, not taste. Items are
       * `flex:0 0 90px` and never shrink, so six unmuted accounts already
       * overflow a 470px column and the scroller is always scrolled. Where the
       * platform draws a space-consuming scrollbar instead of an overlay one,
       * `height:auto` adds it to the box: measured on the live row with a
       * space-taking scrollbar forced on, the band went from 124 to 139, which
       * is the one number this row exists to match. Wheel, trackpad and
       * keyboard focus all still scroll it, as they do on Instagram's own tray,
       * which draws no scrollbar either. */
      const list = document.createElement("ul");
      list.style.cssText =
        `list-style:none;margin:0;padding:11px 0;display:flex;` +
        `gap:${STORY.itemGap}px;scrollbar-width:none;` +
        `overflow-x:auto;overscroll-behavior-x:contain`;

      for (const story of stories) {
        const item = document.createElement("li");
        item.style.cssText = `flex:0 0 ${STORY.item}px;margin:0;padding:0`;

        /* An `<a>` where the native item is a `div`, which is the one element
         * this row does not copy. Instagram's item is a button into a modal
         * this extension does not have; a story is reachable here only by url,
         * so the link is what the route needs — and it brings keyboard focus,
         * middle-click and copy-link with no script of its own. Geometry and
         * label are the native item's either way. */
        const link = document.createElement("a");
        link.setAttribute(STORIES_ITEM, story.unseen ? "unseen" : "seen");
        link.href = story.href;
        /* The unseen state in the accessible name as well as in the ring: a
         * ring is not a fact a screen reader can read. The wording is
         * Instagram's own, measured off the native item's aria-label —
         * "Story by <user>, not seen" and "Story by <user>, seen". */
        link.setAttribute(
          "aria-label",
          `Story by ${story.username}, ${story.unseen ? "not seen" : "seen"}`
        );
        link.style.cssText =
          `display:flex;flex-direction:column;align-items:center;justify-content:center;` +
          `width:${STORY.item}px;height:${STORY.itemHeight}px;` +
          `text-decoration:none;color:${P.ink}`;
        /* A plain left click hops through the tray so the story chains; every
         * other way of using a link is left alone, which is why this is an `a`
         * with a real href and not a button. A modified click, a middle click
         * and Copy link address all still go straight to the story — one
         * account, no chain, which is what that url can do.
         *
         * The href is the fallback, not the plan: if storage is denied the
         * preventDefault never happens and the link behaves as a link. */
        link.addEventListener("click", (e) => {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          try {
            sessionStorage.setItem(HOP_KEY, story.username);
          } catch {
            return; // no storage, no hop: the plain link still works
          }
          /* If something else has already handled this click, it owns it; the
           * page is not taken away underneath it. The marker is still set, so
           * a caller that navigates itself gets the chain. */
          if (e.defaultPrevented) return;
          e.preventDefault();
          location.assign("/");
        });
        link.appendChild(avatarCell(story, P));

        const name = document.createElement("span");
        name.setAttribute(STORIES_NAME, "1");
        name.textContent = story.username;
        name.style.cssText =
          `display:block;width:${STORY.nameWidth}px;max-width:100%;overflow:hidden;` +
          `text-overflow:ellipsis;white-space:nowrap;text-align:center;margin-top:0;` +
          `font:400 12px/16px ${STORY.sans};` +
          `color:${story.unseen ? P.ink : P.inkSeen}`;
        link.appendChild(name);

        item.appendChild(link);
        list.appendChild(item);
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
      if (!E.queryMatches(location.search, rule.query)) continue;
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
    /* A hop to the tray outranks a redirect away from it, or the story the
     * reader asked for never opens. One navigation only: the marker is cleared
     * as soon as the tray is clicked or the wait runs out, so the next load
     * redirects as usual. */
    if (runStoryHop()) return;

    /* Only on a host this pack names.
     *
     * An Instagram bio link is `https://l.instagram.com/?u=<destination>`, and
     * that pathname is `/` — which `land_on_following` matches. Firing there
     * replaced the shim's url and lost the destination: the reader was refused
     * somewhere they had chosen to go, which is the line this product holds.
     * `l.instagram.com` is not a host the pack declares. */
    const to = E.hostAllowsRedirect(pack, location.hostname)
      ? E.resolveRedirect(b.redirects, here)
      : null;
    if (to) {
      location.replace(to + location.hash);
      return;
    }

    if (b.stopAutoplay?.length) cleanupBehaviours.push(stopAutoplay(b.stopAutoplay));
    if (b.blockScroll?.length) cleanupBehaviours.push(blockScroll(b.blockScroll));
    if (b.blockHops?.length) cleanupBehaviours.push(blockHop(b.blockHops));
    if (b.textHides?.length) cleanupBehaviours.push(textHider(b.textHides));
    if (b.paginations?.length) cleanupBehaviours.push(paginator(b.paginations));
    if (b.ancestorHides?.length) cleanupBehaviours.push(ancestorHider(b.ancestorHides));
    if (b.labelCuts?.length) cleanupBehaviours.push(labelCutter(b.labelCuts));
    if (b.storiesRows?.length) cleanupBehaviours.push(storiesRow(b.storiesRows));
    if (b.composeTiles?.length) cleanupBehaviours.push(composeTile(b.composeTiles));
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
