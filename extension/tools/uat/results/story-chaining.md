# Getting to the next story from the injected row

Reported: a story opened from the row on the Following feed plays one account
and there is no way to reach the next one.

## What was measured

Signed in, controls at their defaults unless named, live on instagram.com,
2026-11-23. Each route judged by the same two things: does Instagram's own
viewer boot (video, progress bar, a Next control), and does the account change
with no further input.

| route | viewer boots | chains | evidence |
| --- | --- | --- | --- |
| native tray click, trusted | yes, 2,166 nodes | **yes**, artemer → prattfinearts | `tools/uat/story_chain.py native` |
| the row's anchor, `/stories/<user>/` | **no** — 362 nodes, 0 videos, 0 progress bars, no arrows | no | `story_chain.py our` |
| `history.pushState` alone | partial: video and bar, no arrows | no | `story_route.py pushstate` |
| `pushState` + `popstate` event | yes, 1,706 nodes, Previous and Next | no | `story_route.py popstate` |
| a synthetic anchor click event | no — not intercepted, 343-node stub | no | `story_route.py link-event` |
| **native tray click, SCRIPTED** | yes, 2,395 nodes | **yes**, lilfantome → anderson.hsiao28 | `story_scripted.py` |

Two things follow, and together they are the fix.

**Chaining is a property of how the viewer is entered, not of the viewer.**
A url and a `popstate` both reach the viewer with ONE account in its context.
Pressing Next is not merely unhelpful there — the control is absent, and stays
absent after 20 seconds of hovering, because there is nothing to go next to
(`story_next.py`). The tray hands the viewer the whole tray, which is where the
chain comes from.

**An untrusted click enters it the same way a trusted one does.** This is the
load-bearing measurement: a content script cannot forge a trusted event, so if
the handler had been gated on `isTrusted` the route would have been closed.
It is not.

## What was built

The row hops through the feed that has a tray. A plain left click on a face
records the account in `sessionStorage` and goes to `/`; on arrival the content
script veils the feed, polls for Instagram's tray, dispatches the pointer
sequence on the matching item, and clears the marker. Instagram does the rest.

Nothing private is called: no `doc_id`, no mutation, nothing that can rotate.
The alternative — the in-page viewer parked unreviewed on `wip/stories-viewer`,
3,318 lines — needed two rotating `doc_id`s and wrote seen-state to the
account. It is no longer necessary.

The marker is in `sessionStorage` and not in the url because the url cannot
carry it: `resolveRedirect` matches `^/$` against the path as well as the whole
string, so `/?anything` is still rewritten to `/?variant=following` by
`land_on_following` and the tray is never reached.

Every other way of using the link is left alone, which is why the item is an
`<a>` with a real href: a command-click, a middle click and Copy link address
all still go to that one account's story.

## End to end, as a reader

`tools/uat/story_hop_live.py`, a trusted press on the first face in the row.

| | `land_on_following` on | off |
| --- | --- | --- |
| viewer boots | yes | yes |
| chains with no input | yes, lilfantome → anderson.hsiao28 | yes, same |
| articles visible during the hop | **0 of 0**, veil present | 0 of 0 |
| after closing the viewer | `/?variant=following`, row present | `/`, which is what was asked for |

The loop closes itself: when the viewer is shut the url returns to `/`, the
marker is long gone, and `land_on_following` carries the reader back to the
Following feed without the hop knowing anything about it.

## Two harness defects found on the way

**A 345-node page was previously called "landed on the viewer."** It is the
stub: no video, no progress bar, no arrows. The node count alone was read as
success. Any claim that the row's link opened a working viewer came from that
reading and was wrong.

**The arrows are not reliably present on first read.** One run found
`['Previous', 'Next']` immediately and the next found none with the viewer
otherwise identical — video, progress bar, 1,651 nodes. Hovering for 20 seconds
did not produce them, which is what established that their absence is the
one-account context rather than a hover affordance. A single read of
`[aria-label]` is not evidence either way.

## Not established

Whether the chain continues past the second account, and what the viewer does
when it reaches the end of the tray. The watch window closed on the second
account both times; nothing here says what the twentieth does.
