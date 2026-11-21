# Validation status

Build 0.13.0, 75 controls across four apps.

Success criterion: a change counts as done when it is **validated to work in a
browser**, not when it compiles.

This file records what has been measured against real markup, and what has not.

What the **installed extension** was observed to do, which is a different
question and needs a different launcher, is in [UAT.md](UAT.md).

## Method

Measurement runs against a signed-in browser over the DevTools protocol.

```
bash tools/launch-profile.sh                 # dedicated profile, NO extension
python3 -I tools/launch-with-extension.py    # dedicated profile, extension installed
python3 -I tools/cdp.py sweep                # every app, every page, one report
python3 -I tools/cdp.py sweep --app linkedin # one app
python3 -I tools/cdp.py eval --url URL --js FILE   # measure candidate anchors
```

The two launchers answer different questions, and mixing them up is how a dead
control reads as a pass. `launch-profile.sh` cannot load the extension —
Google Chrome refuses `--load-extension` — so a sweep through it measures only
whether a selector matches live markup. `launch-with-extension.py` installs the
unpacked extension over the DevTools Extensions domain, which requires
`--remote-debugging-pipe`; the same call over `--remote-debugging-port` returns
an extension id and installs nothing. Only the second one can show that a
control *did* something.

`sweep` writes `test/captures/browser-sweep.txt`. `eval` runs a script against a
live page and prints what it returns, which is how an anchor gets chosen from
measured markup instead of a remembered class name.

A dedicated Chrome profile is what makes this possible at all: Chrome 136+
refuses remote debugging on the default profile, and copying the real profile's
cookie database is not a reasonable thing to do for a debugging loop. The
profile persists, so the four accounts stay signed in between runs.

**The debugging port gives any local process full control of that browser,
including its sessions.** It is bound to loopback by Chrome. Keep the profile to
the accounts needed for validation, and close the browser when not sweeping.

### What the harness refuses to do

Each of these was a real false result before it was fixed.

| Guard | Why |
|---|---|
| Waits for the element count to stop growing, and prints `WARNING ... still building` if it never does | A run that measured YouTube search at 2,364 nodes and one that measured it at 11,074 both looked successful. The short one reported six working controls as broken. |
| Emulates focus on every page it measures, and refuses to measure if the call fails | A background tab renders less: YouTube's home settled at 2,456 nodes unfocused against 5,485 focused, and the short render reported five working controls as broken. `Emulation.setFocusEmulationEnabled` turns both `hasFocus()` and `visibilityState` around without raising the window, measured at 5,338 nodes against 2,789 on the same page unemulated. It is re-sent after every navigation, because a cross-origin hop swaps the renderer and the emulation does not cross with it. |
| Scrolls to 60% before measuring, and does not scroll back | Most of these surfaces are built on approach. Returning to the top discards virtualised search results. |
| Pins a 1600×1200 viewport | Reddit collapses its left navigation when narrow, which removed surfaces a desktop reader does see. |
| Reconnects once if the DevTools client is dropped | A renderer swap mid-sweep (`www.reddit.com` to `old.reddit.com`) silently cost every page after it. |
| Reports `absent` rather than `no-match` when a control's `requires` surface is not on the page | Otherwise "this page has no feed" is indistinguishable from "this selector is dead". `requires` names the surface, never the control's own target, so the verdict cannot be self-granted. |
| Reports `absent` for a text rule whose containers exist but carry no label | Containers alone prove nothing: a dead phrase would otherwise read as a pass. |
| Hides only the innermost container carrying a text label | A container matched by text inside it matches at every level above it. On `/mynetwork/` three `main section` elements carried "you may know" and the outermost wrapped the whole page — hiding every match would have wiped the page. Verified live: 2 carried the label, 1 was hidden, the wrapper stayed visible. |
| `tools/validate-offline.py` refuses a capture over 1 day old | A 3-day-old LinkedIn capture reported `uncount_status` as a miss while the live page matched it. Pass `--stale` to accept that a pass there may mean nothing. |

Every one of these guards is exercised by a test that fails when the guard is
removed: `test/probe.test.html` for the verdicts, and `CDP_SETTLE_CAP=0.1
python3 -I tools/cdp.py sweep --app linkedin` for the settle warning, which
then flags all three pages.

## Review findings acted on

A critic was given these files with no access to the authoring context. Fifteen
findings came back; each was verified against the code before anything changed.
All fifteen were real. The runtime ones mattered most:

| Defect | Effect before the fix |
|---|---|
| `storage.onChanged` rebuilt every behaviour on any settings write | The time heartbeat rewrites the whole settings object every 15s while a supported app is focused, so Load-more progress was discarded twice a minute: press Load more three times on YouTube home, and within one heartbeat the feed flashed open and collapsed back to 12. Now only a change to `enabled`, `display` or `gate` rebuilds. |
| `cropAfter`'s inline hide survived the fetch window | `fetchOnePage` cleared only the paginator's stylesheet, so a trailing loader kept its inline `display:none`, had no box, never fired its observer, and the 5s window closed having loaded nothing. Load more showed "Loading…" and added no posts. The window now releases the inline hide too, and `sync()` re-crops after. |
| The button was re-placed whenever it had any next sibling | In normal layout it always does, so `place()` ran every pass; with an anchor that is a positional no-op which still queues mutation records, which the behaviour's own observer saw — a ~3 Hz write loop that never settled for the life of the tab. Position is now compared against the intended one. |
| No button when every first-page item was hidden | With Instagram's suggested-post divider cut hiding all loaded articles, `place()` had nothing to sit after, so the button was built but never attached — the feed dead-ended and leaked one detached node per pass. There is now a container fallback. |
| `lastSentCss` was committed before the worker acknowledged | A rejected `sendMessage` (a terminating service worker answers "could not establish connection") left the guard believing the stylesheet was injected, so no later paint retried. On LinkedIn, whose policy is the only reason that path exists, the page then ran with no stylesheet at all. Now committed on resolve. |
| `paint()`'s failure path cleared only the local stylesheet | The worker's copy stayed applied with nothing able to remove it — the opposite of failing open. It now clears both. |
| `hasLabelElement` never inspected the container itself | LinkedIn's `collapse_posts` matches `main button` whose own text *is* the label, so the control would silently stop working the moment that text was not wrapped in a span. |

A second review pass caught a regression in the first round's own fix, which is
the clearest argument for the practice. The innermost-match filter skipped
already-hidden containers *before* choosing, so on the second scan the inner
module dropped out of the set, the outer section became the only match, and —
because `display:none` does not change `textContent` — the label was still
found on it. LinkedIn's `/mynetwork/` would have gone blank about 250 ms after
load, which is worse than the over-reach it replaced and would have looked
unrelated to load.

Selection now lives in one engine function, `textHideTargets`, used by both the
runtime and the probe, with the hidden-check gating only the hide. Verified on
the live page: scan 1 hides the two real modules, scans 2 and 3 hide nothing,
`main` stays visible and 8 of 10 sections survive. The check is a three-scan
assertion in `test/engine.test.js`; reverting the fix fails it with
`scan 2 hides nothing — ["outer"]`.

`cropAfter` also needed a `fetching` guard: `sealLoaders` released the trailing
loader's inline hide, but a `sync()` on the observer's 300 ms debounce put it
straight back inside the fetch window, so the original Load-more symptom could
return intermittently.

Four were harness defects — the harness agreeing with a control that does
nothing is the worst outcome available, so these are listed with the other
guards above in spirit:

- the probe's ancestor climb was a copy of the engine's that stopped one level
  higher and did not require `stopIfContains`, which the engine treats as a
  refusal to start. A control that hides nothing reported as working over 61% of
  the page. The probe now calls the engine, so they cannot diverge again. No
  shipped rule was affected — the one `ancestorHide` control declares it.
- the probe returned on the pattern matcher instead of OR-ing it with the phrase
  matcher, as the runtime does.
- the pagination probe counted raw matches rather than the `outermost` set the
  runtime caps on, double-counting where `item` lists several generations of a
  name — the same 20-comments-as-40 miscount `outermost` was written to fix.
- `tools/validate-offline.py` wrote a capture even when Chrome failed, giving
  the file a current mtime so the staleness gate waved it through; it also
  returned `"NO RESULT BLOCK"` with exit 0, and interpolated the pathname into a
  script body unescaped. It now refuses to write a failed capture, exits
  non-zero when the reporter does not run, and escapes what it embeds.

## Latest sweep

`test/captures/browser-sweep.txt`, 22 pages, 2 attempts each, 0 unmeasured pages.

**199 works, 32 no-match, 4 absent — and no control gave a different answer on the second attempt.**

| Page | works | no-match | absent |
|---|---|---|---|
| instagram.com/ | 10 | 1 | 0 |
| instagram.com/instagram/ | 5 | 2 | 0 |
| instagram.com/explore/ | 6 | 2 | 0 |
| instagram.com/reels/ | 4 | 2 | 0 |
| linkedin.com/feed/ | 10 | 0 | 1 |
| linkedin.com/search/results/all/ | 2 | 0 | 7 |
| linkedin.com/mynetwork/ | 1 | 1 | 7 |
| reddit.com/ | 8 | 3 | 0 |
| reddit.com/r/programming/ | 7 | 3 | 0 |
| reddit.com/r/programming/comments/… | 8 | 4 | 0 |
| old.reddit.com/r/programming/comments/… | 10 | 2 | 0 |
| old.reddit.com/r/programming/ | 8 | 2 | 0 |
| youtube.com/ | 16 | 0 | 0 |
| youtube.com/results | 15 | 0 | 0 |
| youtube.com/watch | 15 | 1 | 0 |
| youtube.com/feed/subscriptions | 13 | 0 | 0 |

The total moves by two or three controls between runs. Of the 23 no-matches,
22 are surfaces that were not on the page: `hide_activity_badge` (no unread
activity — the one unverified control), `uncount_likes` where there are no like
counts, `hide_aggregated` on new Reddit (it works on old.reddit),
`hide_carousel` without a gallery post, `hide_recent` off the home feed,
`hide_games_drawer` on old.reddit, and the intermittent `uncount` and
`hide_shorts` shelves.

**One is a known harness flake, not a dead rule.** `hide_notifications` read
no-match on `/mynetwork/` in this run. The badge was present when queried
directly (`aria-label="Notifications, 1 new notification"`, 1 matching node) and
the control reads `works` on all three LinkedIn pages on re-run, so the global
nav had not rendered its badge at the moment of measurement. Element-count
settling does not cover a late-arriving nav badge. Recorded rather than
explained away: a control that reports no-match once and works three times is
not yet trustworthy to report either way from a single run.

After the pagination probe was corrected to count the `outermost` set,
`no_infinite_comments` reports 20 items on a watch page — the number the cap
actually acts on, where the raw count read 40.

## LinkedIn — rebuilt from measurement

LinkedIn was the weakest app: 8 working controls across three pages, with the
user's report being that nothing worked except hiding the feed. It now has **no
failing control on any of its three pages**.

The cause was a dead markup generation. `feed-shared-*`, `social-details-*` and
`update-components-*` are gone, and what replaced them cannot be addressed the
same way:

- class names are build-hashed (`fa4lje`, `fa4lo4`)
- `componentkey` values are per-render UUIDs

The only stable anchors are `aria-label`, `href` and visible text. Each control
below was re-anchored from a measurement on the signed-in site, 2026-11-05.

| Control | Anchor | Measured |
|---|---|---|
| `hide_news_rail` | `aside[aria-label='Aside']` | 1 match. The left identity module is `aside[aria-label='Sidebar']`, so the two are distinguishable. |
| `hide_notifications` | `nav a[href*='/notifications/'] span[data-color-scheme]` | 1 match on the feed and on `/mynetwork/`. A bare `nav span[data-color-scheme]` was rejected: it also took the connections count (788). |
| `uncount_social` | the count `div` beside each action icon, plus `main a:has(div[aria-labelledby]):has(ul[role='presentation'])` | 12 matches. Counts sit inside the reaction, comment and repost buttons; the reactions summary is the link wrapping the icon list. |
| `uncount_status` | `a[href*='/me/profile-views']` | 1 match. |
| `collapse_posts` | text rule on `main button` for `… more` | 2 of 49 buttons carry it. The button has no stable attribute. |
| `hide_pymk` | text rule on `main section` for `you may know` | 2 matches on `/mynetwork/`. The literal "People you may know" is gone; the heading now reads "*Name*'s connections you may know". |
| `hide_suggested` | text rule, label element only | 2 of 8 feed containers. The opening-slice fallback was measured to add nothing here and is left off, so a post that merely says "suggested" is not swept up. |

## Instagram's feed went insane when scrolled, because it rebuilds itself

Reported: scrolling Instagram makes the feed misbehave — posts swap for other
posts, positions change.

Instagram does not keep its feed items. Four article nodes were tagged, the feed
was scrolled, and **none of them survived**: all nine articles afterwards were
new elements, 0 reused. The cap hides items **by index** with an inline
`display:none`, so against a list that is destroyed and recreated the decision
lands on different posts every pass. That is precisely posts swapping places.
The space relaxer made it worse by stripping the inline heights the virtualiser
reserves, which is the positions jumping.

Two measurements ruled out the suspects first: the per-frame text scan costs
**0.24ms** over 127 containers, so the animation-frame change was not the cause;
and the stories-tray climb found 0 anchors, so it was not hiding the column.

A pagination rule can say `capItems: false`, which is what Instagram's feed did
until the cap learned to name a post. Sealing the loader does **not** make this
feed finite, and the claim that it does was wrong: measured 2026-11-20, all
three loader selectors matched 1 element each and read `display:none` from
scroll step 2 onward while `scrollHeight` climbed 2,691 -> 38,676 px over eight
scrolls. The seal removes a spinner. Only the cap bounds the feed.

What makes the cap safe on a list that is destroyed and recreated is a key that
names the POST: `pagination.key` takes the permalink shortcode out of the
timestamp link, `E.capSeenTargets` assigns a rank to that name the first time
the reader is given it, and the rank is remembered outside the behaviour. A
post that unmounts and comes back keeps its rank, so the posts already read come
back with it — measured at 0 of the posts read on arrival hidden after eight
scrolls and a return to the top. An item the key cannot name is shown: 2 of 2
unnamed articles were ads, both 0px tall. The space relaxer runs only when
something actually hides items.

### Explore cannot be gated, so its control was removed

The same test on `/explore/` showed the opposite problem. Its three declared
loaders all match — and the grid grew by **18 tiles while every one of them was
hidden**. Instagram's Explore does not fetch on the spinner becoming visible;
the spinner is a symptom of loading, not its trigger, so sealing cannot stop it.
None of four tagged tiles survived a scroll either, so capping by index would
misbehave there exactly as it did on the feed.

`no_infinite_explore` therefore could not do what its label said in either
direction, and has been removed rather than left looking enabled.
`hide_explore_grid` returns to the standard preset as the one control that can
quiet Explore. 70 controls, down from 71.

## LinkedIn's infinite scroll was never gated, and two of my own conclusions were wrong

Reported: LinkedIn keeps loading as you scroll with the Load more control on.

It did, and by construction. Build 0.4.x **removed** LinkedIn's loader after
measuring both declared selectors at 0 matches, and recorded that "LinkedIn's
current feed appends on scroll through a sentinel whose componentkey is a
per-render UUID, so there is nothing stable to address". With no loader there is
nothing to seal, so the cap hid posts past the limit while the site went on
fetching.

That conclusion was wrong, and so was the measurement behind it.

**LinkedIn does not scroll the document.** Its scroller is `main#workspace`:
measured at `scrollHeight` 24110 against a document height of 1200. Every
earlier LinkedIn scroll measurement drove `document.scrollingElement` and moved
nothing, which is why the feed looked like it did not paginate. Driving the real
scroller grew it from 13 posts to 43.

**The sentinel is stable after all** — it is simply not named. It is the feed's
own last child, an empty 0-height `div`:

```
div[componentkey^='container-update-list_mainFeed'] > div:last-child:empty
```

`:empty` means it can never take a post, and `:last-child` narrows the feed's
two empty children to the one that matters. One match, measured.

Proved by sealing it and driving the real scroller:

| state | posts gained |
|---|---|
| unsealed | **+20** |
| sealed | **0** |
| released again | **+20** |

**A trap avoided on the way.** The componentkey
`container-update-list_mainFeed-lazy-container` reads like a sentinel and is a
stable name, but it **is the feed element itself** — same node, 13 children,
2303 descendants. Sealing it would have hidden the entire feed, which is the
Reddit-header defect again. Checking the containment relationship before using a
selector is what caught it.

**Not confirmed end to end.** Two later runs of the full rule against the live
feed measured no growth even unsealed, so there was nothing for the seal to
gate: that account's feed stops serving more after heavy scrolling. The
mechanism above is verified with its own negative control; the full-rule
confirmation is outstanding.

### The scroller finder is now shared

`holdPosition` defaulted to `document.scrollingElement`, so on LinkedIn the
scroll restoration added to an element that does not scroll — it did nothing
there. `scrollerFor` moved into the engine, where `blockScroll` and
`holdPosition` now share one definition, and `holdPosition` finds the scroller
itself when it is not given one. Checked, including the fallback to the document
when nothing above the anchor scrolls.

## Reloading the extension left every open tab running a dead copy

Reloading or updating an extension invalidates the context of tabs that are
already open. It does **not** stop the content script: the DOM work is plain
JavaScript and carries on with the rules and settings it was built with, while
every `chrome.*` call throws. The injected stylesheet and the inline hides stay
in place too.

So after a reload a tab keeps capping a feed with a build that no longer exists
and cannot see a settings change, while a tab opened afterwards behaves
correctly. One tab one way, the next another — which is what "half the time
something is wrong" looks like. Nothing in the script checked for this:
`chrome.runtime.id` appeared nowhere.

An orphaned copy now stands down: it runs every cleanup, removes its stylesheet,
leaves the page as it found it, and says so once in the console. The page is
untouched until it is refreshed, where a fresh copy loads.

This matters for anyone testing changes, because the instruction to relaunch the
browser does not re-run the script in tabs that survive.

## Validation samples real pages, not a fixed list

A hand-written `validateUrls` can only report on pages someone thought to write
down — which is how an uncapped subscriptions feed survived every sweep, and why
re-measuring the same six pages all session kept missing things.

`sweep --discover` now reads seeds declared per pack and samples real pages from
them: videos from the home feed and from two different searches, channels, and
Shorts, deduplicated by path and shuffled so repeated runs land differently.

It paid immediately. The first discovered run swept two channel pages and two
Shorts that no sweep had ever visited, and a two-attempt varied run exposed that
`watch?v=jNQXAC9IVRw` — the page used for most measurements in this project —
is itself unstable: **0 works and 15 flaky**, one attempt measuring everything
and the other nothing. Two freshly discovered watch pages were 0 flaky on the
same run. Some earlier readings taken on that URL were noise.

## "Half the time a new page is empty, or the scroll is not gated"

Reported for YouTube: navigating to a new page gives an empty surface, or an
ungated feed, or something else wrong — and which one varies per navigation.
Varying per navigation means a race, so the navigation itself was measured.

Clicking a related video on a watch page, with the signals the extension listens
for and the DOM state at each:

| signal | when | related items | comment threads |
|---|---|---|---|
| `yt-navigate-start` | +30ms | 21 — the **previous** video's | 20 — the previous video's |
| `yt-navigate-finish` | +926ms | 21 — **still stale** | 0 |
| — | +6037ms | 20 — the new video's | **0** |

Two things that measurement settles:

- The behaviour layer re-wires at `yt-navigate-finish`, **+926ms**, while the
  DOM still holds the previous video's items under the new URL. The paginator
  therefore caps a stale set, and what the reader ends up seeing depends on
  where the site's swap had got to. No `pushState` or `replaceState` fired at
  all for this navigation, so `yt-navigate-finish` is the only trigger here —
  the history patch matters for the other three apps, not this case.
- Comments had **not loaded six seconds after navigation**. A surface with no
  items is the normal state after an in-page navigation, not an edge case.

Two fixes, both invariants rather than timing guesses:

**The cap stands down rather than blanking a surface.** `capTargets` returns
nothing to hide when every candidate for the first page is already invisible —
hidden by another control, or not yet rendered. Capping on top of that produced
an empty page that nothing later recovered. Checked in `test/dom.test.html`,
including the negative control that one visible item is enough to cap normally,
so standing down is a response to the page rather than the default. Removing the
stand-down fails that check.

**One rewire per navigation, after the burst settles.** The stylesheet still
repaints immediately — it is path-scoped, cheap and idempotent. The behaviour
layer, which observes and mutates, is coalesced by 120ms so it wires once,
against one DOM, instead of once per signal against whichever DOM happened to be
there.

## Bug bash, 2026-11-11

Four agents audited the tree in parallel — rule-pack scope, dead code and
duplication, the test suite's ability to fail, and an adversarial review asked
what breaks rather than whether the code is right. None was given the author's
conclusions. Every finding below was verified against the code or measured
before anything changed.

Two findings arrived independently from two agents, which is the clearest signal
in the set: the Reddit loader and the slot-counting bug.

### Fixed — what the reader was losing

| defect | consequence | evidence |
|---|---|---|
| Reddit's pagination loader was the bare `faceplate-loader` | **58 matches** on /r/programming/, named `HeaderLarge_*`, `SearchInputDesktop_*`, `HeaderActionItemChat_*`; only **6** are inside `shreddit-feed`. Sealing it hid Reddit's header and search box whenever the cap was on. | measured live 2026-11-11 |
| `visible` counted CSS-hidden items as filled slots | It excluded only the extension's own attribute marks, so a Short hidden by `hide_shorts` still consumed one of the page's slots and the reader saw fewer than a page of videos with nothing to explain it. Now layout decides. | read against `apply.js`; confirmed by two agents |
| `fetchOnePage` nudged the **first** loader match | A sentinel sits at the *end* of a feed, but `querySelector` returns document order. On Reddit the first match was a page-level wrapper above all the content, so pressing Load more yanked the reader to the top every 400ms for the full 8s window and fetched nothing. Now the last match. | measured: 58 matches, first is page chrome |
| An open fetch window was never cancelled | It outlived its paginator: press Load more, click a video, and the old loop kept re-finding a loader on the **new** page, releasing it and scrolling to it for the rest of its window. | code-certain |
| `pages` reset to 1 on every history write | Eight presses on the home feed, click a video, press Back — the feed collapsed from ~96 items to 12, the rest re-hidden, and the scroll clamped to a much shorter document. Paging progress now outlives the rewire, keyed by path. | code-certain |
| One `fetching` flag for every rule in a paginator | Pressing Load more on comments and then on related made the second a silent no-op: the first window's close re-sealed both loaders. Now one flag per rule. | code-certain |
| `relaxHeights` stripped any inline height with `!important` | A watch page carries hundreds of `<svg style="height:100%">` and 24px icon wrappers — no text, no image, so every one matched. Now gated on `isReservedSpace`: reserved space for a virtualised feed is hundreds of pixels tall, furniture is not. | measured against captures |
| LinkedIn's `requires` gated only the report | Seven controls ran site-wide while validation called them ABSENT elsewhere. On a search page `collapse_posts` was live over `main button`, and the label match is a prefix match, so a result button reading "See more…" was hidden and could not be pressed. A harness reading clean for a control that is applied is the worst outcome available. Now scoped with `paths`. | `requires` has one reader, `probe.js` |
| Instagram's explore pair cancelled each other in every preset | `hide_explore_grid` hides the grid `no_infinite_explore` counts, so the reader got a blank Explore page and a button placed inside the hidden subtree. Now declared as a conflict with the tiers split. | measured in the sweep |

### Fixed — a correction to build 0.6.1

0.6.1 claimed the Load more box appears even on an empty surface. **It did not.**
`sync()` returned early whenever the surface had no items, before placement was
reached, so `placementTarget`'s container and body fallbacks were unreachable
from the runtime — the very case they were added for. A surface that declares a
loader can still fill, so the box is now offered there; with no loader there is
genuinely nothing to fetch and nothing is offered.

### Fixed — the harness was able to report success while blind

Each of these was demonstrated by running the mutation, and each guard was then
shown to fail.

| hole | measured |
|---|---|
| Chrome missing exited **0** | 127 of the assertions silently vanished. Now exits 1. |
| A shrinking suite still passed | An early `return` dropped the engine checks 739 → 551 and the DOM checks 103 → 14, exit 0. Per-suite floors now fail it: measured "engine ran 2 checks, fewer than the floor of 700". |
| The suite regenerated `rules/bundle.js` instead of checking it | An empty bundle — the extension doing nothing — was laundered into a pass. The comment said "built to a temp path" while the code copied the committed bundle aside and rebuilt in place: with one identifier altered, run 1 failed and run 2 passed. `tools/build-rules.sh` now takes the output path, and the suite fingerprints `rules/bundle.js` either side of the build, so the mutation fails rather than the staleness it hides. Measured: altered bundle fails run 1 and run 2, and the file is still altered afterwards. |
| Nothing checked that a hide could reach the reader's own content | `instagram#hide_meta_promos` shipped `a[href*='threads.com']` with no container and no paths, in the light preset, so a threads.com link a reader was SENT on `/direct/inbox/` was hidden. `UNANCHORED_HREF` in `tools/check-rules.py` now fails any off-site host substring with nothing above it, and `test/dom.test.html` asserts both directions against real CSS. |
| `src/popup/popup.js` was never syntax-checked | Invalid JavaScript in the popup passed. Now in the glob. |
| Nothing checked rule **scope** | A control whose paths miss a surface is never measured there, which is how the subscriptions feed went uncapped. `tools/check-rules.py` now runs in the suite: 1,913 assertions, and restoring the bare YouTube loader fails it. |

Scope gaps closed by adding the surfaces no sweep visited: LinkedIn `/` and
`/feed/foryou/`, Reddit `/new/` and `/r/programming/new/`, YouTube
`/feed/explore` and a real Shorts URL. 22 validate URLs, up from 15.

`linkedin#hide_post_continuation` was **removed**: dead scope over selectors the
pack's own evidence records as matching 0, and `sourced: false`.

### Full validation after the bash

22 pages, 2 attempts each: **199 works, 32 no-match, 4 absent, nothing flaky.**
Every Load more surface fetched **3/3** across three presses, the only exception
being old.reddit, which paginates natively and declares no loader.

The newly covered surfaces earned their place immediately. Two scope defects
that no previous sweep could see:

- `hide_home_feed`'s `^/feed/explore` arm was **inert** — its selector requires
  `ytd-browse[page-subtype='home']`, which explore is not. Dropped.
- `hide_action_row` declared `screens: ["watch"]` and no `paths`, so it ran
  everywhere: no-match on `/shorts/`, and an earlier sweep recorded it matching
  20 per-result action rows on a search page. Scoped to `^/watch`.

Remaining no-matches are surfaces absent from the page measured, not dead rules:
`hide_activity_badge` (no unread activity — the one unverified control),
`uncount_likes` where there are no like counts, `hide_aggregated` on new Reddit,
`hide_carousel` without a gallery post, `hide_recent` off the home feed,
`hide_games_drawer` on old.reddit, and the intermittent `hide_playables` and
`hide_shorts` shelves.

### Known and not fixed

- `apply.js` has **no executed coverage**. Stubbing every behaviour in it to a
  no-op leaves the suite green — measured. Seven fixed bugs carry a prose
  post-mortem in that file and none became a check. It is an IIFE with no
  exports, so the seam has to be built before it can be tested; the engine
  functions extracted so far (`textHideTargets`, `placementTarget`,
  `holdPosition`, `shouldSealLoader`, `mediaInScope`, `isReservedSpace`) are
  that work done piecemeal.
- `dom.test.html` re-implements production logic in five places and asserts
  against the copy, so those blocks would survive deleting the real function.
- `conflictsWith` is declared in the packs and enforced nowhere but the report.
- Overlapping `inject-css` messages can leave a stale path-scoped stylesheet
  injected for the life of a LinkedIn tab.
- The service worker's host-redirect and gate listeners race on the same
  `chrome.tabs.update`, so a gate can be skipped.
- `stopAutoplay` pauses a video the reader started if the site re-parents it,
  and never restores the `autoplay` attributes it strips.
- `items()` is O(n²) and runs several times per sync per rule.

## The subscriptions feed was never capped

Reported symptom: the subscriptions page loads infinitely.

`no_infinite_home`'s paths were `['^/$', '^/results']`, so the control never
applied to `/feed/subscriptions` and nothing sealed its loader. Measured: **504
items after four scrolls to the bottom**.

Nothing was wrong with the selector. Subscriptions uses the same container as
home — the continuation sits at `ytd-rich-grid-renderer > #contents` — so the
loader scoped in 0.7.1 already matched it, 1 match measured. Only the path scope
was missing, now `['^/$', '^/results', '^/feed/']`.

Confirmed after the change: the sweep reports the control applied on
subscriptions with 105 items and its loader visible, still `off-screen` on a
watch page, and all five paginated YouTube surfaces fetched 3/3 over three
presses each.

A check now asserts the scope covers home, search and subscriptions, with the
negative control that it stays off a watch page — whose comment continuation
this rule must never reach.

## The Load more button hit an invisible ceiling

Reported symptom: Load more "still doesn't show up all the time", on a watch page
whose report showed **140 items on both surfaces and no button**, with both
controls on and their selectors matching.

The cap allows a fixed number of presses. With `pageSize` 10 and `maxPages` 10
that is a wall at 100 items: press through it and the button is removed, leaving
the rest hidden with nothing to press. 140 comments were loaded.

Two faults behind it.

**The reader's setting never reached the paginator.** `usesFeedSetting` sits on
the control, but `behavioursFor` spread only `control.pagination`, so the
paginator read `rule.usesFeedSetting` as `undefined` every time. The "Feed
length" and "Feed pages" settings therefore did nothing at all, for any control.
The default rule numbers happened to match the default settings, which is why
this was invisible. Now carried across explicitly, with a check and a negative
control.

**The ceiling was a per-rule number the reader could not see.** It is now their
"Feed pages" setting wherever that is set, with the rule's `maxPages` only as a
fallback — so a wall at ten presses can be raised. `pageSize` stays opt-in per
rule, because how many items a page holds is feed-specific while the number of
pages is a preference.

### The report now carries the paginator's own decision

A report saying "140 items, no button" could not distinguish the cap reaching
its ceiling from the behaviour never running, and those have opposite fixes. The
paginator stamps what it decided on the document and the report reads it back:

```
no_infinite_comments  [140 item(s); loader 2, 2 visible; anchor 2; no button;
                       page 10/10, showing 100 of 140 (cap 100)
                       — EXHAUSTED, no more pages]
```

It also reports `paginator never ran on this page`, which is the other branch.

## Load more threw the reader up the page

Reported symptom: pressing Load more at the bottom of a page moves the reader
up it.

`fetchOnePage` saved `scrollTop` before nudging the loader into view and
restored that number afterwards. A number is the wrong thing to restore: between
the press and the end of the fetch the page is a different height — items under
the cap are revealed, the cap re-applies, a virtualised feed unmounts what
scrolled past — so the same offset lands somewhere else, and where the page
shrank the browser clamps it higher still.

Measured on a live watch page, removing 280px of content above the reader:

| strategy | how far the reader moved |
|---|---|
| restore the saved `scrollTop` | **312px** |
| anchor on an element | **0px** |

Scroll is no longer `fetchOnePage`'s business. The press anchors on the last
item the reader could already see, and `holdPosition` puts that element back
where it was once layout settles, so the new items appear below it.

The correction is bounded by the scroll container: if more was removed above
than there is room to scroll back into, it goes as far as the top and no
further. That case is checked too.

`test/dom.test.html` sets `overflow-anchor: none` on its fixture. Chrome's own
scroll anchoring otherwise compensates and the drift reads as zero, which would
pass the check without exercising anything — and the browser's anchoring is no
substitute here, since the live page drifted 312px with it on.

## A feed loader was hiding the comment loader

Reported symptom: comments never load on a watch page. The diagnostic added for
exactly this named the state:

```
no_infinite_comments  [0 item(s); loader 2, 0 visible;
                       EMPTY AND SEALED — nothing can load; no button]
```

The baseline settles that the site was willing: on the same video with no
extension, comments reached **20 threads within 1.5s and without any
scrolling**, both continuations `display: flex`. So the loader was hidden by us.

The culprit was **`no_infinite_home`**, whose loader was a bare
`ytd-continuation-item-renderer`. That matches *every* continuation on the page,
the comment section's included. Measured consequence of hiding it:

| state | comment threads |
|---|---|
| bare continuation hidden, scrolled repeatedly | 20, frozen |
| the same hide released | **40 within a second** |

The control is scoped to `^/$` and `^/results`, so it should never be live on a
watch page — but a bare global selector is still a loaded gun across an SPA
navigation, and the reader reporting this arrives at videos from the home feed.
The page composition in their report shows why the scoping does not save it:
`ytd-rich-item-renderer: 34` on a watch page, because YouTube keeps the home
grid in the DOM after navigating.

Scoped to the containers that actually hold it — 1 match inside
`ytd-rich-grid-renderer` on home, 1 inside `ytd-section-list-renderer` on
search, and **0 inside `ytd-comments` on either**.

The invariant is now a check: against a fixture holding both a feed continuation
and a comment continuation, no pagination loader except the comments control's
own may match the comment one. Restoring the bare selector fails it with
`youtube/no_infinite_home`.

## Posts flashed before they were hidden

Reported symptom: suggested posts appear for a moment and are then removed, over
and over, with the run seeming to load perpetually.

The hider ran on a **250ms debounce**, so a post was painted before it was
matched. A MutationObserver callback and an animation-frame callback both run
*before* the browser paints, so the work was never late by necessity — only by
the timer. Measured on the live feed by appending a matching post and reading
its state on the next paint:

| coalescing | hidden after | visible on the next paint |
|---|---|---|
| `setTimeout(…, 250)` | not yet | **yes** |
| `requestAnimationFrame` | **6ms** | **no** |

The scan is now skipped entirely unless a mutation actually added an element,
because a frame is a tighter budget than 250ms and one rule's `within` matches
298 nodes on this feed.

**Asked for but not possible: never rendering it.** That would need an ancestor
to hide, so anything appended inside it would be born hidden. There is none.
Measured: the heading sits 8 levels deep in unnamed divs, the first ancestor
holding any article holds **all** of them including the followed one, and the
heading is not even inside the feed container — every article on the load
measured *preceded* it in document order. So there is no wrapper to hide and no
sibling range to cut, and hiding has to stay per-element. Hiding before paint is
the available equivalent.

The perpetual loading is a consequence of hiding: a shorter page keeps the
loader near the viewport. "Disable infinite scrolling" seals the loader once a
page's worth of items exists, and hidden articles still count toward that, so
the two together bound it.

### A label in a bare button was not found

Found while building the measurement above: a synthetic post with
`<button>Follow</button>` was not matched at all. The label query covered
`span, div, p, h1–h4, a, strong, b` but not `button`, so Instagram's Follow and
LinkedIn's "… more" matched only because their labels happen to be wrapped in a
span. `button` is now queried, with a check and a negative control.

## The suggested run has a heading, and it needs its own scope

A screenshot settled what measurement alone had missed. The run is introduced by
a heading — "Suggested Posts", below "You're all caught up" — and that heading is
a bare `span` **outside every article** (`inArticle: false`, measured). An
article-scoped rule can never reach it, so hiding the posts would have left the
label dangling over nothing.

It cannot share the article rule's scope. Widening `within` to spans would let
the `^follow$` pattern match the Follow button's **own label span** and hide
that instead of the post, because the innermost match wins. So `textHide` now
accepts a list, and this control declares two scopes:

| scope | matches |
|---|---|
| `main article` | a post offering `Follow`, or the old label if it returns |
| `main span, main h2, main h3` | the run's heading, by wording only — no pattern |

Measured on the live feed after applying both: 9 articles of which 7 carried a
Follow button, 1 heading, **8 elements hidden, 0 suggested posts left visible, 0
followed posts wrongly hidden, and no heading remaining**.

Instagram varies the wording — the screenshot read "Suggested Posts" and a later
load read "Suggested for you" — so both are matched.

## Instagram dropped the per-post label

Reported symptom: posts from accounts the reader does not follow appear on the
feed, with `remove_suggested_posts` on. The report said `ABSENT — 10
container(s), 0 carrying the label`, which was accurate and the reason.

Measured on the signed-in feed 2026-11-10: the phrase is gone. Across two loads,
**0 of 4 and 0 of 10 articles carried "Suggested for you" anywhere**, not merely
outside the length ceiling. What a feed holds now is three kinds of article,
distinguishable only structurally:

| article | marker |
|---|---|
| a post from someone followed | a timestamp, no Follow button |
| a post from someone not followed | **a Follow button in the header** |
| an advertisement | `Ad` and `Shop now`, no timestamp |

The Follow button is present exactly when the reader does not follow the
account, which is the definition of the thing this control removes. The rule now
matches a node whose **whole text** is `Follow` — anchored as `^follow$` rather
than searched as a phrase, because a caption reading "follow me for more" would
otherwise hide a friend's post. Measured 3 of 5 articles matched, leaving the
followed post and the advertisement alone; the sweep now reports 6 of 8
containers over 2 of 2 attempts.

The old phrases are kept as a fallback should the label return, since
`textHideTargets` ORs the pattern with them. Checked in `test/engine.test.js`
with the negative control that a "follow me" caption must not match.

Advertisements remain uncovered: they carry `Ad` rather than a Follow button, so
an advertiser still appears with every suggestion control on.

## Instagram — an earlier shape of the same rule

Reported symptom: a post from an account the reader does not follow was still
showing with `remove_suggested_posts` on, while the control reported `works`.

The control reported working because it was measuring the wrong thing. It cut
the feed at a divider, and the validation line read "divider found, 35 item(s)
cut after it" — which looks like success. Measured on the signed-in feed
2026-11-06, Instagram has **no standalone divider**. Each suggested post carries
"Suggested for you" inside its own header, as one ~40-character node holding the
author, the timestamp and the label, beside a Follow button.

Two consequences, both wrong:

- `elementsFromLabel` excludes any item that *contains* the label, so the very
  post announcing itself as suggested was never cut. That is the post the
  reader was seeing.
- Everything below the first suggested post was cut instead. On a 37-article
  feed that was 35 items, **followed posts included** — the control was hiding
  content the reader does follow.

The rule now matches per post (`textHide` on `main article`). Verified live
across three repeated scans: every suggested post hidden, no followed post
hidden, `main` still visible, and scans 2 and 3 select nothing, so the set is
stable. The sweep reports 4 of 7 articles carrying the label.

This also explains an earlier report that suggested posts reappeared after
pressing Load more twice: a one-time boundary is decided once, while per-post
matching re-evaluates whatever the feed appends.

Sponsored posts are a separate surface and no control covers them. They carry
`Ad` or `Sponsored` in the header rather than "Suggested for you", so an
advertiser still appears in the feed with every suggestion control on.

`labelCutter` and `elementsFromLabel` are now used by no shipped rule. They are
kept for a surface that genuinely paginates at a boundary, with the measurement
that retired them recorded above the function.

## Instagram

| Control | Result |
|---|---|
| `uncount_followers` | **works** — 2 matches on a profile page. Re-anchored to `span[dir='auto']` matched on the digits (`^[\d,.]+\s*[KMB]?\s+(followers\|following)$`), because a phrase match would also hide the Follow button's "Following" label. The `/followers/` href form is gone. |
| `uncount_likes` | **works** on the home feed. Reads no-match on explore, reels and profile, which carry no like counts. |
| `hide_activity_badge` | **UNVERIFIED** — this account had no unread activity, so no badge element existed to measure. The Notifications nav item contained only its icon. |

A profile page (`instagram.com/instagram/`) was added to the sweep: without one,
`uncount_followers` was being judged on three pages that have no follower count.

## Reddit

| Control | Result |
|---|---|
| `hide_more_replies` | **works** — 26 matches, every one reading "N more replies", via `faceplate-partial[loading='action'][method='post'][slot='children']`. The old `src*='more-comments'` form is gone. Scoped to comment pages because the same partial shape is used elsewhere. |
| `uncount` | **works** on a subreddit feed and the old.reddit pages; intermittent on the home feed, where vote counts did not render in one run. |
| `no_next_post` | **REMOVED** — `shreddit-feed` is absent from a comment page even at full height (18,570px) and no next-post wording exists anywhere in the document. Reddit no longer appends another thread below the comments. |
| `hide_aggregated` | **works on old.reddit** — 2 matches on each old.reddit page, whose `#sr-header-area` still carries the Popular and All links. New Reddit serves no `/r/popular` or `/r/all` link anywhere in the document, before or after opening the collapsed navigation, so there is nothing to match there. The selector no longer requires `reddit-sidebar-nav` ancestry so it matches wherever the links appear. |
| `hide_carousel` | needs a gallery post on the page to match; reads no-match on pages without one. |
| `hide_recent` | matches on the home feed only, which is where Reddit renders `recent-posts`. |
| `hide_games_drawer` | matches on new Reddit; old.reddit has no games drawer. |

Two comment permalinks were added to the sweep. Without them every comment-tree
control was being judged against pages that have no comment tree.

## An empty surface got no box, so it stayed empty

Reported symptom: sometimes a surface that should have a Load more box has no
content **and** no box. Read as "something more core", which it was.

`place()` had three candidates — the declared anchor, the last visible item, and
an item's parent — and **all three need content to already exist**. A surface
that had rendered nothing yet therefore got a box that was built and never
attached. That is the whole failure: with no box there is no way to ask for the
first batch, so the surface stays empty, and the next render repeats it.

It also leaked one detached node per pass.

Two candidates were added that do not depend on an item:

- the surface's own box, declared per rule as `container`. Measured
  2026-11-10: `ytd-comments` is in the page with **0 comment threads**, and
  `#related` with none loaded, so a box can be offered before the first batch
  exists.
- `document.body` as a last resort, so there is always something to press.
  Not `main` — YouTube has no `main` element.

Every paginated control now declares a container, which a check asserts:

| app | surface | container |
|---|---|---|
| YouTube | comments | `ytd-comments, #comments` |
| YouTube | related | `#related, ytd-watch-next-secondary-results-renderer` |
| YouTube | home | `ytd-rich-grid-renderer` |
| Reddit | feed | `shreddit-feed, #siteTable` |
| Instagram | feed, explore | `main` |
| LinkedIn | feed, search | `main` |

The order of preference moved into the engine as `placementTarget`, so the
guarantee is checkable without a browser: `test/dom.test.html` asserts an empty
surface still gets a placement, that a rule with no container still places on
body rather than returning nothing, and that the anchor and last-visible routes
still win when they exist. Removing the container step fails those two with
`null`, so the checks can fail.

Confirmed on a live watch page: with each rule's anchor deliberately replaced by
an absent selector, every surface still resolved a placement and none returned
null.

## Repeated attempts, because once is not a measurement

Reported symptom: on YouTube, recommended videos and comments sometimes just
never load.

A single pass per page could not see this, and neither could the selector sweep:
the sweep asks whether a rule's selectors match the markup, which says nothing
about whether pressing Load more fetches anything. Two things were added.

**`sweep --attempts N`** measures every page N times and classifies a control
that does not give the same answer twice as `FLAKY`, listed at the top of the
report rather than left for a reader to diff by eye. Three attempts on YouTube
immediately named two: `hide_playables` (2/3 — the shelf is not always served)
and `hide_notifications` on a watch page (1/3 — the nav badge lands late).

**`loadmore [--attempts N] [--window MS]`** presses Load more N times per
paginated surface on a fresh page load and reports the rate. It drives the same
sequence `fetchOnePage` drives, from one shared script, `tools/loadmore-trial.js`.

Three defects fell out of it, none of which a single run would have shown.

### One nudge is a coin toss

Releasing the loader and scrolling it into view once was measured to fail 1
trial in 4, timing out at the full window. These sites replace the loader
element as they re-render, which leaves the element we scrolled to stale and its
replacement below the fold again. Re-finding and re-scrolling every 400ms
succeeded on 10 of 10 — and the related column needed **up to 7 nudges over
2.8s** to get there.

### A virtualised feed makes the item count lie

Instagram unmounts posts above the viewport as it scrolls, so the item count is
not monotonic: a trial measured it **falling by 4** while the fetch was working.
Waiting for `count > before` then burned the whole window and the press reported
nothing loaded. One attempt shows it plainly — the fetch succeeded in 401ms on
the first nudge and the count still read −1:

```
attempt 1: before=9 gained=-1 appended in 401ms after 1 nudge(s)
```

Growth is now judged by whether anything was appended — the last item's
identity — not by the total. Instagram's feed went from 1/4 to 3/3.

### A dead loader is worse than no loader

LinkedIn declared `.scaffold-finite-scroll__load-button` and
`.scaffold-finite-scroll__content ~ div`, both of which match 0 on the live feed:
`scaffold-finite-scroll` is the dead generation. The control therefore believed
more could be fetched, so the button stayed on screen and could never work. With
the loader removed, the cap reveals what is loaded and then reports itself
exhausted, which is true.

### A press that fetches nothing leaves the button alone

These sites do not always answer — roughly 1 press in 3 on YouTube search in one
run — and that is not something this extension can fix. A version that relabelled
the button `Nothing loaded — press again` was tried and withdrawn: the label is
the wrong place for it, and the button still being there is already the
affordance to press again. The button returns to `Load more` either way.

### Latest trials

`test/captures/loadmore-trials.txt`, 3 presses per surface:

| surface | fetched |
|---|---|
| YouTube home (home feed) | 3/3 |
| YouTube home (search) | 3/3 |
| YouTube related | 3/3 |
| YouTube comments | 3/3 |
| Instagram feed | 3/3 |
| Instagram explore | 3/3 |
| Reddit home | 3/3 |
| Reddit subreddit | 3/3 |
| LinkedIn feed | not measured — no loader, by design above |
| old.reddit | not measured — it paginates natively |

The tool exits non-zero on a flaky, never-grew or unmeasured surface. A run
where nothing could be measured is not a pass: an early version counted only
flaky surfaces and printed "every surface fetched on every attempt" over a run
in which every attempt had errored with a broken pipe.

Reddit's feed pagination was also scoped away from comment pages, where it
measured 1 post, 20 nudges and no growth on 3 of 3 attempts — a page with
nothing to fetch rather than a broken cap.

## What a sweep does and does not prove

**The extension does not load in the CDP profile.** Current Chrome ignores
`--load-extension` from the command line; `--disable-extensions-except` and
`--disable-features=DisableLoadExtensionCommandLineSwitch` were both tried and
neither helped. Confirmed by the absence of the content script's `uta-style`
element and of any `data-uta-*` attribute on a page where a cap was due.

So a sweep measures **whether a rule's selectors match the page**. It does not
exercise the extension's runtime. Where runtime behaviour is claimed in this
file it was verified by calling the engine's own functions in the live page —
which tests the logic, not the extension's integration — or stated as measured
page facts. Nothing here should be read as "the installed extension was
observed doing this".

Closing that gap needs the extension installed in the profile rather than
passed as a flag.

## Comments never loaded with their own Load more control on

Reported symptom: no comments and no Load more button on a watch page, with
`no_infinite_comments` and `no_infinite_related` on and the hide controls off.

Measured on the reported video, `watch?v=3UZWOgSxyV8`:

| | comment threads | continuation elements |
|---|---|---|
| reported, control on | 0 | 2 |
| same video, extension absent | 20 | 19 |

Sealing the site's loader is how "stop fetching more" is implemented. On
YouTube's comments that same loader fetches the **first** batch — comments are
not in the page at load — so sealing it at load meant none ever arrived, and the
Load more button was left paging an empty list.

`shouldSealLoader(itemCount, limit)` now holds the loader open until a page's
worth exists, applied in both `sealLoaders` and `cropAfter`. Checked in
`test/engine.test.js`, including the negative control that a count below the
limit must **not** seal, and that an unusable limit seals rather than leaving
the feed endless.

Placement was investigated and cleared: inserting after each declared anchor on
that video gives a laid-out 173×40 button for comments and 108×40 in
`#secondary-inner` for related. An earlier 0×0 reading for comments was a
measurement taken before the comments section had been laid out, not a defect.

The missing **related** button is not explained by this. Its items arrive with
the page (21 measured), the cap arithmetic leaves it unexhausted at page one,
and placement is visible. The most likely remaining variable is the installed
build: the single-tab validation report did not print one, which is how a stale
build previously went round the loop twice. It now prints `build <version>` like
the sweep does.

## Load more comments fetched nothing

Reported symptom: the Load more comments button appears, and clicking it loads
no comments.

Two defects, both measured on `watch?v=3UZWOgSxyV8` 2026-11-06.

**The loader selector was matching the wrong elements.** `ytd-comments
ytd-continuation-item-renderer` matched 25 elements, of which **23 were reply
expanders** inside `ytd-comment-replies-renderer` — the "show more replies"
controls inside individual comments. Only 2 were list-level, a direct child of
the comment list's `#contents`. So the rule hid every reply control, and the
fetch window released a continuation buried inside the first comment instead of
the one at the end of the list. Narrowed to the list level; sealing that one was
measured to stop growth (60 threads, unchanged after scrolling to the bottom).

**Releasing the loader does not make the site fetch.** These sites fetch when
the loader enters the viewport, so a released-but-off-screen loader never
fires:

| fetch window | comments gained in 5s |
|---|---|
| release the loader only | **0** |
| release it and scroll it into view | **20** |

`fetchOnePage` now scrolls the loader into view for the duration of the window
and restores the reader's scroll position afterwards. New items append below
that position, so the restored position still points at what they were reading.

Checked in `test/dom.test.html` against a fixture holding both a reply expander
and a list continuation: the rule must match the list one and not the reply one.
Restoring the broad selector fails it with `reply-loader,list-loader`, so the
fixture is capable of failing.

## The report now says what is switched on

Reported symptom: no Load more button for recommended videos and no comments on
a watch page, alongside a report whose rows all read `works`.

`works` never meant "you have this on" — it means "this selector matched the
page". A reader cannot act on that. The same report showed `hide_related` and
`hide_comments` matching, and those two hide the sidebar and the comments
outright, which accounts for the symptom without any rule being broken:
`no_infinite_related` and `no_infinite_comments` are light-tier, while
`hide_related` and `hide_comments` are standard and strict, so a stricter preset
switches the hiding on and leaves the pagination off.

The probe now takes the app's enabled map. Each row is marked `ON`, the report
states how many controls are switched on, and a declared `conflictsWith` pair
that is **both** on is named at the top of the report:

```
CONFLICT — both on, so they cancel each other:
  Hide the related-videos sidebar  +  Load more for the sidebar
```

Checked by `test/probe.test.html`, including the negative control that one of a
pair being on raises no conflict, and that a control can match while switched
off — the distinction the whole addition exists to make.

The probe also refuses to measure without the engine. It runs in the
content-script world and calls the engine rather than restating its matching
rules; if the content script has not run in that tab, every engine-backed row
would have read zero, which is a page of false failures. It now returns an
error naming the cause, exercised by a test that removes the engine and
restores it.

A sweep report carries the line "all controls off in this profile", so its rows
are not mistaken for a live configuration.

## YouTube — hiding curated shelves without naming them

Asked for: removing "YouTube featured" dropdown blocks from the home feed.

That heading is not served to this account — I scrolled the home feed to
27,226px with 237 videos loaded and found no "featured" text and only two shelf
headings. Naming it in a selector would have been guesswork.

Every such block is structurally a shelf, which is a different element from an
ordinary feed video, so `hide_feed_shelves` addresses the shape instead of the
wording and covers a curated block this account never sees. Measured on the
home feed: 3 shelves (YouTube Playables, Shorts ×2) holding 15 items, against
120 ordinary `ytd-rich-item-renderer` grid items which survive; the largest
shelf is 3.0% of the page, and the sweep reports it at 6.0% across all three.

Scoped to the home path deliberately: on `/feed/subscriptions` the same element
is the "Latest" and "Most relevant" sort headers, which a reader needs.

## YouTube

| Control | Result |
|---|---|
| `hide_explore_nav` | **works** — 1 of 6 guide sections. `/feed/trending`, `/feed/explore`, `/gaming` and `/podcasts` are all gone from the guide; what remains is a section headed "Explore", matched by its heading. Scoped away from watch pages, which render no guide section at all. |
| `hide_playables` | **works** on home, intermittently. 1 match in one run and 0 in another the same day, so an absent run is not evidence against it. Scoped to home, the only page the shelf appears on. |
| `hide_shorts` | **works** on home, search and subscriptions. Intermittent in watch-page recommendations. |

## Still unverified

One control ships without a confirming measurement:

- `hide_activity_badge` (Instagram) — the account had no unread activity, so no
  badge element existed to measure.

It is the only control marked `sourced: false`. The flags were reconciled
against the sweep rather than left at their authored values: 18 controls that
were marked unverified had in fact been observed matching live markup, and
`sourced` now means "observed working in a browser at least once".

Controls the probe reports as `NO-SELECTORS` are behaviour-only — redirects,
autoplay suppression, scroll blocking. They have nothing to match and are
verified by use, not by selector count.

Everything else listed as working above was matched against live markup on
2026-11-05.

## The first press on a reel did nothing, 2026-11-20

Measured with `tools/uat/scratch_press.py` against the signed-in browser on
`instagram.com/reels/`, which resolves to a different reel on every load. The
recorder is injected with `Page.addScriptToEvaluateOnNewDocument`, so the
autoplay and the pause that follows it are in the log; injected after the load
it missed both and the first press read as unexplained.

With `no_autoplay` on, one rep of `/reels/Df7vAwkTYct/`:

| ms | event |
|---|---|
| 2772 | `play` on the reel |
| 2780 | `pause` — the control, and the site's own `play()` rejects with `AbortError: The play() request was interrupted by a call to pause()` |
| 7064 | trusted `pointerdown`, `isTrusted: true`, on `DIV[role=button].x1ej3kyw` |
| — | no `play()` call at all |
| 8287 | second trusted `pointerdown`, on the `path` of `svg[Play button icon]` |
| 8301 | `play` |

The press was not swallowed by the extension: the site never asked for a play.
The site still believes the reel is playing — the extension's `pause()` is
invisible to its state — so the first press goes down its pause path, which is
a no-op on already-paused media, and only reveals the "Press to play" overlay.
The overlay's own rect proves it: `[800, 600, 0, 0]` before the first press and
`[780, 580, 40, 40]` after, with the play glyph then under the cursor.
`presses_needed = 2`.

The negative control, same url pattern with `no_autoplay` off: the reel plays
(`playing` at 2929ms), the reader's first press pauses it at 7121ms and the
second plays it. Two presses there too — but the first one does what the reader
asked.

After the repair in `stopAutoplay` (a press on media this copy paused, which
the site does not act on within `PLAY_REPAIR_MS`, is played here):
`presses_needed = 1` on three distinct reels — `/reels/Df7xO71tkt-/`,
`/reels/Df0saEdpPgw/`, `/reels/Df8Kro1PAZP/` — with the reel still stopped on
arrival in all three, and the same on an earlier build of the same fix against
`/reels/Df92yHdhT0i/`, `/reels/Df9dVf_AxL6/` and `/reels/DfzqEvGOiGp/`.

## A gesture the page dispatched claimed every play, 2026-11-20

`markGesture` stamped `gesture.at` from any `pointerdown`, `keydown` or
`touchstart`, trusted or not. Instagram, LinkedIn and Reddit all scope
`no_autoplay` document-wide, where `playRequested` asks only "was there a
recent gesture", so one synthetic press from the site claimed every play for
500ms and the control did nothing at all.

Measured on the three reels above, after the guard: the page dispatches its own
`PointerEvent("pointerdown")` on the reel and then calls `play()`.
`hasBeenActive` is true and `play()` does not reject, so Chrome's own autoplay
policy is not what stops it — and the media reads `paused: true` 400ms later in
3 of 3. The reader's own trusted press on the same reel still plays it, which is
the other half: `tools/uat/autoplay3.py` reports "ON still allows a pressed
play" passing 5/5 on each of Reddit, LinkedIn and Instagram.
