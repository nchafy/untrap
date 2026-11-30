# Picking a page keeps the reader's place

Asked for on the comments and the related rail, then on the home, subscription
and search feeds. Measured on build **0.26.0** with
`python3 -I tools/uat/pager_offset_live.py`, against a launcher proved to have
started after the last edit to `src/`, `rules/` and `manifest.json` — the script
refuses to measure otherwise and did refuse twice during this round.

## What is held, and why it is not the scroll number

The row the reader just clicked is held at its position on screen. The scroll
offset is not, because it cannot always be: hiding a page shortens the document,
and where the reader was standing past the new maximum the browser clamps, so
the old number is unreachable by any means.

Measured, build 0.26.0, holding the offset rather than the row:

| surface | scroll drift | why |
| --- | --- | --- |
| comments | +0px | the section barely changes height |
| related | +0px | same |
| home | −91px | the grid reflows |
| search | **−1178px** | page 1 holds 12 results, page 2 holds 8 — maxY fell to 4845 from a reader at 6023 |

Holding the row's displacement instead cannot be clamped away, because it asks
for a delta rather than a destination. After the change, with the same script:

| surface | row moved | scroll drift | page landed on |
| --- | --- | --- | --- |
| search | **+0px** | −1178px (clamped, maxY 4845) | 2, 8 items |
| comments | **+0px** | −110px (maxY 5435) | 2, 30 items |
| related | **+0px** | +8px (maxY 3379) | 2, 10 items |
| home | **+0px** | −121px (clamped, maxY 1028) | 2, 12 items |

Every surface published `scrollsBack=false`, which is the decision the press
acts on, read live from `data-uta-pager-state`.

## The check was shown capable of failing

With the hold disabled (`return;` at the top of the restore), same script, same
build:

| surface | row moved | caught? |
| --- | --- | --- |
| search | **+1491px** | yes |
| comments | **−166px** | yes |
| home | +86px | NO — under the 150px tolerance |

Two strong controls and one weak one. Home alone would have passed without the
fix, so a future round must not use home as the only surface.

The comments row moved −166px while `window.scrollY` read **+0px** — the scroll
number said held when the reader's view had moved by a third of a screen. That
is why the verdict turns on the row.

In the content-script suite, `scrollsBack` has one definition read by both the
press and the published state, so flipping it flips both. Flipped to `true`, the
positional check fails; flipped to `false`, the keyed check fails. One each way,
never both.

## Instagram: not measured, and why

`scrollsBack=true` was read live on the Following feed, so the keyed decision is
correct there. The press itself was not measured: the automation profile's
Following feed only ever produced one page, so the row held a single number and
there was nothing else to press. The keyed edge is covered in the harness
(`pager_batch`, with a negative control) and not live.

## A pre-existing defect, confirmed and NOT fixed here

`python3 -I tools/uat/pager_press_live.py instagram 3` on build 0.26.0: press 2
of Next did not advance the pointer although a page appeared (`numbers` grew
`1,2` → `1,2,3`, pointer stayed at 2). The next press then advanced.

Measured against `HEAD` (0.25.0, `git checkout HEAD -- src/content/apply.js`,
launcher restarted) the same probe gave **two** stuck presses rather than one.
So this is older than this change and this change reduced it; it is not a
regression. It is the "takes two clicks" shape, surviving at the boundary where
the fetch has to happen before the page exists. Left open deliberately: the ask
was position retention, and a partial fix to the want-consumption path would
have gone in unmeasured.

## A new way this harness produces a false result

A probe that counts a selector the product does not use measures nothing. The
first run reported `no ytd-compact-video-renderer ever rendered — nothing to
measure` for the related rail, which reads as "the surface is empty" and is
actually "the script is pointed at the wrong thing": the shipped rule names four
selectors including `yt-lockup-view-model`. The script now reads the item
selector out of `rules/<app>.json` instead of carrying its own copy. Added to
`tools/uat/README.md`.

Two further traps hit in this round, both already caught by existing guards:

- The scroll-to-position loop ran past the row and left it at viewport
  `y=-2491`, where a press would have needed a scroll of its own — the one thing
  the measurement is about. The loop now stops the moment the row is on screen.
- `no_infinite_search` and `no_infinite_subscriptions` do not exist. Search and
  subscriptions are `no_infinite_home` on another path (`^/$`, `^/results`,
  `^/feed/`). The subscriptions feed rendered no items at all under the
  automation profile, so it is covered only by sharing the control and the
  measurement with home and search.

## The critic round

Six findings, every one reproduced against the code before it was acted on. The
first three changed the product.

**1. The hold wrote a scroller that does not scroll on LinkedIn.** `landOnPage`
resolved `document.scrollingElement`. `src/shared/engine.js` records the
opposite measurement — LinkedIn scrolls `main#workspace`, at scrollHeight 24110
against a document height of 1200 — and both LinkedIn paginated rules
(`no_infinite_feed`, `no_infinite_search`) declare no key, so both took this
branch. A correction there writes a property nothing reads, and fails silently.
Fixed by resolving `E.scrollerFor(box)`, which is what `E.holdPosition` already
does. Confirmed: `rules/linkedin.json` has no `pagination.key` on either rule.

**2. Both new checks asserted a boolean equal to itself.** They read
`state[rule.id].scrollsBack`, which is the same expression the press reads.
Verified by forcing the branch to `if (true) {` — every press scrolling the
section back, the behaviour this change removes — and the suite still reported
`167 passed 0 failed`. My own negative control had flipped the *predicate*,
which flips the publish and the branch together, so it proved nothing about
either. Replaced with checks that count `scrollIntoView` calls scoped to the
element the product scrolls (`container`), on both fixtures.

Shown capable of failing, by forcing the branch rather than the predicate:

| branch forced to | which check goes red |
| --- | --- |
| `if (true)` — always scroll back | `a page press on a positional surface scrolls nothing` — *scrolled 1 time(s): feed8* |
| `if (false)` — never scroll back | `a page press on a surface paged by load does scroll back` — *scrolled 0 time(s)* |

One each way, never both.

**3. A stale item anchor fired after the new hold, yanking the reader.**
`restorePosition` was captured from the current page's last laid-out item, then
run on `requestAnimationFrame` *after* `settleHold`. By then `sync()` had hidden
that item. `E.holdPosition`'s guard is `isConnected === false`, and a
`display:none` element is still connected while its `getBoundingClientRect()` is
all zeros, so `drift = 0 - was` and the correction was the anchor's whole
viewport offset — a flash on every slow-path press, contradicting the comment
two lines above it. Deleted, along with the now-dead `laidOut`/`seen` and the
comment describing the removed behaviour.

**4. `scrollsBack` re-derived half of `keyed`.** `!!rule.key` against
`capsItems && !!rule.key`. A keyed rule with `capItems: false` would have
scrolled back while paging nothing. Latent — Instagram is the only keyed rule
and sets `capItems: true` — and fixed by making `keyed` read `scrollsBack(rule)`
so there is one expression rather than two.

**5 and 6, the harness.** The docstring named the scroll offset as the verdict
when the code tests the row; corrected. `prove_build` took the first
`launch-with-extension` line out of `ps` and stopped, so with two launchers
alive it could prove the start time of the process that does *not* hold the
profile. It now refuses when more than one is running — and caught a real double
launcher on the very next run, which is the scenario the finding described.

### Re-measured after the fixes, build 0.26.0

| surface | row moved | scroll drift |
| --- | --- | --- |
| comments | +0px | −166px (maxY 2344) |
| related | +0px | +8px |
| home | +0px | −107px (clamped) |
| search | +0px | −1178px (clamped) |

`tools/uat/scroller_live.py`, added for finding 1, reports what the hold
resolves per site: Reddit `documentElement` 10143/1200 and YouTube
`documentElement` 2319/1200, both scrolling, so the correction lands. **LinkedIn
was NOT measured** — the automation profile rendered 0 feed items and drew no
pager row there, so finding 1's fix is verified by code and by engine.js's own
recorded measurement, not live. That is the gap in this round.

That script also produced a false clean before it was trusted: it gated on
sign-in text, which appears in the chrome of a signed-in page, so it skipped
YouTube and Reddit while both had rendered items and a pager row — and then
printed "everywhere measured". It now guards on what rendered and names every
surface it skipped. Added to `tools/uat/README.md`.
