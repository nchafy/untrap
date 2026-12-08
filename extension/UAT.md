# Browser UAT

Round 1 measured build 0.12.0; round 2 carries the Instagram overhaul and ships 0.13.0; round 3, at the end of this file, measures the stories tray against Instagram's own, turns it on by default and ships 0.15.0; round 4 keys per-view state by the view, matches the native tray in both themes and chains a story through the tray, and ships 0.16.0; round 5 reproduces the scroll jank, offers two ways for the cap to absorb its own reflow and ships 0.17.0; round 6 replaces the limit with the site's own service load as the page and ships 0.18.0; round 7 adds the numbered pager row and the minimum-page floor and ships 0.19.0; round 8 makes one press advance one page and the row always highlight it, and ships 0.20.0; round 9 holds the reader's place when a page is picked, by the displacement of the row they clicked rather than by the scroll offset a shorter page makes unreachable, and ships 0.26.0 (`tools/uat/results/keep-position.md`); round 10 attributes Instagram's scroll jank to the cap's own collapse rather than to that change, makes `capSteady: reserve` actually hold a height, moves the default to `anchor` on the measurement, and ships 0.27.0 (`tools/uat/results/instagram-scroll-0270.md`); round 11 stops a press on a feed video being a navigation to Reels and ships 0.28.0 (`tools/uat/results/reels-hop.md`); round 12 adds a Your story tile to the stories row on both feeds and opens Instagram where its composer exists — narrow, and asked for as a phone — and ships 0.29.0 (`tools/uat/results/story-compose.md`); round 13 picks the photo in the feed, where the reader's own press is the only gesture Chrome will accept for a file picker, and opens the window already at the editor on that photo, shipping 0.30.0.; round 14 draws one switch per decision instead of one per control — 17 for YouTube, 16 for Instagram, 13 for LinkedIn — and ships 0.31.0 (`tools/uat/results/trimmed-ui.md`).; round 15 stops a redirect firing on Instagram's outbound link shim, where it was replacing a bio link's destination with the Following feed, and lets the reels guard run on every page, shipping 0.32.0 (`tools/uat/results/shim-redirect.md`).; round 16 stops the compose tile's observer sweeping the document on every mutation batch, which is scroll jank the extension itself caused, and ships 0.33.0.; round 17 brings the popup to the same switches the options page draws — it had been left on a row per control, 23 against 17 — and ships 0.34.0.; round 18 gives YouTube and LinkedIn the query parameters their views are told apart by — every search shared the key /results and every video shared /watch, so the previous view's page pointer hid the new one's content until a reload — and ships 0.35.0 (`tools/uat/results/view-identity.md`). Handles in this file are pseudonyms: the accounts measured were real and are not published.

What the installed extension was observed to do to the live sites, as opposed to
whether its selectors match captured markup. That distinction is the point of
this file: every result in `VALIDATION.md` to date was produced by a browser
with **no extension loaded in it**, because Google Chrome refuses
`--load-extension`.

Chrome 157.0.8103.52, profile `~/.uta-chrome-profile`, all four accounts signed
in. Harness and method: `tools/uat/`. Scorecard below is per control.

## The bar

A control is validated only when **all five reps passed and all five ran on
different pages**. `tools/uat/aggregate.py` enforces the second half — five reps
against one url is one measurement repeated — and each tab has its HTTP cache
disabled. Reverting is part of the pass: every rep turns the control on,
measures, turns it off, and measures again.

Shown capable of failing before any result was accepted: with the extension
doing nothing, the comparator reports FAIL for every control it is asked about
(`hide_shorts` "visible 25 -> 25 (expected 0)", `blur_media` "filtered 0 -> 0",
`hide_explore_nav` "0 of 6 candidates marked", `no_infinite_home` "no Load more
button"). With `hide_shorts` genuinely on, the same comparator reports PASS.

---

## Scorecard

| | count |
|---|---|
| Validated, 5/5 on 5 different pages | **65 of 70** |
| Functional defect | 1 |
| Selector no longer matches the live site | 4 |

`aggregate.py` over `results/results.jsonl` reports 50 of those 65 on its own.
The other 15 are controls the sweep cannot reach from a plain page load and
which have their own suite: the four REDIRECTs and the gate numbers
(`behaviours.py`), the four autoplay controls (`autoplay3.py`, and `final2.py`
for YouTube's toggle), the five state-dependent surfaces (`statetests.py`), and
`hide_more_replies`, `hide_stories_tray` and `remove_suggested_module`
(`followup.py`, `final2.py`), which need more than five pages to separate an
absent surface from a missed one.

Raw rows for every number here are in `tools/uat/results/`.

Also validated: all 4 presets × 4 apps × 5 reps against `presetState`; defaults
all-off with both gates off; the opening gate in every mode; the time log's
heartbeat period; and the network surface, which is one call site rather than
none — see below.

### The one functional defect

**`linkedin/no_infinite_search` works on half of search queries.** Its
`pagination.item` selector matches 3–10 rows on pages that render ~128
`div[componentkey]` result rows, so the item count never reaches `pageSize: 10`,
`shouldSealLoader` never seals, and no Load more button is built. Measured over
ten queries:

| query | items matched | pager |
|---|---|---|
| python | 69 | yes |
| product | 31 | yes |
| manager | 25 | yes |
| data | 17 | yes |
| engineer | 11 | yes |
| sales | 10 | **no** |
| nurse | 8 | **no** |
| design | 4 | **no** |
| test | 3 | **no** |
| london | 3 | **no** |

Reproduce: `python3 -I tools/uat/followup.py`. The control reports itself as on
while the search feed keeps scrolling forever, which is the misleading case —
the reader has no way to tell the difference from the options page.

### Selectors that no longer match

Not code defects. Each is a rule carrying `"sourced": true` for a selector that
now matches nothing.

| control | measured |
|---|---|
| `reddit/uncount` | `shreddit-post faceplate-number` → **0** on new Reddit, while a bare `faceplate-number` matches 21. Works on old Reddit: `.score.unvoted` 25 → 0 hidden, 5/5 across five subreddits |
| `reddit/hide_aggregated` | no `/r/popular` or `/r/all` link anywhere on the new Reddit home |
| `youtube/hide_search_shelves` | `ytd-horizontal-card-list-renderer` → 0 on four different queries |
| `instagram/hide_activity_badge` | both selectors → 0, and `svg[aria-label='Activity Feed']` → 0. Already `"sourced": false`, so the pack is honest about this one |

`youtube/hide_playables` is **not** on this list. It matched 0 on one sampled
load, then 2 on every one of five home variants, hidden 5/5 — the shelf is
intermittent on the live site, not gone. It was only ever reported absent
because the first sweep used one url five times.

### Surfaces that are not on every load

These passed everywhere they appeared and never failed. The rate is recorded so
a future run does not read an absent surface as a regression.

| control | result |
|---|---|
| `instagram/hide_stories_tray` | 8 pass, 0 fail, 2 loads with no stories, of 10 |
| `instagram/remove_suggested_module` | 7 pass, 0 fail, 2 loads with no module, 1 navigation timeout, of 10 |
| `reddit/hide_more_replies` | 5/5 on the most-commented post of five subreddits (96, 81, 65, 56, 43 controls hidden). Absent on posts with shallow comment trees |
| `reddit/hide_carousel` | 5/5 on subreddits that have galleries; r/EarthPorn had none |

### Controls needing a page state, validated once driven into it

`hide_search_suggestions` (a typed search box — it is a `<textarea>` now, and
synthetic input events do not make YouTube fetch suggestions, so trusted
keystrokes are used), `hide_endscreen` (a video seeked near its end),
`hide_carousel`, `hide_recent` and `uncount` (old Reddit). 25/25.

### Redirects

All four, 5/5 on five different start urls each, with the control-off negative
control also 5/5: `/shorts/<id>` → `/watch?v=<id>`, `www.reddit.com` →
`old.reddit.com`, LinkedIn feed → `/messaging/`, instagram.com →
`/direct/inbox/`. No loops, and `history.length` stays at 2, so the back button
does not put the reader back where the redirect started.

### The gate

5/5 in every mode. Off by default it never appears. The countdown disables the
button and then enables it. The typed confirmation requires the word
"continue". The own-sentence mode shows the reader's own sentence
(`“what are you here for?”` under the heading "You wrote this for yourself") and
accepts any answer of three characters or more. The pass window stops a second
visit being gated; `askEveryVisit` re-gates once its 15-second grace lapses.
Every mode let the reader through.

### Autoplay

Both halves of the claim, 5/5 per app on five different pages, measured on an
`<audio>` element the test injects so the sites' own players are out of it:

- a play nobody asked for is paused (`paused=True t=0.00`)
- a play that follows a real gesture is left alone (`paused=False t=1.96`)

The second is the product's line, and it needed care to measure: Chrome blocks
any play that no gesture ever preceded, so the first attempt had both arms
paused by the browser and proved nothing.

`youtube/no_autoplay` is different in kind — it unticks YouTube's own
autoplay-next toggle. YouTube persists that per account, so after one rep with
the control on the toggle reads off with the control off too; it is therefore
put back on with a trusted click each rep (which needs the player controls
revealed by a trusted mousemove first) and the transition is what is measured.
5/5 on five videos: held at `true` for three seconds with the control off, then
`true -> false` when it was switched on.

### Time log

The heartbeat fires at **exactly 15.0 s** intervals, 19 intervals measured over
300 s, so Chrome is not clamping the `periodInMinutes: 0.25` it is given and the
log's "add 15 s per fire" arithmetic records 1.00 seconds per real second.

That cadence is why the heartbeat was measured on its own, and not end to end.
Time accrues only while a Chrome window has **OS focus** (`sw.js` checks
`chrome.windows.getLastFocused().focused`), which is invisible from the options
page and worth stating: reading in an unfocused window counts nothing. That is
what the code intends.

**This half was never measured end to end, and could not be.** OS focus cannot
be taken from automation here. `chrome.windows.getLastFocused().focused` reads
false before and after `Target.activateTarget`, which only picks the active tab
within a window, and `osascript ... activate` did not hold it either. Two runs
logged 0 s over 245 s for that reason — the harness measuring focus, not the
heartbeat. So what is established is the firing rate and the arithmetic on it;
that a focused reader's minute records a minute follows from those two, and
needs a human at the keyboard to confirm directly.

### The levers that are not on/off switches

Each measured as a difference between two settings, five times, because "the
value is in storage" is not the same claim as "the value changed the page".

| lever | measured |
|---|---|
| `display.blurPx` | `blur(2px)` and `blur(20px)` both reach the computed `filter` on a live thumbnail, 5/5 |
| `display.degradeOpacity` | computed `opacity` is 0.9 and 0.2 as set, 5/5 |
| `display.feedPosts.youtube` | cap 4 stops the feed at 4 visible items, cap 16 at 14–15, 5/5 |
| `gate.delaySeconds` | set to 2, 3 and 4 the gate counts down from that number, with the button disabled before and enabled after, 5/5 |
| the Time pane | totals all four apps to the minute, names every app, and the clear button empties the log, 15/15 |

The display levers are read off a search page, not the home feed: this profile's
YouTube home renders no `<img>` thumbnails at all, so every one of
`blur_media`'s seven selectors matched 0 visible elements there. The stylesheet
was correct in both cases — there was simply nothing to read the computed value
off, which is a different thing from the lever not working.

### The popup

A second UI over the same settings, with its own copy of the rendering, so it
gets its own five. 15/15: it renders one tab per app, a preset applied through
the popup matches `UTAEngine.presetState` exactly, and a single checkbox
persists to storage.

### One network call site, and where it is

This finding read "no network surface" when it was taken, against build 0.12.0,
and that is no longer the state. Build 0.14.0 ships
`instagram/stories_row_following`, which asks Instagram for the stories tray its
Following feed is never sent. The finding is restated rather than deleted,
because a reader comparing builds needs to see that it changed.

Restated again in round 3, where the reader asked for the row on by default with
no switch of its own: the request is now made on **every** load of the Following
feed, rather than only for a reader who had opted in, and `hide_stories_tray` is
what stops it. The numbers below are round 2's, taken while the control was
opt-in; round 3's are measured against defaults in "The tray, identical and on
by default".

What is true of 0.14.0: exactly **one** place in `src/` can reach another origin
— the tray request in `src/content/apply.js` — and `src/shared/store.js`'s
`fetch` is of `chrome.runtime.getURL`, the extension's own packaged file, which
leaves no origin. No `XMLHttpRequest`, `sendBeacon`, `WebSocket` or
`EventSource` anywhere. The service worker reaches nothing at all: driven
through every listener it registers with traps on all five ways out, it made
zero requests (`test/sw.test.js`). Host permissions are still the four sites and
nothing else.

That count is no longer a grep in a report that rots silently. `test/sw.test.js`
walks `src/` for call shapes rather than words — `"x-requested-with":
"XMLHttpRequest"` is a header name, not a way out — and fails if the number of
off-origin call sites is anything but one, or if the one is not in the content
script. Shown to fail by adding a `fetch("https://example.com/ping")` to
`src/background/sw.js`: 3 of 15 checks failed.
`tools/negative-controls.py` holds that case and 40 others.

Round 3 added the other way a page can reach a host, which no `fetch` sweep can
see: the row now draws faces, so `test/sw.test.js` also fails if any line in
`src/` outside the row's own two in `src/content/apply.js` creates an image or
sets its source, or if the url it sets has not been through
`UTAEngine.avatarUrl`.

Measured live on the signed-in browser, 2026-11-22, after a launcher restart,
with `src/content/apply.js` verified identical in the browser and on disk by
SHA-256 — the first reading of this table was taken against a stale injected
content script and was wrong in two of its rows:

| state | tray requests | rows drawn |
|---|---|---|
| defaults (control off), `/?variant=following` | 0 | 0 |
| control on, `/?variant=following` | 1 per page load | 1 |
| control on, `/` (the feed with Instagram's own tray) | 0 | 0 |
| control on, scrolled to 6,000 and 9,000 px | 0 more | 1 |
| control on, in-app nav away and back | 0 more | 1 |
| control on, pushState appending `&igsh=…` | 0 more | 1 |

The last row is why the answer is cached per rule and not per url. Keyed on
`pathname + search` it bought a second request, because Instagram's own
navigation appends parameters; the tray is the reader's own stories list and
does not depend on the query.

The tray held 23 entries on the final run, 2 of them marked muted
(`sunnystride`, `81stavenuey`); the row drew 21 and neither muted account was in
it. Nothing appeared in the row that was not in the payload, and no unmuted
entry was missing from it. The fit was checked at both extremes: at a 400 px
viewport the row is exactly the width of the post column, wraps all 21 names and
clips none of them; at 1,900 px it is 470 px, again exactly the post's width. No
link fell outside the row's box and nothing overflowed the viewport at either
size.

The click was exercised, not inferred. A trusted click at the first link's own
centre moved the url from `/?variant=following` to `/stories/lisa.z/` and landed
on the story viewer. `document.elementFromPoint` at that centre returned the
link itself, which is the part that cannot be read off visibility or document
order.

**Not the extension: Instagram's own dialog swallows every click.** The first
attempt at that click did nothing, and the row looked broken. It was not. With
**all controls off**, a trusted click on Instagram's own post link did nothing
either: Instagram's "Turn on Notifications" prompt renders a `[role="dialog"]`
plus two full-viewport `position:fixed` layers over the whole column.
`elementFromPoint` returned one of those layers, not the link. `Escape` does not
dismiss it; "Not Now" does, and alters no account setting. Anything measuring a
click on this site has to clear that prompt first or it measures the prompt.
`test/apply.test.html` now asserts the hit test rather than visibility, so a row
that is present and unreachable fails.

Repro for every number in this section:
`python3 -I tools/uat/stories_row_live.py` from `extension/`, with
`tools/launch-with-extension.py` running.

### Unexplained navigation

Worth recording because it looks like the extension and is not. On Reddit home,
the url moved from `/` to a random post permalink and the scroll position jumped
several hundred pixels during measurement — with the extension's controls **off**
as well as on (1 of 5 reps off, 3 of 5 on), and never on YouTube in 20 reps. A
second run of the same comparison with the HTTP cache disabled saw it in 0 of 20
reps. Not attributable to the extension on this evidence.

---

## Defects found and fixed during this UAT

### Turning a control off left the page still changed

`src/background/sw.js`: `insertCSS` registered the stylesheet at `USER` origin
while `removeCSS` omitted `origin` and so defaulted to `AUTHOR`, matching
nothing. The promise **resolved**, so the empty `catch` had nothing to swallow
and nothing was logged. On youtube.com home with `hide_shorts`:

| step | `#uta-style` length | visible Shorts |
|---|---|---|
| control off | 0 | 2 |
| control on | 951 | 0 |
| control off again, +8 s | 0 | **0** |

Isolated on the same tab and stylesheet string: `removeCSS` without `origin`
resolved and removed nothing; with `origin: "USER"` the Shorts came back. This
affected all 60 CSS-operator controls — the reader sees the box unticked and the
content still gone until a reload.

### Every on/off cycle leaked another stylesheet

Same call site. Because the removal never landed, `lastSentCss` believed the
sheet was gone and the next enable inserted a second copy. Five on/off cycles of
`hide_shorts` needed exactly five `removeCSS({origin:'USER'})` calls before the
Shorts returned — one registered stylesheet per toggle, for the life of the tab.

It also corrupted later measurements: `textHideTargets` skips containers that
are already hidden, so a text-based control evaluated after other controls had
been toggled in the same tab found nothing to mark and looked broken.

**Fixed** by passing `origin: "USER"` to `removeCSS` and warning on failure
instead of discarding it. Re-measured: every CSS control in the sweep now
reverts, and `hide_shorts` and `uncount_views` each went visible → hidden →
visible on 5/5 reps.

### Neither was reachable by the existing suite

`bash test/run.sh` was fully green with both defects live — 1869 scope
assertions, 155 wiring, 734 engine, 116 DOM, 24 probe verdicts. Nothing in it
can see a mismatch between two individually valid arguments to two different
Chrome APIs.

**Added `test/sw.test.js`**: runs the worker's message handler against a
recording `chrome` and asserts the removal names the same origin as the insert,
a replacement removes before it inserts, and a failed removal is reported rather
than discarded. Wired into `test/run.sh`. Verified to fail on the old code
(exit 1, "removeCSS origin was undefined, insertCSS used USER") and pass on the
fix.

---

## Six of my own measurements were wrong first

Listed because each would have been filed as a product defect, and because a
harness that has never been wrong has not been checked. The full list, with what
each faked, is in `tools/uat/README.md`.

---

# Round 2 — the Instagram overhaul and the hover-preview bug

Build 0.13.0-dev. Driven by two reader reports: "instagram is still incredibly
difficult to use with the current setup", and "the previews play in recommended
tab of a video when stop previews playing on hover is enabled".

## Why Instagram was hard to use

Not weak coverage — misdirected coverage. `hide_explore` carried no `paths`, and
`a[href='/explore/']` measured 1/1 on `/`, `/explore/`, `/reels/`, `/nasa/` and
`/direct/inbox/`: it is the signed-in site's **only search entry**, and the
control shipped in the **light** tier. The mildest preset deleted search from
every page. `hide_explore_grid`'s `^/explore/` also matched
`/explore/search/keyword/`, so it blanked the results page a deliberate search
lands on. Meanwhile `remove_suggested_posts` reached 2 of 6 articles and the
post-divider recommender — 68 of 75 distinct posts by a Follow-button proxy,
with 0 false positives on `?variant=following` — had no control on it at all.

The pack took the utility and left the capture. 14 of 16 controls measured
mis-scoped or rotted.

## The Following feed, measured

| url | in-feed suggested posts | total |
|---|---|---|
| `/?variant=following` | **0** | 9 |
| `/` | **4**, growing while scrolling | 11 |

Shipped as `land_on_following` (REDIRECT, standard tier). Validated live after
an extension reload: 5 suggested of 12 → **0 of 9**, and the url rewritten.

Two costs, both measured and both stated in the control's evidence:
- That page renders **no stories tray**, and never receives the tray payload
  (`reels_tray` and `xdt_api__v1__feed__reels_tray` present on `/`, both absent
  there). So a stories row cannot be built from what the page holds; it would
  need Instagram's own tray query, i.e. an outbound request.
- It re-fires on in-app navigation, which costs a reload on every return to Home.

It is `standard` and not `strict` because `strict` already ships `land_on_dms`,
which rewrites the same `^/$`; an engine check fails any preset holding both.

## SPA navigation was never detected on three of the four sites

Found by validating the above. `patchHistory` replaces `history.pushState` in the
content script's **isolated world**, which has its own JS globals — so it never
sees a `pushState` the page makes. YouTube worked only because
`yt-navigate-finish` is a DOM event, and events cross worlds. Measured: with
`land_on_following` on, an in-app `pushState` back to `/` left the reader on the
default feed with the recommender running and no re-fire.

Fixed by watching `location.href` on a 400 ms timer, cleared when an orphaned
copy stands down. Re-fires 3/3 on three loads.

## The hover-preview bug was the gesture window, not the scope

The reported surface does not exist: across five watch-page configurations
(two-column, main video paused, a second video, single-column with the
All/Related/For-you strip, SPA arrival from home) at 11k–15k nodes, **no preview
media element was ever created** — 0 media events, 0 mutations. Previews are real
on home, `/results` and `/feed/subscriptions`, and there the chain ends at
`YTD-VIDEO-PREVIEW`, so the shipped scope already covered them.

The actual mechanism: `onPlay` returned on "you asked for it" **before** the
scope test, and YouTube's own hover delays — `kevlar_lockup_hover_delay: 32`,
`web_imp_hover_delay_ms: 100`, from this repo's captured watch page — sit an
order of magnitude inside the 500 ms gesture window. A press on the Related chip
waved the next preview straight through.

Now a gesture must be the reader's (`isTrusted`) **and**, for a scoped control,
claim the media (`gestureClaims` climbs 5 ancestors). Document-wide scopes keep
the permissive rule, because there is no preview-versus-player distinction to
draw there.

## Four denials introduced and caught before shipping

Recorded because each passed a green suite, and each was caught by adversarial
review or live validation rather than by the author.

| what | how it was caught |
|---|---|
| The gesture binding made Instagram reels **unplayable** on the light preset — the "Press to play" overlay sits outside the media's 5-ancestor neighbourhood | two independent refuters, then verified in code |
| An untrusted `pointerdown` from the page claimed every play for 500 ms, defeating `no_autoplay` outright on Instagram, LinkedIn and Reddit | refuter; then measured live, 3/3 reels |
| `a[href*='threads.com']`, unanchored and site-wide in the light tier, hid a Threads link a reader was **sent** in a DM | refuter |
| An armed play-repair outlived its teardown, starting playback 150 ms after the control was switched off | live validation, 3 reels |

A fifth was a no-op rather than a denial: the first fix for the Threads arm
over-corrected to `nav`-anchored selectors that match 0 on all 7 pages measured,
because the live promo is in `footer[role=contentinfo]`.

## Checks that could not fail

The same adversarial pass found four, all now fixed: the `rules/bundle.js`
staleness check **regenerated the file it was judging** (run 1 failed, run 2
passed); `floor()` read an unparsable count as a pass; the inline-script syntax
check examined only the last `<script>` block; and a scope assertion passed
vacuously on an empty list. `UNANCHORED_HREF` was a raw substring scan defeated
by any space in the selector, and is now a bracket-aware compound walk with a
17-case self-test.

## Owed

- **Two checks in `test/apply.test.html` are flaky, at about 1 run in 6.**
  "a play the reader asked for is left alone" and "a rebuild does not pause the
  video the reader started" both reported `pauses=1` on one run and passed the
  next five (114/0 each time). Both depend on the timing between an injected
  trusted press and the `play` event that follows it, so the likely cause is the
  press landing outside the 500ms gesture window under load rather than anything
  in `apply.js`. This is worth fixing rather than living with: a check that fails
  when nothing is wrong teaches the reader to re-run until green, which is the
  same habit that lets a real failure through. Reproduce with
  `for i in 1 2 3 4 5 6; do python3 -I test/drive-apply.py; done`.
- **A regression guard for the repair-timer teardown.** Two attempts passed with
  the fix reverted, so they asserted nothing; rather than keep a check that
  cannot fail, the gap is recorded at the site in `test/apply.test.html`. The
  fix rests on the live reproduction and on the timer callback re-checking only
  `media.paused`.
- `youtube/uncount_views` hides `yt-content-metadata-view-model`, which on
  `/results` is the secondary body of a playlist lockup rather than a count row.
  Flagged as over-hiding; pre-existing and unaddressed.
- The "no dead arms" check for `hide_meta_promos` asserts against a hand-written
  stage, not the captures its evidence cites.
- Not built, pending the reader: a stories affordance on the Following feed, and
  the controls `keep_media_muted`, `leave_reels`, `no_story_autoadvance`,
  `uncount_reels_counts` (no shippable anchor exists for the last).

Suite at the end of this round, all green: 1911 scope assertions, 17 predicate
cases, 175 wiring, 10 service worker, 903 engine, 162 DOM, 45 content-script
behaviour, 4 redirect destination, 24 probe verdicts.

---

# Round 3 — the tray, identical and on by default

Build 0.15.0, Chrome 157.0.8103.81, profile
`~/.uta-chrome-profile`, Instagram signed in. The reader's ask: the stories row
on the Following feed is to be **identical** to the tray on the home feed, on by
default, with no switch of its own, and `hide_stories_tray` is to turn off both
trays.

Launcher restarted before every number below, and the browser proved to be
serving the build on disk: 9 shipped files, browser SHA-256 == disk SHA-256, and
every source file's mtime precedes the launcher's start (`apply.js` 10:46:58,
launcher 10:47:31). Both are needed — a tab loaded before an edit keeps the old
content script while `fetch(chrome.runtime.getURL(...))` serves the new file, so
the hash alone has twice nearly produced a false report. The injected build is
identified by a value only it produces: `[data-uta-story-ring]`.

Repro for this section: `python3 -I tools/uat/tray_identical.py`,
`python3 -I tools/uat/stories_row_live.py`,
`python3 -I tools/uat/ui_noswitch.py`, `python3 -I tools/uat/face_cost.py` and
`python3 -I tools/uat/native_tray_geom.py`, from `extension/`, with
`tools/launch-with-extension.py` running. These five are tracked rather than
named `scratch_*`, which `.gitignore` excludes: a repro command that names a
file nobody else has is not a repro.

## Identical, measured

Both trays measured the same way in the same browser minutes apart —
`getComputedStyle` and `getBoundingClientRect` for the geometry, a screenshot
for the ring. The native numbers come from
`tools/uat/native_tray_geom.py` on `/`; ours from the injected row on
`/?variant=following`.

| | Instagram's tray | the injected row |
|---|---|---|
| container | 630x124, block, padding 0, margin 0, no background, overflow-x visible | **470**x124, block, padding 0, margin 0, no background, overflow-x visible |
| item | 90x102, flex column, align-items center, margin 0, padding 0 | same |
| avatar | `<img>` 74x74, object-fit cover, border-radius 0; parent 50% + overflow hidden | same |
| ring | 89x89, concentric, stroke r=40 to r=42.5 | same |
| name | 66x16, 12px/16px, weight 400, rgb(12,16,20), ellipsis, nowrap, margin-top 0, `-apple-system` stack | same |
| label | `Story by <user>, not seen` / `, seen` | same wording, on the item's own link |
| items rendered | 12, plus one arrow button | 20, in a horizontal scroller |

Two differences, both knowing. The container is the width of the **post column
it sits in** — 470 px on the Following feed, where Instagram's own 630 is the
column width on `/`; measured at a 400 px viewport and a 1,900 px one, the row is
exactly the post's width at both (`widthMinusPost` 0), overflows the viewport at
neither, and clips nothing vertically. And Instagram pages its tray with an
arrow button where this scrolls: `scrollWidth` 1,800 against a 400-470 px box, so
all 20 accounts are reachable, with no paging state to get wrong.

**The ring is a linear gradient, not a conic one.** Sampled at 24 angles on the
stroke's own radius, the native colour is symmetric about the 45°–225° axis — 0°
and 90° agree to 1/255, 135° and 315° to 1/255, 180° and 270° to 2/255 — and no
conic gradient is symmetric about an axis. Modelled as conic from the same
samples it would have been wrong everywhere but the two axis points. The row's
gradient carries those 24 samples as stops, each placed where that point of the
ring projects onto the axis.

Measured against the native ring, both read off a screenshot, 24 angles:
**worst channel difference 9/255, at 240°**; 0-5/255 at 18 of the 24 angles;
0/255 at 30°, 60°, 120° and 270°.

Two measurement defects found and fixed in the comparison itself, both of which
had produced a confident wrong answer:

- **A fixed sampling radius reads the sampler, not the ring.** Both strokes are
  ~2.5 px of antialiased colour and a screenshot's pixel grid is aligned to the
  page; a clip origin rounded by half a pixel put the sample on the white behind
  the ring. First run: 157/255 at 135° and 4/255 at 330°, which is noise.
  Walking r across the stroke and taking the pixel furthest from white fixed it.
- **The gradient's axis is the box's diagonal, not its side.** For a 45° CSS
  gradient on an 89 px square the axis is 89·√2 = 125.9 px, so the ring's own
  extremes fall at 17.23% and 82.77% of it, not 0% and 100%. With the √2 left
  out every stop was pushed towards the middle and the row measured 50/255 short
  of the native yellow at 225°, visible as an orange ring. `test/stories.test.html`
  asserts the two percentages, not just the colours, because the colours are all
  still present when the projection is dropped.

## On by default, and the one switch

Requests counted over CDP `Network.requestWillBeSent`: a request made from the
extension's isolated world never appears in the page's own
`performance.getEntriesByType('resource')`, so counting there reads zero
whatever happens.

| state | tray requests | rows drawn |
|---|---|---|
| **defaults**, `/?variant=following` | **1 per page load** | 1 |
| defaults, scrolled to 6,000 and 9,000 px | 0 more | 1 |
| defaults, in-app nav away and back | 0 more | 1 |
| defaults, pushState appending `&igsh=…` | 0 more | 1 |
| defaults, `/` (the feed with Instagram's own tray) | 0 | 0 |
| **`hide_stories_tray` on**, `/?variant=following` | **0** | 0 |
| `hide_stories_tray` on, `/` | 0 | 0, and the native tray is `display: none` |

The last two rows are the point of the change: with the tray hidden the request
is **skipped rather than made and discarded**, because the engine drops a
suppressed control before the behaviour layer reads it. The stamp on the page is
absent rather than `no-row`, which is how a skipped control reads.

**The faces cost image requests, and the rebuilds do not multiply them.** The
behaviour layer is torn down and rebuilt on each navigation settle — three times
on a real load — and each rebuild builds new `<img>` elements, so the row could
have cost three loads of every face. Counted off the protocol
(`tools/uat/face_cost.py`): a feed load with the tray hidden made **86** requests
to `cdninstagram.com`, all of them the page's own pictures; the same load with
the row drew 20 faces and made **109**, which is 23 more. Repeats inside one
load are served from the renderer's memory cache and never reach
`requestWillBeSent` at all. The two loads are different page renders, so 23 is
not an exact per-face figure; what it rules out is the 60 that a rebuild going
to the network each time would have cost.

Defaults drew 20 items from a tray of 22, with 2 muted (`sunnystride`,
`81stavenuey`); nothing muted was in the row, no unmuted entry was missing from
it, and nothing in the row was absent from the payload. 20 of 20 faces loaded,
from `scontent-lga3-1`, `-2` and `-3.cdninstagram.com` and no other host; 0
initials drawn, 3 rings unseen. A trusted click at the first item's own centre
moved the url to `/stories/studionikitabrooks/` and landed on the viewer (345
nodes), with `elementFromPoint` returning our own link at that point.

Both UIs, read in the extension's own pages: the row is listed with **no
checkbox** (0 of them), marked `on`, and its note names its off switch —
"Always on. Turn it off with "Hide the Stories tray"." — while
`hide_stories_tray` keeps its own tickable checkbox. Measured in
`options.html` and `popup.html` separately, because each holds its own copy of
the control list.

**Tier: `hide_stories_tray` stays strict-only.** A tier decides what a preset
switches on, not what a reader can reach, and this control is listed with its own
checkbox at every tier; putting it in Standard would have the Standard preset
quietly cancel a default the reader had just asked for. Recorded against that
choice: strict also ships `land_on_dms`, which rewrites `^/$` and takes the
reader off both feeds before either tray renders, so the membership is nearly
inert in the one tier that holds it. It still answers a strict reader who types
the feed's url.

## What this round did not establish

- **That a face failing on the wire falls back on the live site.** Every one of
  the 20 loaded. The fallback is measured in `test/stories.test.html` three
  ways — an avatar on a host outside the CDN, an entry carrying no url, and an
  `error` on an image already inserted — and each was shown to fail with its own
  line reverted, but no live avatar was observed to 404.
- **That Instagram's own render drops a muted account.** Unchanged from round 2:
  the muted accounts sit past `ranked_position` 12 and the native tray never
  renders more than 12 items, so there is no render diff to point at. The row's
  filter is measured against the payload instead.
- **A second signed-in account.** Every number here is one account's.

Suite at the end of this round, all green: 1,927 scope assertions, 17 predicate
cases, 221 wiring, 17 service worker, 1,043 engine, 188 DOM, 114 content-script
behaviour, 60 stories row, 4 redirect destination, 28 probe verdicts.

---

# Round 4 — the three differences, and five findings

Round 3 shipped a row the suite called identical at 60/60 green while it was
visibly unlike Instagram's tray. Everything the suite asserted was a **size**,
and all three differences were **positions**. This round closes them, answers
five findings from the adversarial pass, and adds the assertions that would have
caught each.

Build proved before every measurement: `tools/uat/r4_build_proof.py <launcher-pid>`
hashes eleven files out of `chrome-extension://<id>/` against the bytes on disk
and refuses any file modified after the launcher started. Two earlier rounds
nearly reported off a stale browser and one did.

## 1. Item spacing: a 90px pitch against Instagram's 104

| | native | ours, before | ours, after |
|---|---|---|---|
| pitch, item left to item left | 104 | 90 | **104** |
| distinct pitches across the tray | 1 over 11 intervals | 1 | 1 over 18 intervals |
| gap between two faces | 14 | 0 | **14** |

`tools/uat/r4_pitch.py`, both trays in one session. Our faces touched where
Instagram has air. The fix is `gap: 14px` on the scroller, derived as
`STORY.pitch - STORY.item` so the two measured numbers are the only ones to keep
true.

## 2. The vertical stack: the ring was drawn over the name

Native gives the item's 12px of slack to the face, not to the middle. Every box
was already the size the spec named; only the edges differed.
`tools/uat/r4_vstack.py`, measured from the item's own top:

| edge | native | ours, before | ours, after |
|---|---|---|---|
| avatar | 4 .. 78 | 6 .. 80 | **4 .. 78** |
| ring box | -3.5 .. 85.5 | -1.5 .. 87.5 | **-3.5 .. 85.5** |
| name box | 86 .. 102 | 80 .. 96 | **86 .. 102** |
| glyph run | 87 .. 101 | 81 .. 95 | **87 .. 101** |
| face to name | 8 | 0 | **8** |
| below the name | 0 | 6 | **0** |
| ring against the name | clears by 0.5 | **overlaps by 7.5** | clears by 0.5 |

The ring is 89px behind a 74px face, so it overhangs by 7.5px: a name starting at
80 had the stroke drawn across it, and a ray straight down at the stroke's radius
read name ink in ours where it reads ring grey in native.

Both numbers sit on the avatar cell's margin (`4px 0 8px`) rather than on the
name. Native carries the air inside an 86-tall avatar wrapper and its name
element has no margin at all; putting the 8px on the name reproduced every edge
but left `name.marginTop` as a standing difference in `r4_compare.py`. Two
margins on the 74px cell hold the same four edges with one node fewer than the
wrapper, and the name's computed style now matches native property for property.

## 3. The seen name colour

`tools/uat/r4_name_colour.py`, per state in both trays:

| state | native | ours, before | ours, after |
|---|---|---|---|
| unseen | rgb(12,16,20) | rgb(12,16,20) | rgb(12,16,20) |
| seen | **rgb(106,113,122)** | rgb(12,16,20) | **rgb(106,113,122)** |

9 of 12 native items were in the seen state, and 15 of 18 of ours on the load
measured here (16 of 19 the round before), so this was the majority of the row. The spec carried one name colour and it was the unseen one,
which is why building to the spec could not catch it. The grey measures
**4.93:1** against white, so it still reads.

`test/stories.test.html` asserted `rgb(12, 16, 20)` unconditionally and so locked
the wrong value in for the seen state. That assertion is now two, one per state,
plus one that every item's ink agrees with its own ring state — extending the
unconditional check would have left the same hole.

## The ring is undisturbed

`tools/uat/r4_side_by_side.py` + `r4_compare.py`, 24 angles off screenshots of
both trays, after all of the above: **worst channel difference 9/255 at 240°**,
exactly equal at 4 of 24 angles, within 5/255 at 20 of 24 — the same numbers as
round 3. Differences remaining in that table, all three deliberate: our item is
an `<a>` where native's is a `div`, our ring is a masked gradient where native's
is a `canvas`, and our name box is a fixed 66px with the text centred where
native's is shrink-to-fit under a 66px cap and left-aligned inside itself.

That last one renders identically, measured rather than argued: for the same
username the glyph run lands on the same hundredth of a pixel in both trays —
`vaneo` 25.95..64.05, `lanalane` 21.11..68.89, `cedar_hollows` 12..94.91 —
because the item centres native's narrower box. `test/stories.test.html` asserts
the run's centre, not the alignment property.

## The five findings

**A. The report called the row off while it was drawing. Fixed.**
`src/shared/probe.js` computed `enabledCount` from the raw stored map, which has
no entry for a control that ships on. Measured on the live extension
(`tools/uat/r4_probe_count.py`): raw map **0**, `E.isOn` **1**, `storiesRows`
running **1**, so the Validate report said "0 control(s) switched on" while the
row was drawn and had made its one cookie-bearing request. `enabledCount` now
goes through the same `live()` the per-row `on` field uses.
`src/options/options.js` held a second copy of the same mistake in the copied
diagnostics — "Instagram: 0 enabled / (nothing enabled)" — and now reads the
control list through `E.isOn`, labelling a default apart from a tick rather than
merging them.

**B. An extension-identifying attribute on a surface that declared itself off.
Removed.** On plain `/` with defaults the row wrote
`data-uta-stories-state={"stories_row_following":{"state":"off-feed",…}}` onto
`<html>` on every load of the algorithmic feed, where the control draws nothing
and asks for nothing. Decision: an off-view control publishes nothing. The stamp
exists to tell an absent row apart from a failed one, and off-view is neither —
it is the engine's answer to `queryMatches`, which `src/shared/probe.js` now asks
for itself (`off this view — needs ?variant=following`) instead of reading it
back off the page. The attribute appears only where the row is asking, ready,
shown or failed.

**C. The README was softer than the code about hosts. The gate narrowed.**
`AVATAR_HOSTS` accepted `.cdninstagram.com` **or** `.fbcdn.net`, a different
registrable domain and Meta's shared CDN, which README.md named nowhere while
claiming "the only hosts reached are instagram.com and its own image CDN".
Measured off the live payload: **21 of 21** avatar urls on
`scontent-*.cdninstagram.com`, and 19 of 19 the round before — the fbcdn arm was
never exercised. It is removed rather than documented: an arm nothing uses is an
arm nobody checks. README.md now names `scontent-*.cdninstagram.com` in that
sentence and points at `AVATAR_HOSTS` with the count behind it. If Instagram ever
moves faces there the row draws initials, which is the fallback this gate already
has — the cost is a photograph, never an account or a row.

**D. A scrollbar could not eat the name, but it could cost the band. Fixed.**
The finding's mechanism is real — no `scrollbar-width`, no `scrollbar-gutter` and
no `::-webkit-scrollbar` anywhere in `src/`, items `flex:0 0 90px` that never
shrink, and 19 accounts overflowing a 470px column — but its stated consequence
is not. Measured on the live row with a space-consuming scrollbar forced on by a
`::-webkit-scrollbar` rule: the name stayed at 107px from the row's top and the
band grew from **124 to 139**, because the scroller has no height of its own and
the scrollbar is added to the box rather than taken out of it. So the cost is the
one number this row exists to match, not the username. `scrollbar-width: none`
holds the band at 124 with that scrollbar still forced on, and leaves the list
scrollable (`scrollLeft` moved to 200) — which is also what Instagram's own tray
does, drawing no scrollbar either.

**E. The broken CDP recorder. Already gone, and now said so.**
`tools/uat/scratch_tray_net.py` is not in the tree and is in no git revision — it
was deleted in round 3, and `tools/uat/r4_net.py`, the recorder that works,
carried the reason in a docstring pointing at the dead path. That docstring now
states the fact without the dangling filename. The rest of the directory was
audited for the same defect: every other `Network.enable` (`uta.py`,
`stories_row_live.py`, `face_cost.py`, `r4_net.py`) is sent on a page target or
with a session id, so no recorder here can raise "Network.enable was not found".

## The two smaller things

**Our item is an `<a>` where native's is a `div`. Kept, and recorded where it is
built.** Instagram's item is a button into a modal this extension does not have;
a story is reachable here only by url, and the link brings keyboard focus,
middle-click and copy-link with no script. Geometry and `aria-label` are the
native item's either way.

**`title="WWAKE"`. Removed.** The native tray has no hover surface, and a tooltip
is a visible difference a reader meets by accident. `full_name` went with it: the
title was the only thing that read it, so `storiesFromTray` no longer carries the
field — a field nothing renders is a field that drifts.

## The checks that would have caught all three

`test/stories.test.html`, each shown to fail by reverting exactly one line of
`src/content/apply.js` (`tools/negative-controls.py`, which now also drives
`test/probe.test.html`):

| check | reverted | red |
|---|---|---|
| pitch 104, one value for every interval; 14px gap | `gap: 14px` → `gap: 0` | 2 |
| avatar 4..78, name 86..102, no dead space | the cell's 4px top margin | 4 |
| face-to-name 8px, ring clears the name by 0.5px | the cell's 8px bottom margin | 7 |
| the name carries no margin of its own | the 8px moved onto the name | 5 |
| a short name's glyph run is centred on the item | `text-align: center` → `start` | 1 |
| a seen name is grey, and every ink matches its ring | the per-state colour | 3 |
| the band stays 124 under a forced classic scrollbar | `scrollbar-width: none` | 2 |
| no `title` tooltip | the title restored | 1 |
| an fbcdn url is never requested | `.fbcdn.net` put back | 2 engine, 1 stories |
| the report counts a control that ships on | `E.isOn` → the raw map | 2 probe |
| an off-view control stamps nothing | the off-feed stamp restored | 1 apply |

Two harness defects found while proving those, each of which had already produced
a false reading:

- **`Range.selectNodeContents(null)` throws**, so the glyph-run check killed
  `test/stories.test.html` outright under the mutation that removes the always-on
  read. The page reported nothing, no `RESULT` line was parsed, and the
  pre-existing `always-on-not-read` control read as MISSED — a check that did not
  notice. Guarded, and `box(null)` now carries all four edges so a bottom-edge
  check fails by name instead of comparing NaN.
- **`test/probe.test.html` printed its failures unmarked**, so
  `negative-controls.py` could not see them and any case naming a check on that
  page would have read as MISSED however red the page went. It prints `FAILURE`
  now, as the other three pages do.

## Two findings answered rather than fixed

**The empty stylesheet identifies the extension on every page, which is broader
than the attribute that was removed.** `src/content/apply.js:155-158` appends
`<style id="uta-style">` to the page's own head at `document_start` on every load
of all four hosts, before any setting has been read and whether or not a single
control is enabled. Any page script can find it with
`document.getElementById("uta-style")`. That is a strictly wider version of the
`data-uta-stories-state` write that finding B removed from the algorithmic feed,
and removing it is not free: the element is synchronous by design, so nothing can
be painted above it later, and `tools/uat/runner.py:335,366`,
`tools/uat/diag.py:162-164` and `tools/uat/measure.js:56-57` all read it to tell
whether the extension is live at all.

Kept, deliberately, and the reason is the shape of the alternative. An
anonymous stylesheet still announces itself by its rules the moment a control is
on, so hiding the id buys nothing once the extension is doing anything; and a
harness that cannot tell whether the extension is installed is the condition
under which this suite reported clean against a browser that had never loaded
the build, twice. The cost is paid on the pages where the extension does
nothing, and it is one empty element with a stable name, not a value derived
from anything about the reader.

**One check in the scroller block cannot be made to fail.**
`test/stories.test.html` asserts that the name is still inside the row with a
space-consuming scrollbar forced on. It is structurally unreachable rather than
merely hard to break: the list has no height of its own, so a scrollbar is added
to the box rather than taken out of it, which makes `name.bottom <= row.bottom`
true however the scroller is styled. It is left in place because the invariant
is the one the reader cares about and the two checks beside it do go red when
`scrollbar-width:none` is removed, so the block is not inert — but it is not
evidence on its own, and a later change to the list's height would make it
meaningful again rather than newly broken.

A second check in that block was weaker than its name and has been fixed rather
than answered: "every account is still reachable by scrolling" stayed green with
`overflow-x:hidden`, because an `overflow:hidden` box is still a scroll
container and the `scrollLeft` assignment sticks. It now also asserts the
computed `overflow-x`, which is the part a wheel, a trackpad and a drag depend
on.

## What this round did not establish

- **The classic-scrollbar case on a classic-scrollbar platform.** macOS draws
  overlay scrollbars. Both the live measurement and the suite's check force a
  space-consuming scrollbar with a `::-webkit-scrollbar` rule, which Chrome
  honours on any platform; no Windows or Linux browser was used.
- **That Instagram's seen grey is the same in dark mode.** Every colour here was
  read on the light feed.
- **A second signed-in account**, and **a live avatar 404**. Unchanged from
  round 3.

Suite at the end of this round, all green: 1,928 scope assertions, 17 predicate
cases, 224 wiring, 17 service worker, 1,055 engine, 188 DOM, 115 content-script
behaviour, 83 stories row, 4 redirect destination, 34 probe verdicts. Every floor
in `test/run.sh` raised to those counts, and 52 of 52 negative controls caught.
