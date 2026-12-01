# Instagram's scroll, and what the cap does to it

Reported 2026-12-01 against build 0.26.0, with a screen recording, as something
the keep-position work had caused. It had not. Measured with
`python3 -I tools/uat/scroll_jank.py on 14 <mode>`, which samples the offset,
the document height and the post under the middle of the viewport every 200ms
while scrolling nothing, so anything that changes is the page moving by itself.

## It is not a regression

| build | jank events | DRIFT | worst backwards jump |
| --- | --- | --- | --- |
| 0.25.0 (before keep-position) | **18** | 3 | 707px |
| 0.26.0 (after) | **15** | 3 | 707px |

Same arm, same control, `git checkout 8f2112d -- src/content/apply.js` and the
launcher restarted between them. The keep-position change did not cause this and
slightly reduced it.

## What does cause it

| arm | jank | DRIFT | worst jump | SWAP | posts Instagram mounts |
| --- | --- | --- | --- | --- | --- |
| cap **off** | 4 | 0 | 0px | 1 | **8** |
| cap on, `off` | 15, 13 | 3 | 707px | 2 | **49** |
| cap on, `anchor` | 11, 9, 12 | 1 | 707px | 0 | 41 |
| cap on, `reserve` (as shipped) | 14 | 6 | 840px | 0 | 46 |

The cap is the cause, and the mechanism is the collapse. Hiding a page's posts
takes them out of flow, so the document falls by up to **11,200px** in a single
step. A short page keeps Instagram's own loader in view, so it loads again, so
more posts are hidden — with the cap on it mounted **49** posts where the same
feed mounted **8** with the cap off.

The reader does not feel SHRINK directly. What they feel is DRIFT — the offset
moving with nothing scrolling, by up to 707px — and SWAP, the post under the
middle of the viewport changing. `anchor` takes DRIFT from 3 to 1 and SWAP from
2 to 0.

## The default moved to `anchor`

`capSteady` shipped as `off`, and the reason recorded in `test/engine.test.js`
was that the other two move the reader's viewport, "which is not a decision a
default gets to make". The measurement contradicts it: under `off` the page's
own collapse moves the reader three times a run. `off` is not the value that
leaves them still. `anchor` moves the viewport deliberately in order to move it
less.

Absent and unrecognised are now kept apart. An absent setting takes
`CAP_STEADY_DEFAULT`; a value the engine does not recognise is still `off`, so a
settings blob from a newer build cannot switch viewport movement on in an older
one. That reason was already recorded in engine.js and survives.

**This reaches new installs only.** `saveSettings` persists the whole merged
object, so a profile that has ever saved settings already holds
`capSteady: "off"` explicitly and keeps it. An existing reader has to change it
once in the options page.

## `reserve` never worked, and now does

`reserveHeight` measured `document.documentElement.scrollHeight` *after* the
hide loop had run, so its high-water mark only ever saw collapsed heights. On a
page's first pass `reserveHigh[key]` was unset, `high` became that collapsed
measurement, and the fill was **0** — the spacer was zero at exactly the moment
the document shortened. The mode's own checks asserted a spacer was present and
counted one of them, which a spacer of height 0 satisfies.

Fixed by taking the height before the hides and seeding from that. Measured
after: the document is held at 40,029px instead of collapsing to 4,288px, and
SWAP is 0.

That makes the mode honest and confirms it is still the wrong default: holding
the whole document length leaves the reader in a reserved void — `vis=1`,
`centre=null`, meaning nothing of the feed was under the middle of the viewport.
`anchor` stays the default.

New check, shown capable of failing: with the seeding reverted,
`steady reserve: and the spacer holds a height, not zero` reports **0px
reserved**.

## Open, measured, not fixed

With the cap on, Instagram mounts 49 posts where it mounts 8 with the cap off —
the cap makes the site fetch *more*, which is against the point of the control
even though the reader still only sees four posts. Fixing it means stopping the
collapse without reserving the whole document length, which neither existing
mode does. SHRINK stays at 8 to 11 events per run in every mode.

## Two ways this round produced a false result

**The service worker ran a stale script while the manifest read new.** The
loaded extension reported version 0.27.0 and `UTAEngine.CAP_STEADY_DEFAULT`
`undefined`, while the same extension's own
`fetch(chrome.runtime.getURL("src/shared/engine.js"))` returned a body that
contains that symbol. The worker's `importScripts` snapshot is pinned in the
persistent profile; `pkill` plus relaunch did not refresh it, and neither did
`self.registration.update()`. CLAUDE.md says the version string is the only way
to tell two builds apart — that holds for content scripts, which are read fresh
per injection, and does NOT hold for the service worker. Anything read out of
the worker, including the settings defaults it fills in, may be from an older
build. Not solved here: the fix is a fresh profile, and this one has four
accounts signed into it.

**Counting a launcher by substring counted the shell that kills it.** `ps`
output for `pkill -f launch-with-extension` contains the string, so
`prove_build` reported two launchers with one running and refused to measure.
It now matches a python process running the script.
