# Pressing play must not be a navigation

Reported 2026-12-04: unpausing a video in the feed lands on the Reels view, with
a request for a toggle that disables redirects to `/reels`. Measured on the
signed-in Following feed with `python3 -I tools/uat/reels_hop.py`.

## What carries the reader there

A feed video that is a Reel sits inside `<a href="/reels/<id>/">`, and that
anchor wraps the video and nothing else:

| box | size |
| --- | --- |
| the anchor | 468 x 585 |
| the video | 468 x 585 |
| the article | 470 x 689 |

Pressing the middle of the video hit the anchor. The recorded navigation, in
order, was `click-through-anchor -> /reels/<id>/`, then `pushState ->
/reels/<id>/`, then `replaceState` twice. The url went from
`/?variant=following` to `/reels/<id>/` **with the video still paused** — the
press neither played the video nor stayed put.

Two of the three videos in that feed carried no anchor at all and unpaused in
place, which is why the guard keys on the anchor rather than on the video.

## What the control does, and what it refuses to do

`play_not_reels` swallows a left click on an anchor that (a) wraps a video and
(b) resolves into a declared path. The press then plays or pauses that video,
because swallowing alone would leave a press that does nothing — the site's own
handler leaves it paused.

Entry is not refused, which the product line requires:

- an anchor with no video in it is an ordinary link, so the **Reels tab still
  navigates**;
- a modified click — meta, ctrl, shift, alt — is a deliberate request for a new
  tab and is left alone;
- the same post is linked from **outside** that anchor as `/p/<id>/`, measured
  on the same post, so the reel stays one click away in the post view rather
  than the swipe feed.

Scoped to `^/$` and `^/explore`, not to `/reels` itself: a reader already there
went deliberately.

## Measured, build 0.28.0

| arm | url after the press | navigation calls | pressed video |
| --- | --- | --- | --- |
| guard off | `/reels/Dgh_KHlhVjl/` | 4 | gone with the page |
| guard on | `/?variant=following` | **0** | **playing** |

Both arms run from the same script, and the `guard-off` arm fails if it does
*not* hop — an arm that reproduces nothing makes the other one worthless.

## Checks, and one that was removed

Nine checks in the content-script suite. Shown capable of failing:

| what was broken | which check went red |
| --- | --- |
| the guard not wired at all | the tile press is swallowed; and it plays; and it pauses |
| swallowing every anchor, not only a tile | the Reels tab still navigates |

A tenth check was removed rather than kept. `blockHop` re-reads
`location.pathname` when the press arrives instead of trusting the screen it was
wired for — the reason measured and recorded on `blockScroll`, that the guard
outlives the navigation which built it. Neither way of checking that works in
this harness: enabling a control scoped to another path wires no guard at all,
because `activeControls` drops it before the behaviour layer sees it, and that
check stayed green with `if (!onDeclaredScreen(s)) continue;` deleted; moving
the path under a live guard with `pushState` hung the suite, because the content
script reacts to a navigation to a path none of its screens declare. The
behaviour is covered live by `reels_hop.py` and nowhere else.

## A way this harness produced a false result

The first version of the arm read `event.defaultPrevented` after dispatching a
click. For every case the guard must ALLOW, that let a real click reach a real
anchor and the harness page navigated away — the suite died with an uncaught
error and no result at all, three times, which reads as a hang rather than as a
failure. The arm now observes at a probe on `document` capture, which the guard
runs before, and cancels the click there so nothing navigates.

The live probe also read the wrong element: `main article video` returned the
first video in the feed, four posts above the one under the point, so a working
press reported `paused=True` about something it had never touched. It now finds
the video by the anchor it pressed.
