# The Following feed kept loading without the button — what was fixed, and what was not

Reported: on Instagram's Following feed, posts kept arriving with the Load more
button never pressed.

## What was wrong

The display cap is the only thing between an arriving post and the reader.
Hiding the site's loading sentinel does not stop it fetching — the rule's own
evidence records `scrollHeight` climbing to 38,676 px with all three loaders
hidden (`rules/instagram.json`, `no_infinite_feed`).

Instagram serves two different home feeds on the same pathname: `/` and
`/?variant=following`, switched client-side. Every per-view store in
`src/content/apply.js` was keyed by `location.pathname` alone, so the two feeds
shared one rank table, one page counter and one cut memory.

Ranks are assigned once per permalink, in the order the reader first met the
post, and remembered. Scroll the algorithmic feed first and ranks 0..N are spent
there. Switch to Following and every post on it is ranked N+1 and up — all above
a limit of 10 — so nothing ranked below the limit, `capSeenTargets` stood down,
and `apply.js` then released the marks on everything it had previously capped.
From that point the feed was uncapped for the life of the tab, and each newly
fetched post took a rank above the limit too, so the stand-down repeated.

## What was fixed

`E.viewKey(pathname, search, viewParams)` in `src/shared/engine.js`. A view is
identified by its pathname plus only the query parameters the pack declares in
`viewParams` — `["variant"]` for Instagram. Both pathname-keyed call sites in
`apply.js` use it: the paginator and the label cutter.

Only declared parameters count, which is deliberate and measured. Keying on the
whole query was tried for the stories row and made `/?variant=following&igsh=…`
a view never seen before, buying a second request; for pagination it would reset
the reader's Load-more presses on any such navigation, which is the loss
`pagesByPath` exists to prevent.

Checks, each shown to fail with its fix reverted:

- 11 engine assertions on `viewKey`, including two declared parameters whose
  values cannot forge the `&` and `=` delimiters.
- One end-to-end assertion driven through the real paginator in Chrome
  (`test/apply.test.html`, "a view sharing the pathname gets its own page one").
  It reproduces the bug when broken: `ranked=5 shown=CCC,DDD,EEE` against a
  limit of two. It fails for all three ways of breaking the fix — reverting
  either call site, removing `viewParams` from the harness pack, or stubbing
  `viewKey`.
- `tools/check-rules.py` rejects a malformed `viewParams`, because the engine
  falls back to the pathname for anything that is not a list of strings, which
  would silently restore the bug.

## What was tried and is not in the change

**Bounding the stand-down.** When nothing visible ranks below the limit,
`capSeenTargets` reveals the whole mounted window. An attempt to promote only
the lowest-ranked laid-out posts, at most a limit's worth, was reverted: at the
shipped numbers it changes nothing. `promote` is drawn from the mounted window,
measured at about nine posts, and the slice is at `limit`, which is 10 or more.
Nine is less than ten, so the slice removes nothing and the result is
byte-identical to the blanket reveal. Measured directly against the engine:

```
window  9 limit 10  shown  9 hidden  0   whole window revealed
window  9 limit 20  shown  9 hidden  0   whole window revealed
window 20 limit 10  shown 10 hidden 10   bounded
```

Both checks written for it used a window larger than the limit — the opposite
regime from production — so neither could have caught this. They were removed
with the change.

**The 300 ms cap debounce.** `textHider` uses `requestAnimationFrame` and
records a measured symptom for the timer it replaced, so the paginator's 300 ms
`setTimeout` looked like the same defect. It is not: with the timer in place, a
post inserted past the cap is already `display:none` and carries
`data-uta-capped` when read 120 ms later. The change and its check were both
dropped rather than ship an unmeasured fix behind a check that cannot fail.

## Confirmed and still open

Each was traced in the code by a reviewer that was not given the author's
conclusion. None is caused by this change; all were reachable before it. They
are recorded rather than fixed because a correct stand-down needs live
measurement of whether it fires at all once the key is per-view, and because
piling a second unmeasured change on top of a no-op is how the first one
happened.

1. **The stand-down reveal is unbounded in the number of window slides.**
   `src/shared/engine.js`, the `!show.some(visible)` branch. Nothing is written
   to `memory` when it fires, so a revealed post keeps its above-limit rank and
   the next window reveals its own. Per pass the reader sees at most a window;
   cumulatively, scrolling alone hands them unlimited posts past the cap.

2. **One visible unkeyed item defeats the guard.** Same condition: `show`
   contains every unkeyed item, so a single mounted ad makes `show.some(visible)`
   true. The reader is then shown the ad and *zero* posts, with the mounted posts
   set to `display:none` — and on the next pass, when the ad unmounts, all of
   them. An unkeyed article is an ad or a post whose permalink has not rendered,
   both ordinary.

3. **The cap's own success can blind it.** `slotVisible` excludes anything
   carrying a hide mark, so posts the cap hid on the previous pass are not laid
   out. A window whose only sub-limit post unmounts therefore reveals every
   above-limit post in it.

4. **Flicker when a sub-limit post's layout comes and goes.** Posts past the cap
   become visible and are taken away again on the next pass. Needs a trigger —
   another control's hide mark, or a frame mid-mount — and was not reproduced
   from the sliding window alone.

5. **The page key is sampled once, at paginator build time, and the DOM lags
   it.** `apply.js`: the url poll is 400 ms and the navigation settle 120 ms,
   while `sync()` runs on a 300 ms mutation debounce. On an in-app switch
   between the two feeds, `capSeenTargets` is called with the new feed's
   articles and the old feed's rank table, so about nine permalinks from the
   other feed are written into it permanently — nothing ever clears
   `capMemoryByPath`. The reader's page budget is spent on them, and `ranked` in
   the validation report is inflated by the same number.

6. **A repeated declared parameter keys inconsistently.** `?variant=&variant=following`
   and `?variant=following&variant=` produce different keys, because `get` takes
   the first occurrence. Which feed Instagram serves for a repeated `variant` is
   not known, so neither key can be called the wrong one yet.

## Confirmed live

`tools/uat/following_cap_views.py`, signed in, `no_infinite_feed` on and
everything else default, both arms run the same sequence: load `/`, press Load
more once, then switch to `/?variant=following` with `history.pushState` and no
document load.

| arm | `/` ends at | Following starts at | limit there | capped |
| --- | --- | --- | --- | --- |
| `viewParams` declared | pages 2 | **pages 1** | 10 | 1 |
| `viewParams` removed | pages 2 | **pages 2** | 20 | 0 |

The removed arm is the reported bug: the Following feed inherits the other
feed's Load-more progress and caps nothing. An earlier run of the same control
reached pages 3 on `/` and handed Following limit 30 with 0 capped.

A longer run with the fix in place (`tools/uat/following_cap_live.py`) scrolled
the Following feed to the bottom six times after spending 23 ranks on `/`:
`capped` rose 7 -> 30, the document stopped growing at 9,191 px from the second
scroll onward, the only control at the end was the Load more button, and no
loading spinner was ever visible.

Still not confirmed: whether `show.some(visible)` is false on the live feed deep
in a capped scroll, which is the premise of the open findings above rather than
of the fix.

## Two ways this measurement lied before it worked

Both cost a wrong answer that looked like a result, and both are now guarded in
the script rather than remembered.

**The press missed, and a missed press reads exactly like a working fix.**
`pages.set` is the first statement in the click handler, so a click that lands
always raises `pages`; four straight presses left it at 1. The cause is that the
button MOVES between reading its rect and clicking it — measured at 2,756 px in
under a second with `scrollY` unchanged, because the site injects posts above it
(`tools/uat/press_probe.py`). The aim is now hit-tested with `elementFromPoint`
and the click follows with no sleep in between. Before that, `pages=1` on the
second feed was read as the fix working when it was the harness failing.

**`ranked` cannot answer the question.** The two feeds share most permalinks, so
a shared rank table and a fresh one both show a number that drifts upward: the
first live run read 23 on `/` and 25 after the switch, which is consistent with
either. `pages` has exactly one correct value per view, which is why the test
stands on it.
