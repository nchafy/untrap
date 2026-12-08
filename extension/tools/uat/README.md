# Browser UAT

Measures what the **installed extension** does to the live sites, which is the
gap `tools/cdp.py sweep` cannot reach: a sweep answers "does this selector
match the markup", and these answer "did the control change the page".

## Running

```
python3 -I tools/launch-with-extension.py     # leave this running
python3 -I tools/uat/runner.py --app youtube --reps 5 --out results.jsonl
python3 -I tools/uat/aggregate.py results.jsonl
```

`tools/launch-profile.sh` will not do: Google Chrome refuses
`--load-extension`, so a run against that browser measures a browser with no
extension in it and every control reads as broken.

## What counts as a pass

A control is validated only when **all five reps passed and all five ran on
different pages**. `aggregate.py` enforces the second half — five reps against
one url is one measurement repeated, and a cached response makes it worse — so
"5/5 on fewer than 5 pages" is reported as inconsistent rather than as a pass.
Each tab also has its HTTP cache disabled.

Reverting is part of it: every rep turns the control on, measures, turns it off,
and measures again. That is how the `removeCSS` origin mismatch was found.

## The suites

| script | what it covers |
|---|---|
| `runner.py` | every control that has selectors or a behaviour rule, per screen |
| `statetests.py` | surfaces that only exist in a state: a typed search box, a video near its end, a subreddit with galleries, old Reddit |
| `behaviours.py` | defaults, presets, the four redirects, the gate |
| `gatephrase.py` | the gate's own-sentence mode |
| `autoplay3.py` | the media DISABLE controls, on media the test injects |
| `alarmrate.py` | the heartbeat period the time log depends on |
| `followup.py`, `final2.py` | controls that passed on some pages and not others |
| `jump.py` | unexplained navigation and scroll movement, with the extension off as the control |
| `diag.py` | why a control had nothing to act on |

## Things that produced false results here

Each of these made a working control look broken, or a broken one look fine.
They are worth knowing before adding a case.

- **A fixed sleep after a toggle.** The stylesheet lands at once; the behaviour
  layer waits for a navigation settle and a MutationObserver debounce. Poll for
  the artifact the control produces (`[data-uta-pager]`, `[data-uta-text-hidden]`,
  `[data-uta-region-hidden]`), do not guess a duration.
- **A relative page-blank guard.** `collapse_comments` removes 94% of a comments
  page's text on purpose. Use an absolute floor.
- **`Runtime.evaluate`'s `userGesture`.** It grants activation but dispatches no
  DOM event, and `stopAutoplay` marks a gesture from `pointerdown`/`keydown`/
  `touchstart`. Use `Input.dispatchMouseEvent`, as `uta.Tab.click_at` does.
- **Chrome's own autoplay policy.** A play that no gesture ever preceded is
  blocked by the browser, so both arms read "paused" and the test proves
  nothing. Click once to earn media engagement, let the 500 ms gesture window
  lapse, then play.
- **Reading an extension page before its async boot.** The gate shows its markup
  default until storage is read.
- **Counting containers instead of targets.** YouTube's guide renders a varying
  number of sections and only one is headed "Explore"; a load with no Explore
  section is an absent surface, not a failed control.
- **One url per screen.** It hid `hide_playables` entirely, and a url that
  looked like a Short (`shorts/tPEE9ZwTmy0`) is one YouTube itself redirects to
  `/watch`, which broke two unrelated cases.
- **A dropped service-worker session.** An MV3 worker is torn down and
  restarted; `uta.SW` reconnects once rather than failing the suite.
- **An unfocused page renders short.** A page the renderer thinks is hidden
  builds far less of itself — YouTube home settles around 5,500 nodes focused
  against 2,700 unfocused — and the short render reports working controls as
  broken. Tabs are created in the background now and focus is *emulated*
  (`cdp.emulate_focus`, applied by `Tab.activate()`), so no window is raised.
  Never send a bare `t.t.call("Page.navigate", ...)`: use `t.goto` / `t.navigate`,
  which re-assert the emulation and read it back off the page. If a watch page
  measures under ~3,000 nodes, suspect the harness before the extension.
- **OS focus cannot be taken from automation.** `activate(os_focus=True)` makes
  a tab active within its window; it does not give the window OS focus.
  `chrome.windows.getLastFocused().focused` stays false, so anything gated on it
  — the time log, `sw.js` — reads zero no matter how long you wait. Measure the
  heartbeat's cadence instead (`alarmrate.py`) and say plainly that the
  end-to-end accrual needs a human at the keyboard.
- **A click at a button's measured centre misses it.** The feed injects posts
  above the Load more button, so it moves between the `getBoundingClientRect`
  that aims the click and the click itself: measured at 2,756px in under a
  second with `scrollY` unchanged (`press_probe.py`). Hit-test the point with
  `elementFromPoint` and click with no sleep after the aim, then assert the
  press took — `pages.set` is the first statement in the handler, so a click
  that lands always raises `pages`. Four presses missing in a row read as a
  broken Load more button for a while, which it is not.
- **A missed press and a working fix leave the same number behind.** The test
  for per-view pagination stands on `pages` being 1 on the second feed; a press
  that silently missed on the first feed also leaves 1 there. Any arm that
  cannot raise `pages` on the first feed must refuse to report rather than
  pass. Do not stand on `ranked` instead: the two home feeds share most
  permalinks, so a shared rank table and a fresh one both drift upward.
- **A logged-out profile reads as a clean run.** Instagram's login page is 524
  nodes with zero articles, and a scroll or cap measurement taken against it
  reports no jank, no growth and no violations — all true of a page with no
  feed. Every script that measures the feed MUST assert it rendered (articles
  above zero, and no "log in" text in the first 400 characters of body text) and
  exit non-zero otherwise. `scroll_jank.py` reported "0 jank events" against
  that page before it did.
- **A probe pointed at a selector the product does not use measures nothing,
  and says so as "nothing rendered."** `pager_offset_live.py` reported `no
  ytd-compact-video-renderer ever rendered` for the related rail, which reads
  as an empty surface and was actually a stale selector: the shipped rule names
  four, including `yt-lockup-view-model`. A script MUST read the item selector
  out of `rules/<app>.json` rather than carry its own copy. The same trap in
  the other direction: `no_infinite_search` and `no_infinite_subscriptions` do
  not exist — search and subscriptions are `no_infinite_home` on another path.
- **`window.scrollY` says "held" when the reader's view has moved.** Hiding a
  page shortens the document, so an offset past the new maximum is clamped and
  no restore can reach it. Measured on YouTube search at 0.26.0: a press at
  y=6023 landed at 4845 with the row at the identical place on screen, and on
  the comments with the hold disabled, `scrollY` drifted +0px while the row
  moved -166px. A position check MUST read the viewport position of the element
  the reader was looking at, not the scroll number.
- **Restarting the launcher in the same second as an edit defeats the build
  proof.** The mtime comparison is whole seconds, so an edit and a restart
  inside one second cannot be ordered. `pager_offset_live.py` refuses rather
  than guesses; sleep at least 2s between the edit and the restart.
- **A guard that gates on page text can skip a surface that rendered fine, and
  the verdict then claims coverage it never had.** `scroller_live.py` gated on
  "sign in | log in" appearing in the first 400 characters of body text. That
  phrase is in the chrome of a *signed-in* YouTube and Reddit, so both were
  skipped while each had rendered its items AND drawn a pager row, and the run
  printed "everywhere measured" having measured nothing. A guard MUST read what
  rendered — item count, and the control's own element — and every skipped
  surface MUST be named in the verdict, with a run that measured nothing
  reported as not clean.
- **The service worker can run a stale script while the manifest reads new.**
  Measured 2026-12-01: the loaded extension reported version 0.27.0 and
  `UTAEngine.CAP_STEADY_DEFAULT` `undefined`, while that same extension's own
  `fetch(chrome.runtime.getURL("src/shared/engine.js"))` returned a body
  containing the symbol. The worker's `importScripts` snapshot is pinned in the
  persistent profile: `pkill` plus relaunch did not refresh it, and neither did
  `self.registration.update()`. Content scripts ARE read fresh per injection,
  so the version string identifies them; it does not identify the worker.
  Anything read out of the worker — including the settings defaults it fills in
  before handing them to a content script — may be from an older build. A
  reading about worker-side code MUST be taken from a context that loads the
  files fresh (the options page) or against a fresh profile.
- **Counting a process by substring counts the shell that kills it.** `ps`
  output for a shell running `pkill -f launch-with-extension` contains the
  string, so `prove_build` reported two launchers while one was running and
  refused to measure. Match the process — a python running the script — not the
  name anywhere on a command line.
- **A spacer that exists and holds nothing passes a check that counts it.** The
  `capSteady: reserve` checks asserted `[data-uta-reserve]` was present and
  counted one; a spacer of height 0 satisfies both, and that is what shipped for
  the whole life of the mode. A check on an element that exists to have a size
  MUST assert the size.
- **Dispatching a click on a real anchor navigates the harness page away, and
  that reads as a hang.** An arm checking that a guard ALLOWS a click let the
  click through to `<a href="/explore/">`, the page left, and the suite reported
  "never reported a result within 90s" — three times — rather than failing. A
  check about whether an event was cancelled MUST observe from a listener
  downstream of the guard (the guard is on `window` capture, so `document`
  capture runs only when it did not swallow the event) and MUST cancel the event
  there so nothing can navigate.
- **A control scoped to a path the harness is not on wires nothing at all.**
  `activeControls` drops it before `behavioursFor` sees it, so an arm that
  enables it to prove a guard ignores foreign screens proves nothing: the check
  stayed green with the screen re-check deleted from the product. Exercising an
  event-time path check needs the path to move under an already-installed
  listener, which hangs this harness — so that behaviour is verified live only.
- **A media file input is not a composer.** `story_route_probe.py` reported
  `/create/select/` and `/stories/create/` as story composers because each
  rendered an `input[type=file][accept="image/jpeg"]`. That input is on every
  profile page — measured identically on `/instagram/` — and `/create/` is
  simply the profile of the account named `create`, since Instagram resolves an
  unknown first path segment as a username. A probe for a composer MUST assert
  something only a composer has, and MUST check its own control first: this one
  reported 0 file inputs for `/direct/new/`, which already proved the signal did
  not identify a composer.
- **An unknown Instagram path is a username, not a 404.** `/create/story/`
  bounced to `/`, and `/stories/create/` landed on a profile. A route probe MUST
  report where it ENDED UP, not whether the request succeeded, or a stranger's
  profile reads as a working feature.
- **A stale service worker can be worked around by loading a COPY from another
  path.** The worker's `importScripts` snapshot is pinned in the profile, so an
  edit to `src/background/sw.js` is not what runs — measured: the loaded
  extension reported 0.29.0 while `typeof openStoryComposer` was `undefined`.
  A copy under a different directory gets a different extension id and therefore
  a fresh registration, and `UTA_EXT=<copy> python3 -I
  tools/launch-with-extension.py` loads it. Instagram stays signed in because
  the cookies are the profile's, not the extension's. Anything measured about
  worker-side code MUST either refuse unless the symbol it needs is present
  (`story_composer_live.py` does) or be taken from a copy loaded this way.
- **`uta.Tab(url)` CREATES a tab and gives it a viewport — it does not attach to
  an existing one.** `story_composer_live.py` used it to read a popup the
  extension had opened, and instead opened its own 1600-wide Instagram tab,
  measured no story composer in it, and reported the feature broken while the
  popup sat untouched. To read a window the extension opened, go through
  `chrome.scripting.executeScript` with its Chrome tab id, which cannot land on
  the wrong tab and brings no viewport of its own.
- **A service worker cannot `sendMessage` to its own listener.** The attempt
  answered "Could not establish connection. Receiving end does not exist", which
  read as the feature failing. Call the handler directly in the worker and cover
  the listener's wiring in `test/sw.test.js`.
- **A geometry check that reads a missing element throws, and a thrown arm
  reports NOTHING.** With the compose tile removed from the product, an arm that
  called `tile().getBoundingClientRect()` killed the suite — "never reported a
  result" — instead of failing. Any arm measuring an element the product may not
  have built MUST check for it and fail each dependent check by name.
- **`executeScript` without `world: "MAIN"` cannot see what the page believes.**
  The isolated world shares the DOM but not the JavaScript, so a property
  redefined on `screen`, `navigator` or any page object in the main world reads
  as unpatched from a probe injected the default way. Measured: a probe reported
  `screen.orientation` as `landscape-primary` while the page saw
  `portrait-primary`, and the product's orientation patch was DELETED on that
  reading — after which the editor stopped drawing. A probe about a page-world
  patch MUST be injected with `world: "MAIN"`.
- **`about:blank` fires `onUpdated` with `status: "complete"`.** A window created
  blank so a header rule can land first completes that blank load, and a
  one-shot "wait until ready" listener spends itself on it. Live, the window
  then sat on the feed with nothing injected. A readiness listener MUST check
  the url it was waiting for, and a test for one MUST fire the blank completion
  first, the way the browser does.
- **Replacing an API with a recorder measures the ASK, not the outcome.**
  `HTMLInputElement.prototype.click` was replaced to record file-picker requests
  without opening a native dialog — necessary, since a real dialog hangs the
  browser — but the result was read as "the picker opens". Chrome refuses a
  picker to a script (`showPicker()` raises NotAllowedError with
  `navigator.userActivation.isActive === false`), so an auto-press was built on
  a measurement that never tested it. When an API is stubbed to keep a harness
  alive, what it returns is the call, and the outcome still needs its own
  measurement.
- **A capture carries other people's API keys, and GitHub will say so.** Seven
  secret-scanning alerts were raised against `test/captures`: Google's own
  public YouTube web-client keys, named in the page source by
  `INNERTUBE_API_KEY`, `VOZ_API_KEY`, `LINK_API_KEY`, `LINK_API_KEY_REDIRECT`
  and `apiKey`. They are served to every visitor, so nothing was exposed and
  there was nothing to rotate — but a capture exists to match selectors against
  and nothing reads those strings, so they are scrubbed on save
  (`tools/validate-offline.py`) and a check in `test/wiring.test.js` fails if
  one reappears. A redaction stand-in MUST NOT itself match
  `AIza[0-9A-Za-z_-]{35}`: the first one used dashes and digits, both in that
  class, and would have re-raised every alert it was meant to silence.
- **Field names in a capture are not credentials, and the difference matters.**
  The same captures contain `csrftoken` and `ds_user_id` nine times each, which
  reads alarming on a signed-in page. Both are entries in Instagram's cookie
  POLICY map — `"ds_user_id":{"t":7776000,"s":"None"}`, a name against a max-age
  and a samesite — not values. `sessionid`, which is the actual auth cookie,
  appears zero times. Read the context before reporting an exposure, and before
  reporting its absence.
- **Two placements sharing one mark freeze the page, and a frozen page reports
  nothing.** The compose tile is placed before each element its rule names. With
  one mark per rule rather than per place, the second placement finds the
  first's mark, removes it, inserts its own, the MutationObserver fires on that,
  and the two alternate for ever: the content-script suite stopped answering and
  the CDP socket timed out, which reads as a harness fault rather than a product
  defect. A placement keyed on anything coarser than the thing being placed MUST
  be checked with more than one of them present.
- **A site's outbound link shim is a page the extension must not touch.** An
  Instagram bio link is `https://l.instagram.com/?u=<destination>`, whose
  PATHNAME is `/` — so a redirect declaring `from: "^/$"` matched it, and
  `appForHost` accepted the host because it took any subdomain. The destination
  was replaced by the Following feed. Nothing in the suite could see it: every
  redirect check asked about a path, on a host nobody had thought to vary. A
  check about a path-matching rule MUST also vary the HOST, and a redirect MUST
  be restricted to hosts its pack names rather than to any subdomain of them.
- **An observer that sweeps the document on every mutation batch is jank the
  extension causes.** The compose tile's ran four `document.querySelector`
  passes per batch, and a scrolling feed produces batches without pause. Every
  other observer in `apply.js` already waited on a trailing timer; nothing made
  it a requirement, so `test/wiring.test.js` now does. The rule is NOT "always
  coalesce": the autoplay stripper acts at once and must, because it walks the
  records' own added nodes and has to strip the attribute before playback
  starts. What may not happen per batch is a document-wide query.
- **A unit check that always supplies the optional argument never tests the
  default.** `viewKey` takes `viewParams` and falls back to the bare pathname
  without them. Every check passed a list in, so the fallback — where three
  stores collapse onto one key and two searches share a page counter — was
  never exercised, and YouTube shipped for weeks needing a reload to show
  search results. A check on a function with a fallback MUST exercise the
  fallback, and a check on a rule file MUST ask whether the file needed to
  declare the thing at all.
