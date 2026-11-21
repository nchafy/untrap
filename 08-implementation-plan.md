# Implementation plan — UnTrap for All

2026-11-02. The build spec for `extension/`. Decisions are final unless noted; what is deliberately out of scope is listed in §6 so it is not mistaken for an omission.

## 1. What it is

A Manifest V3 browser extension that applies the six-operator grammar from [05-transferable-patterns.md](05-transferable-patterns.md) to YouTube, Reddit, LinkedIn and Instagram on the web. Controls come from [07-control-catalogue.md](07-control-catalogue.md). Every control is independently togglable; presets are starting points, never the only path.

**The product line, from the user's own direction:** friction, never denial. A control may cost time, a keystroke or a moment's thought. It must always let you through. No blocks, no session caps, no cooldowns — see §6.

## 2. Architecture decisions

**D1. Selectors live in data, not code.** `rules/<app>.json` holds every control: id, operator, selectors, which screens it affects, preset membership, and whether the selector is sourced or unverified. The engine knows nothing app-specific. This is the lesson from UnTrap, which ships its option catalogue as a separately-fetchable signed artifact so selector fixes do not need a store review ([05](05-transferable-patterns.md) §5). Remote fetch is not built yet; the split that makes it possible is.

**D2. Most operators compile to CSS, injected before first paint.** `HIDE`, `DEGRADE`, `UNCOUNT` and most of `LIMIT` are pure CSS. The engine compiles enabled controls into one stylesheet and injects it at `document_start`. This matters: a shortcut visible for 200 ms is a shortcut that fired ([04](04-untrap-friction-audit.md) §2). Only `REDIRECT` and parts of `DISABLE` need JavaScript.

**D3. `LIMIT` needs no counting code.** Two CSS forms cover it. Killing an infinite feed is `display:none` on the continuation sentinel — the element the page's own observer watches to fetch the next batch, which is exactly how UnTrap does it. Capping a feed is `:nth-child(n+N){display:none}`. No MutationObserver, no counters.

**D4. Fail open.** A missing selector, a failed rules load or a thrown error leaves the page untouched. The failure mode of this extension is "the app looks normal", never "the app is broken".

**D5. Storage is local and the extension is silent on the network.** No host permissions beyond the four sites, no analytics, no remote calls. Time logging (§5) never leaves the device.

**D6. One stylesheet per frame, rebuilt on settings change.** Settings changes re-inject rather than reload, so toggling in the options page updates open tabs live.

## 3. Operators, mapped to mechanism

| Operator | Mechanism | Notes |
|---|---|---|
| `HIDE` | CSS `display:none` | the bulk of every rule pack |
| `DEGRADE` | CSS `filter: grayscale(1) blur(Npx); opacity` | blur radius is a user setting |
| `UNCOUNT` | CSS `display:none` on the counter element only | separate operator so counts can be dropped without losing the control they sit on |
| `LIMIT` | CSS on the sentinel, or `:nth-child(n+N)` | see D3 |
| `DISABLE` | JS | autoplay: pause and clear `autoplay` on `<video>`; swipe streams: `preventDefault` on `wheel`/`touchmove`; capture phase, passive:false |
| `REDIRECT` | JS at `document_start` + history patch | SPA navigation means a one-shot check is not enough; `pushState`/`replaceState` are wrapped and `popstate` is listened for |

## 4. Layout

```
extension/
  manifest.json          MV3, host access limited to the four sites
  rules/<app>.json       control definitions — the editable surface
  src/shared/            engine (compile + apply), store (settings + presets)
  src/content/early.js   document_start: compile and inject CSS
  src/content/behave.js  document_start: REDIRECT and DISABLE
  src/background/sw.js   old.reddit redirect, time logging, gate decisions
  src/gate/              opening delay and entry confirmation
  src/options/           the catalogue UI, presets, time report
  test/                  fixtures + headless assertions
```

## 5. Time logging

The one gap every surveyed tool leaves open. Without it you cannot see substitution between apps, which is the clearest null result in this literature ([10.1371/journal.pone.0272416](https://doi.org/10.1371/journal.pone.0272416)), nor notice your own settings decaying ([10.1145/3411764.3445695](https://doi.org/10.1145/3411764.3445695)).

Implementation: the service worker attributes active seconds to the focused tab's app on a heartbeat, keyed by local date. Totals are shown in the options page across all four apps side by side. Local only, clearable, and it counts *all four* so the comparison is possible.

## 6. Deliberately out of scope

**Refusal controls — excluded by the product line, not by difficulty.** Temporary blocks, scheduled blocks, session duration caps, inter-session cooldowns. These are the best-evidenced family in the literature ([02](02-literature-review.md) §5.3), so dropping them gives up real measured effect. The reason to drop them anyway: a tool whose thesis is that path length is the lever has no business locking the door, and a refusal is the first thing a motivated user routes around.

**Deferred, with reasons:**

- *Instagram Reels `REDIRECT`* — no non-capture shell is known to exist. Unlike YouTube there is nothing to redirect to, so Instagram's Reels screen cannot be fully fixed ([06](06-four-apps.md) §4).
- *Instagram Stories auto-advance* — the advance is internal to the player with no stable hook found.
- *LinkedIn "hide posts from people you don't follow"* — needs per-post content classification, not a selector.
- *Reddit comment-depth cap* — expressible in CSS but brittle across both shells; the collapse control covers most of the value.
- *Remote rules fetch and signing* — the data/code split exists so this is additive later.
- *Native apps* — unreachable by construction. For anyone whose use is mostly in-app, this extension reaches the minority of the behaviour.

## 7. Honest status of selectors

Selectors tagged `"sourced": true` come from the News Feed Eradicator sitelist at pinned commit [`49c9b89`](https://github.com/jordwest/news-feed-eradicator/tree/49c9b898c60fd683a064a558585c5e3fc0d09af7/src/sitelist) or from the shipped UnTrap v12.4 package. Everything else is `"sourced": false`: the *surface* is real and named, but the selector is my best construction and has not been checked against the live DOM.

This is the known weak point. Instagram is worst — its class names are generated (`div.xw7yly9`), so expect breakage there regardless of effort ([06](06-four-apps.md) §5). The mitigation is D1 plus D4: rules are one editable file, and a wrong selector does nothing rather than breaking the page. `test/` verifies the engine against fixtures built from the selectors; it cannot verify the selectors against the real sites.
