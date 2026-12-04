# Posting a story from the web

Asked 2026-12-04: post stories from the web view, from the stories row on Home
and Following, following Instagram's own design. Shipped in **0.29.0**.

## What Instagram requires, measured

`tools/uat/story_ua_only.py` and `tools/uat/story_header_only.py`, signed in:

| User-Agent | viewport | media file inputs | "Your story" tile |
| --- | --- | --- | --- |
| desktop | 1512 | 0 | no |
| desktop | 390, mobile, dpr 3 | 0 | no |
| iOS Safari | 1512 | **0** | no |
| iOS Safari | 390, mobile, dpr 3 | 3 | 98x108 |
| iOS Safari | **430, not mobile, dpr 2** | **3** | **98x108** |
| iOS Safari **header only**, `navigator.userAgent` left desktop, 430 | | **3** | **98x108** |

Three things follow, and all three shaped the implementation:

1. **Width decides it**, not touch emulation and not device pixel ratio. 430 works, 1512 does not.
2. **The request header alone is enough.** With `navigator.userAgent` left as the desktop string the composer still appeared, so nothing is injected into the page's world — the racy part was never needed.
3. **Photos only.** The inputs accept `image/avif,image/jpeg,image/png` and `image/jpeg`. No `video/*` on any of them.

## How it is done

A `button` in the stories row asks the service worker, which opens a 430-wide
popup at `about:blank`, puts a session `declarativeNetRequest` rule on that tab,
and only then sends it to Instagram. The order matters: a window created
straight at Instagram sends a desktop header for the one request that decides
which app is served.

The rule is bound to the tab **and** to `instagram.com` / `cdninstagram.com`.
Bound to the tab alone, a reader who typed another address into that window
would announce a phone to a site that never asked for one. It is removed when
the tab closes.

The permission is `declarativeNetRequestWithHostAccess`, not
`declarativeNetRequest`: the narrower one works off the host permissions the
extension already holds for instagram.com, so it asks for no new site access.

### End to end, live

`tools/uat/story_composer_live.py`, build 0.29.0:

```
the worker answered: {'ok': True, 'tabId': ..., 'windowId': ...}
rule ...: user-agent='Mozilla/5.0 (iPhone; CPU iPhone '... tabIds=[...]
          domains=['instagram.com', 'cdninstagram.com']
the composer tab: w=430
  at='/' innerWidth=430
  navigator.userAgent as the page sees it: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 1'
  media file inputs=3 accepts=['image/avif,image/jpeg,image/png', 'image/jpeg', ...]
  'Your story' tiles: [[98, 108]]
session rules after closing the window: []
```

## Where the tile sits

| feed | where | the tile |
| --- | --- | --- |
| Following | first in the injected stories row | 90x102, top 75 |
| Home | a row of its own, immediately above Instagram's tray | 90x102, top 27 |

Two surfaces because the injected row is Following-only by design — it declares
`query=variant=following`, since Home already shows Instagram's own tray and a
second full row beside it would duplicate it. Both draw the **same**
`composeItem`, at the row's own `STORY` tokens and the palette read off the
feed, so neither can drift from the other.

### Not inside Instagram's tray, and why

The first attempt put the tile into `div[data-pagelet='story_tray'] ul`. It
broke that tray, measured:

| | |
| --- | --- |
| our tile | 90x108 at left=295 |
| their item [2] | 90x108 at left=**295** — the same place |
| their 1px sentinel | pushed out to left=2672 |
| the list's clientWidth | collapsed to 91, against the tray's own 630 |

Their faces are positioned by their own code on a 104px pitch from left=295, so
a node that code does not know about takes a slot and two faces land on top of
each other. The engine has to leave a working page, so the tile went into a
sibling row instead.

Proven not to disturb them, `tools/uat/tray_undisturbed.py`: with the control
off and then on, their 12 faces sit at identical positions —
`[[90,295],[90,399],[90,503],...,[90,1439]]` both times — and the tray is
630x124 in both arms.

## Checks

15 in the stories suite, 15 in the worker suite. Shown capable of failing:

| what was broken | which check went red |
| --- | --- |
| the tile not rendered | 13 checks, each naming what it could not measure |
| the tile appended last | the tile is the first item |
| the tile ignoring the rule flag | a row that does not ask for it has no tile |
| the window created straight at Instagram | the window starts blank |
| the rule not bound to Instagram | and to Instagram, so no other site is told a phone asked |
| the window forgetting its width | narrow enough for the composer to be served |
| the cleanup listener removed | closing the window removes its rule |

## Two ways this round produced a false result

**A geometry check that throws instead of failing.** The first version read
`tile().getBoundingClientRect()` straight. With the tile removed from the
product the arm died and the suite reported **nothing at all**, which reads as a
hang rather than as a defect. Guarded now: a missing tile fails thirteen checks,
each saying it had nothing to measure.

**A probe that created its own tab instead of reading the one under test.**
`uta.Tab(url)` CREATES a target and sets a viewport on it — it does not attach
to an existing one. So `story_composer_live.py` opened its own 1600-wide
Instagram tab, found no composer there, and reported the feature broken while
the popup it was meant to read sat untouched. It now reads the window by its
Chrome tab id through `chrome.scripting.executeScript`.
