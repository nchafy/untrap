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

## Starting the flow, and the photo (0.30.0)

Reported 2026-12-04: the tile opened the mobile view but did not start the
create-story flow. Then: can it start without opening the window at all?

**Not without the window.** The desktop page has **zero** file inputs, measured
twice — the composer only exists in the bundle Instagram serves to a phone's
User-Agent, so there is nothing in the feed to start.

What the flow actually is, measured with `tools/uat/story_flow_probe.py`:
pressing Instagram's own "Your story" clicks a hidden
`input[type=file][accept="image/avif,image/jpeg,image/png"]` and does **nothing
else**. No route change, no modal. The flow IS the file picker.

So the auto-press that was written first could never work, and
`tools/uat/story_picker_gesture.py` says why:

```
user activation when a script runs: isActive=False hasBeenActive=False
showPicker(): NotAllowedError: Failed to execute 'showPicker' on 'HTMLInputElement'
```

Chrome refuses a picker to a script, and user activation does not cross into
another tab. The reader's press on the tile in the feed is the only gesture
there will ever be.

### What it does instead

1. The press opens the picker **in the feed**, in the same turn — no window yet.
2. A cancelled picker opens nothing.
3. The chosen photo crosses to the worker as base64, because extension
   messaging structure-clones and a `File` does not survive it.
4. The worker opens the 430-wide window, and when **Instagram** has loaded —
   not when `about:blank` has — injects into the page's own world: a portrait
   `screen.orientation`, then the photo assigned to Instagram's input with
   `DataTransfer` and a dispatched `change`.

Live, through the extension (`tools/uat/story_handover_live.py`, build 0.30.0):

```
at='/create/story/'  screen.orientation='portrait-primary'
screen=[430, 900] viewport=[430, 857]
rotate prompt: False        can post: True
buttons: ['Close', 'Add AI label', 'Add to your story']
big visuals: [CANVAS 430x857, CANVAS 430x857, CANVAS 430x857]
session rules after closing: []
```

The reader picks a photo and the editor is in front of them on it. The only
thing left is **Add to your story**, which the extension never presses.

### Three errors of mine, and what each cost

**The auto-press.** Built on the assumption that a click the extension makes
can open a picker. It cannot, and the earlier probe could not see it because it
replaced `HTMLInputElement.prototype.click` with a recorder — measuring that the
tile *asks* for a picker, not that one opens. Deleted.

**about:blank completes.** The window is created at `about:blank` so the
User-Agent rule lands before the first request, and that blank load fires
`onUpdated` with `status: "complete"`. The one-shot listener fired on it, took
itself off, and the Instagram load was never furnished: live, the window sat on
`/` with a landscape screen and no photo. The listener now requires an
instagram.com url. Nothing in the worker suite could see it, because the arm
chose which statuses to fire — it now fires `about:blank` first, as the browser
does, and that check fails with *"2 injections into about:blank"* when the guard
is removed.

**The orientation retraction.** `story_orientation.py` found the editor needs a
portrait `screen.orientation`, which is right. It was then removed anyway, on a
live run that showed the editor drawing while the orientation read
`landscape-primary` — a reading taken by a probe injected **without**
`world: "MAIN"`. The isolated world shares the DOM but not the JavaScript, so a
property redefined in the page's world is invisible there: the probe said
landscape while the page saw portrait. With the patch gone the same window
showed *"Rotate your device to add to your story."* and offered no way to post.
Restored, and the probe now reads the page's own world.

## What the web editor will not do

Reported 2026-12-04: the photo cannot be moved, and a second photo cannot be
added. That is Instagram's web editor, not the extension.

`tools/uat/story_editor_caps.py` on the window the extension opens, build
0.30.0, at `/create/story/` with the photo loaded on three 430x857 canvases:

```
controls the editor offers (3):
    <button> 'Close'
    <button type=button> 'Add AI label'
    <button type=button> 'Add to your story'
inputs (0):
a pointer drag of 120px up the canvas: canvas pixels changed: False
```

No text, sticker, draw, crop, layout or add-photo affordance, and **no file
input left on the page**, so there is nothing a second photo could be added
through.

The page also believes there is no finger — `maxTouchPoints` 0, `ontouchstart`
absent, `(pointer: coarse)` false — which would have been a reasonable
explanation, since an extension can redefine those in the page's own world.
`tools/uat/story_editor_touch.py` rules it out. The same flow with CDP touch
emulation, `maxTouchPoints=5 ontouchstart=True coarse=True`:

| arm | controls |
| --- | --- |
| no touch | `['Close', 'Add AI label', 'Add to your story']` |
| touch emulated | `['Close', 'Add AI label', 'Add to your story']` |

Identical. Neither arm leaves a file input behind. So the editor is this bare by
design and nothing the extension can set will add to it.

**What that leaves.** Editing would have to happen BEFORE the handover, in the
extension: pick several photos, arrange them on one 1080x1920 canvas, export a
single image and hand Instagram that. Instagram would see one photo and the
reader would get the layout they chose. Not built — it is an image editor, and a
decision about scope rather than a measurement.

Posting several stories one after another already works: the flow is one press
per photo.
