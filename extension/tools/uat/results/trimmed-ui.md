# One switch per decision

Asked for 2026-12-04, with a target list per app. The options page drew a row
per control, so the interface was as long as the rule file. It now draws
switches, read live off the rendered page by
`python3 -I tools/uat/options_switches.py` at build 0.31.0:

| app | controls | switches |
| --- | --- | --- |
| YouTube | 25 -> 23 | **17** |
| Instagram | 24 -> 23 | **16** |
| LinkedIn | 14 | **13** |

Every row carries a label and a switch — 0 with neither, measured — and
Instagram's one networked control still discloses itself on the row it now
shares.

## The rules are not merged

Each control keeps the selectors, the page size and the evidence measured for
its own surface. Four of YouTube's limit infinite scroll, on four surfaces, at
page sizes of 12, 10 and 10 and one by a different mechanism entirely
(`blockScroll` on the Shorts swipe). Collapsing them into one rule would throw
that away. A pack instead declares `groups: [{id, label, members}]`, and the
interface asks the engine what to draw.

A group takes the position of its first member, so the order a pack lists its
controls in is the order the reader meets. Instagram's was reordered to the list
given; YouTube's and LinkedIn's already matched.

## A switch reads on when ANY member is on

Not all. A reader upgrading from before a group existed may have one member on
and the rest off, and a switch reading off while something applies to the page
is a lie. Turning it on brings the rest up to it — verified on the real page by
`tools/uat/options_group_toggle.py`:

```
after one press: 4 of 4 on -> [no_infinite_home, no_infinite_related,
                               no_infinite_comments, no_shorts_swipe]
after pressing again: none on
with only one member on, the switch reads: on
```

## Behaviour changed, not only presentation

- **Hide all Shorts** now also redirects a `/shorts/` link to the normal
  player. A reader who hides Shorts and then follows one from elsewhere lands in
  the player, not the swipe feed.
- **Disable Reels** is one switch over all four reels controls.
- **Hide suggested and sponsored posts** hides ads too. The list said "Hide
  Suggested For You"; the label says "and sponsored" because the switch now does
  that, and a label that under-describes is worse than a longer one.
- **The Instagram stories row stopped being always-on** and joined "Open
  Following instead of Home feed" — redirected there, Instagram sends no stories
  tray, so the extension draws one. That leaves the pack with no always-on
  control, which is what the product line asks of everything else.
- **The compose tile is one control for both feeds.** `composeTile.before` takes
  a list, and `storiesRow.compose` is gone: it was one capability behind two
  mechanisms, and once the row joined the Following switch the row's tile would
  have ridden on that while "Create stories" sat on another.

## Stripped

| control | why |
| --- | --- |
| `youtube/no_autoplay` | YouTube offers the same switch itself |
| `youtube/hide_action_row` | hiding like, share and save was not wanted |
| `instagram/land_on_dms` | "Open Following instead of Home feed" was chosen for this app, and the two could never both apply — each redirects from `/` |

`stopAutoplayNext` went with YouTube's autoplay control: it was the only
declarer in any pack, so it is gone from the engine, the content script, the
wiring list and its checks. Not `stopAutoplay`, which pauses media and which
three packs still use.

## Two things that cost the presets

**Standard no longer redirects to the Following feed.** The stories row makes
the pack's only network request and `check-rules.py` refuses to let a preset
switch that on; members of one switch share tiers, so the whole switch left the
presets with it. The switch is still there to be turned on.

**A declared conflict now binds only where a reader could express it.**
`no_infinite_related` conflicts with `hide_related`, and strict holds both — but
nobody can paginate the related column alone any more, and the pager row sits
inside the container that strict hides, so nothing visible breaks. The check
compares switches: a conflict binds when every member of one conflicts with
every member of the other, and a partial overlap is allowed.

## Checks, and one that was vacuous

The counts are asserted per app, plus: every control in exactly one switch, a
group label never blank, a group driving more than one control, and the four
shapes of malformed group declaration all dropped. `check-rules.py` adds
`GROUP_DOUBLE`, `GROUP_MEMBER_MISSING` and `GROUP_TIERS_DIFFER`, each shown
firing with its own message.

One check did not earn its place at first. "A preset sets a whole switch" passed
with the normalisation deleted, because the shipped packs give every member of a
switch the same tiers — so the packs could not exercise it. It now runs against
a pack that disagrees with itself, and fails with `{"a":true,"b":false}` when
the normalisation goes.

## A hang, not a missing tile

The compose tile is placed before each element its rule names, and the marker is
per PLACE. With one marker per rule the second placement finds the first's
marker, removes it, inserts its own, the observer fires, and the two alternate
for ever: the content-script suite stopped answering and the CDP socket timed
out. Added to `tools/uat/README.md` — a placement keyed on anything coarser than
the thing being placed must be checked with more than one present.
