# The scroll bugging out on the Following feed

Reported with a screen recording: the scrollbar thumb jumps and the posts on
screen change while scrolling. At 0s the thumb sits near y=350; 1.5s later it is
at y=165 with entirely different posts. A thumb moving up while the reader
scrolls down means the document is being re-measured, not just moved.

## Reproduced

`tools/uat/scroll_jank.py`, signed in, defaults except the named control. A real
wheel event per step, then 1.2s of sampling every 200ms with nothing scrolling,
so any change in that window is the page moving on its own. Three counters:
DRIFT (offset moved), SHRINK (document got shorter), SWAP (the post under the
middle of the viewport changed).

Three reps per arm, 14 steps each, with both fixes below already in:

| arm | jank events | SHRINK count | worst single shrink |
| --- | --- | --- | --- |
| `no_infinite_feed` on | 6, 9, 9 | 5, 7, 8 | 4,800 / 4,852 / **10,359** px |
| off (control) | 1, 1, 0 | 0, 1, 0 | 0 / 627 / 0 px |

The control arm is Instagram's own unmounting: a few hundred pixels, once or
twice in fourteen steps. The cap turns that into thousands of pixels, five to
eight times a run. **It is the cap, and it is not fixed.**

## The mechanism, measured

The end state of every run with the cap on:

```
step 11  y=3562  h=4762  vis=4  arts=25  capped=21   limit=10
step 12  y=3562  h=4762  vis=4  arts=25  capped=21
step 13  y=3562  h=4762  vis=4  arts=25  capped=21
step 14  y=3562  h=4762  vis=4  arts=25  capped=21
```

Two things are wrong there and only one of them is jitter.

**The reader is pinned.** The document collapses to 4,762px, so the maximum
scroll offset is about 3,562px, which is where the offset sits and stays. Wheel
events do nothing. The site keeps fetching — mounted posts climb to 25 — and
every arrival grows the document to 10,000-16,000px before the cap collapses it
again, which is the oscillation the reader sees as jumping.

**Four posts are shown against a limit of ten.** Rank is assigned once per
permalink and remembered, so the first ten posts keep their ranks — but
Instagram unmounts them as the reader scrolls past, and nothing re-shows them.
Everything still mounted is ranked past the limit and hidden. So the page the
reader was promised shrinks as they move through it, from ten posts to four,
while twenty-one sit hidden around them.

This is the same root as the open stand-down findings in
`following-cap-review.md`: the cap ranks identities but the site owns which
identities exist in the DOM, and the two disagree as soon as the reader moves.

## Two fixes that are in, and do not fix this

Both are real and both now have checks that fail without them. Neither closes
the gap to the control arm.

**The cap is coalesced to a frame, not a 300ms timer.** The timer is how long
the document stays as tall as everything loaded before the cap shrinks it, and
scroll anchoring resolves against layout. This change was tried once before and
reverted because no check could be made to fail for it; the check that can is
`test/apply.test.html`, "a batch arriving past the cap does not leave the page
tall" — twelve 300px posts are appended and the height is read two frames later.
With the timer restored it reports the document 2,976px taller with all twelve
still shown.

**A mutation arriving while a frame is pending is no longer dropped.**
`if (pending) return` lost it: the queued pass had already read the DOM, so posts
arriving after it stayed uncapped until some later mutation happened to schedule
another pass. Live, that showed as mounted posts climbing 25 -> 33 -> 40 while
the capped count lagged at 21 -> 29 -> 36.

An early measurement suggested these took the run from 12 jank events to 3. That
was variance, not improvement: three reps give 6, 9 and 9. The single-run
comparison should not have been reported as a result and is corrected here.

## Both built, and measured

`display.capSteady` in the options page, under the feed numbers: **Let it move**
(`off`, the default), **Keep your place** (`anchor`), **Hold the page length**
(`reserve`). Off stays the default because the other two move the reader's
viewport, which is not a decision a default gets to make.

Two reps each, 14 steps, cap on throughout, same script:

| strategy | jank events | SHRINK count | worst single shrink | worst backwards jump |
| --- | --- | --- | --- | --- |
| `off` | 9, 7 | 6, 7 | 10,612 / 8,000 px | 626 px |
| `anchor` | 11, 10 | 5, 8 | 11,200 / 11,200 px | 350 / 110 px |
| `reserve` | **2, 1** | **1, 1** | 4,852 px | 706 / 0 px |
| cap off, for reference | 1, 1, 0 | 0, 1, 0 | 627 px | — |

**`reserve` is the one that works.** It brings the feed to the control arm's
level: one shrink per run instead of six or seven, and one or two jank events
against the control's nought to one.

**`anchor` does not.** It reduces the SIZE of each yank — worst backwards jump
350px and 110px against 626px with nothing — but it does not stop the document
oscillating, and each correction is itself an offset change, so it scores worse
overall than doing nothing. It is kept because it is a real and different
behaviour that a reader may prefer on a slower machine, not because it fixes
this. Anyone choosing it should know what it does and does not do.

Why the difference: `anchor` treats the symptom at the reader's end, after the
height has already moved; `reserve` removes the thing being clamped against. A
spacer holds the document at the tallest the capped page has been, per view and
per Load-more page, so the scrollable range stops moving.

## What the checks can and cannot see

The harness page does not scroll: its `scrollHeight` equals its `innerHeight` at
813px and the maximum offset is 0. Both strategies absorb a clamp, which needs a
scrollable document, so their EFFECT cannot be checked there — and two checks
written as though it could ("the post the reader was on does not move", "the page
does not get shorter than it has been") passed with `restore()` disabled and with
the spacer forced to zero height. They were removed rather than kept.

What the suite does check is that the reader's choice reaches the behaviour layer
and leaves the right artifact: a spacer under `reserve`, none under `anchor` or
`off`, capping still happening under all three, and the spacer never announced to
a screen reader. Breaking `capSteady` so it always reads `off` reds two of those.
The effect itself is measured only by the table above.

## What is still not fixed

Four posts are shown against a limit of ten, and that is untouched by either
strategy. Rank is remembered per permalink, the site unmounts the ranked
page-one posts as the reader scrolls past, and nothing re-shows them, so the
page the reader was promised shrinks as they move through it. `reserve` keeps
the document from collapsing; it does not put the posts back.

## What was considered and not built

Both are design changes rather than adjustments, and neither has been measured.

1. **Hold the reader's position across the cap's own reflow.** The paginator
   already does this for a Load-more press, with `E.holdPosition(anchor)`
   against an element rather than an offset. Doing it around the hide pass would
   absorb the height change instead of preventing it. Risk: `sync()` runs
   continuously rather than on a discrete press, so anchoring every pass may
   fight the reader's own scrolling. It needs the same A/B as above before it
   can be claimed.

2. **Stop the page from shrinking below what the reader was promised.** If the
   cap showed the first ten posts and six of them have been unmounted, the
   honest options are to reserve their space or to let the window re-rank. The
   second is what `capSeenTargets` exists to prevent, so this wants thought
   rather than a patch.

## Harness defects found on the way

**A logged-out profile read as a clean run.** The first run of this script
reported "0 jank events" against Instagram's login page: 524 nodes, zero
articles. No jank, no growth and no violations are all true of a page with no
feed. The script now asserts the feed rendered and exits non-zero otherwise.

**A fixed settle caught a load that had rendered nothing.** Seven seconds was
not enough on one load, the guard above fired, and it looked like a logged-out
profile when the profile was fine. It now polls for the first article instead of
guessing a duration.

**A check was inserted after the control was switched off.** The first version
of the frame-landing check sat below `await enable([], 450)`, so nothing was
capped and the check failed for a reason unrelated to what it names. The
timeline probe that caught it read 0 posts hidden at every sample out to 800ms —
"not running", not "running late".

## Why "always keep ten on screen" cannot work here

Asked for, built, measured and reverted in one pass, because it silently
disables the control.

The change drew the page from the limit's worth of posts that are PRESENT,
refilling slots as the site unmounts earlier ones. Live, the end state was:

```
before   y=3562 (pinned)  h=4762  vis=4  arts=25  capped=21
after    y=5394           h=9596  vis=8  arts=8   capped=0
```

`capped=0`. Nothing was hidden at any point in the run.

Instagram keeps about eight or nine posts in the DOM. A page drawn from "the ten
lowest-ranked posts present" therefore always holds everything present, so the
cap never bites. **The cap can only hide what is present, so it only bites when
the mounted window exceeds the limit** — the window is ~9, the default limit is
10, and refill at any limit of 9 or more is no cap at all. This is the same
arithmetic that made the earlier bounded-promotion attempt a no-op.

One thing that measurement also settled: the `arts=25` in the pinned state was
inflated by the extension's own hidden posts. `display:none` keeps them in the
DOM, so the site never unmounts them. With nothing hidden, the real window is 8.

So the two properties a reader might want are mutually exclusive while the DOM
belongs to the site:

- **always ten on screen** needs refill, which is unbounded in distinct posts,
  and at the default limit is indistinguishable from having no cap;
- **a hard end** needs the set frozen, which shows fewer than ten as the site
  unmounts members — four, in the worst case measured.

A frozen page plus `reserve` is the combination that gives the hard end without
the collapse: the set does not churn, so nothing pops in, and the spacer stops
the document shrinking, so the reader is not clamped. It shows fewer than ten
posts by the end of a long scroll, and that is the cost of the bound rather than
a defect to fix.

## Replacing the limit with the service load

The reader's proposal, and it dissolves the arithmetic that defeated every
previous attempt: a page is one service load, not a number.

A limit is a number the reader picks and the site knows nothing about, so the
two drift. Instagram keeps about eight or nine posts in the DOM; a limit of ten
made the page and the mounted set different sets, and every symptom came from
that gap — four posts shown against a limit of ten, the document collapsing from
15,000px to 4,762px with the reader clamped, and a refill that removed the cap
entirely because a page of ten drawn from nine present posts hides nothing.

A batch cannot drift from the mounted set, because the site chose both.

`E.batchTargets` replaces `capSeenTargets`'s window and `capTargets`'s window
for the paginator. Every item first seen in one pass shares a batch id; the
reader sits on one batch and presses to move. The batch is remembered against
the item's own name — a permalink on Instagram, a mark on the element for the
three feeds that keep their nodes — so a post that unmounts and comes back keeps
the load it arrived on and the reader's page cannot renumber under them. That is
the one property the rank table existed for, and it is kept.

The same mechanism on all four apps, and the pack labels now say "Next page".

### What this also fixed

**The page pointer.** It lived in a store keyed by the view, and the press and
the report read different objects whenever a rebuild resolved a different key:
measured in the suite, the press ran — a counter proved it — and the page in
front of the reader never changed. Stamping the button with its view did not fix
it. The pointer is now one attribute on the document, keyed by view AND rule,
which has one value, survives every rebuild and cannot be two things at once.

### What it did not fix

**Back.** Four attempts as a sibling of Next each ended in a write loop that
hung the suite. The cause is structural, not a bug in any attempt:
`place`/`misplaced` require the pager to be the element directly after the feed,
so whichever button is not in that position is permanently misplaced, gets
re-placed every pass, and a placement is a mutation this behaviour's own
observer sees — at frame coalescing it never settles. The fix is a single placed
box holding both buttons, so placement has one element to manage; it is not
built. The suite carries a stub check that fails if a Back button ever appears,
so the gap cannot go quiet.

### A loose end this creates

`display.feedPosts` and a rule's `pageSize` no longer size a page. They still
feed `shouldSealLoader` and the exhaustion test, so they are not dead, but the
reader-facing promise behind them — per-app post counts, 12 for YouTube and 8
for LinkedIn, with `store.js` recording why — no longer describes what the
reader gets. Either the setting goes and the UI with it, or it keeps a narrower
meaning and says so. It currently says the old thing.

## The numbered row, and the floor it needed

Asked for: Google's shape — `Previous  1 2 3 4 ... N  Next`, with the page the
reader is on in ink rather than as a link. Built, and photographed on the live
feed.

**One placed box.** This is the fix for the write loop that defeated four
attempts at a Back button: `place`/`misplaced` require the pager to be the
element directly after the feed, so any control that is not in that position is
permanently misplaced and gets re-placed every pass. Placement now manages the
box; the controls are its children and cannot disagree with a placement rule.
`data-uta-pager` stays on the Next button, so every existing click site still
finds it.

**The row is rebuilt when it is not intact, not only when its signature
changes.** Measured live: the Next button ended up outside the box with an
unmarked parent while the box's own signature still claimed it was inside, so
the row offered numbers and no way forward. These feeds re-render by cloning
subtrees, which this file already records for buttons; a signature alone cannot
see a child that left. A stray copy of our own button outside the row is also
removed, because it answers presses the row no longer owns.

**Numbers only for loads that exist.** Google shows ten because it knows the
total; this knows only what has arrived. Numbers appear as pages do, and Next is
how more arrive. That is an honest difference from the reference rather than an
omission.

### The floor, and why it was not optional

A page of one service load was faithful and unusable. Measured on the live
Following feed: the first response was two posts and the page after it was one,
so the reader got a page of one post and a row of numbers to walk through. A
batch now keeps taking arrivals until it holds `feedPosts` of them.

That gives the reader's number an honest meaning again, on the side where it
cannot fight the site: a floor can always be met by waiting for the next
response, where the old ceiling drifted against a mounted window the site owns.

| | one load per page | with the floor |
| --- | --- | --- |
| page one, visible | 2 of 11 | **9 of 9** |
| page two, visible | 1 of 19 | **6 of 6** |
| document | 1,830 px | 7,647 px |

`visible` equals `mounted` on both pages: the page IS the mounted set, so
thinning is zero.

### What the floor costs, measured

A taller page means the reader scrolls further, the site appends more, and
hiding the next batch drops more height. Over 14 scroll steps:

| | pulled back | times | frames dropped | stalls |
| --- | --- | --- | --- | --- |
| floor, `capSteady: off` | 587 px | 1-2 | 6 | 0 |
| floor, `capSteady: reserve` | 418-838 px | 1-2 | — | — |
| no cap at all, for reference | 287-626 px | 0-1 | 16 | 1 |

The reader is moved about as often as Instagram moves them unaided, and frames
are better than with no cap at all — 6 dropped against 16, no stalls, 61ms of
long tasks against 258ms.

Two things follow that are worth saying plainly. The large SHRINK figures in
this harness — nine or ten thousand pixels — are the site's own transient spike
between its insertion and our hide landing on the next frame; they do not track
the reader being moved, and DRIFT is the number to read instead. And
`capSteady: reserve` no longer earns its keep at this page size: it was measured
better than `off` when pages were a limit, and is now indistinguishable from it.

## Paging must not send the reader to the top of the tab

Reported for the related rail and the comments: paging either one jumped to the
top of the watch page, away from the video and from what was being read. The
handlers called `window.scrollTo(0)`, which a feed survives because its top is
near the document's and a mid-page section does not.

Two attempts before the one that worked, both measured and both rejected:

**Land on the new page's first item.** Right for comments, useless for the rail:
that rail begins at page y=68, so its "start" IS the top of the tab. Measured,
the reader went from y=2013 to y=76 — the same complaint with a different
number.

**Hold the pager row's position.** The row sits at viewport y=2029 on a watch
page with the fold near 1200, so it is 800px off-screen and says nothing about
where the reader is looking. Measured drift of 493px and then 995px on
consecutive runs, which is also a reminder that one run of this is noise.

**Keep the offset.** A page change replaces every item in the section, so no
shared element survives to anchor on — the old page's items are the ones being
hidden. The number is what "retain my position" means, so the number is what is
restored, over four frames because the site goes on reflowing after the hide
lands.

| | before the press | after |
| --- | --- | --- |
| related rail | y=1805 | 1,444 / **1,781** / **1,778** |
| comments | 1,444 / 1,781 / 1,778 | 1,487 every time |

The rail retains position within about 25px on settled runs, against y=0 before.
The first run of a fresh page drifted 361px, which is the site still laying out.

Comments landing on 1,487 from every starting point is the browser clamping to
the new document height rather than a jump: that page is shorter than the
offset the reader was at. It is the one case `capSteady: reserve` is for.

Not checkable in the suite: the harness page does not scroll — `scrollHeight`
equals `innerHeight` and the maximum offset is 0 — so every number here is from
the live site, and a regression in this behaviour would not red the suite.
