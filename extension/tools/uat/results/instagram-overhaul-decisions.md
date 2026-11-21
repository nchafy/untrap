# Decisions for the Instagram overhaul

Taken 2026-11-18, by the reader, against measured evidence. These are the
reader's calls, not inferences — do not relitigate them.

## 1. The Following feed, and the stories bar

**Chosen: redirect to the Following feed AND inject a minimal stories row.**

Measured basis:

| url | in-feed suggested posts (after 6 scrolls) | stories tray |
|---|---|---|
| `https://www.instagram.com/?variant=following&hl=en` | **0** | **absent** — the engine's own `regionBefore` definition finds no band above the first post holding 3+ images |
| `https://www.instagram.com/` | 2 → **4** of 11 | present — a DIV with 24 images, 13 buttons |

Stories are reachable by direct url with no tray to click:
`https://www.instagram.com/stories/<username>/` renders the viewer
("nycjewelryweek | 23h | ..."). On both feeds `a[href^='/stories/']` matches 0 —
the native tray's avatars are buttons that open a modal, not anchors.

### The reader's constraints on the injected row

> make sure not hardcoded to my following, but should show whatever user is
> logged in the people that actually have stories and are not muted.

So the row MUST be derived at runtime for whoever is signed in, and MUST respect
muted accounts. A hardcoded list, or a list scraped once, does not satisfy this.

> is it possible to just load the stories row? or is it coupled with the home feed?

**This is an open question that must be answered before implementing.** It is
the crux of the whole item. What has to be established:

- Where the native tray's contents come from on the default feed — Instagram's
  own tray request (historically a `reels_tray` / stories-tray GraphQL or
  `/api/v1/feed/reels_tray/` call), and whether that response carries the
  "muted" flag per user.
- Whether that data is obtainable on the Following page at all, given the tray
  is not rendered there.
- Whether obtaining it requires an outbound request.

### The cost this carries, which must be stated plainly

Two of the product's stated properties are at risk and the implementation must
confront both rather than quietly spend them:

1. **"Friction, never denial" is about removing and delaying, not adding.** An
   injected stories row is *additive UI* — the extension would be putting
   something into Instagram that Instagram did not render. That is outside the
   six operators (HIDE, LIMIT, REDIRECT, DISABLE, DEGRADE, UNCOUNT). It needs
   either a new operator, honestly named, or an explicit documented exception.
2. **"Nothing is sent anywhere. There are no network calls."** — `README.md`.
   Verified true of build 0.12.0: no `fetch`, `XMLHttpRequest`, `sendBeacon` or
   `WebSocket` anywhere in `src/` except `chrome.runtime.getURL`. If the stories
   row needs Instagram's tray endpoint, that claim changes — even though the
   request is same-origin, to Instagram, for data Instagram would have fetched
   anyway. It is not telemetry and nothing leaves for a third party, but the
   README sentence as written would become false and must be rewritten rather
   than left standing.

If the tray data turns out to be unobtainable without a request the reader does
not want, say so and put the fallback back to them — do not silently ship a
hardcoded or stale row.

## 2. Blocking

**Chosen: keep friction-only.** Do not adopt Antigram's hard page blocks.

Match Antigram's *intent* with the six operators: REDIRECT away from
`/reels/` and `/explore/` rather than blocking them, HIDE the nav entry points,
end endless surfaces with a LIMIT. Everything stays reachable by url; nothing
refuses the reader. Antigram's advertised features, for mapping:

1. Block Reels page → REDIRECT off `/reels/`
2. Block Explore page → REDIRECT off `/explore/` + HIDE the nav entry
3. Block Stories section and page → HIDE the tray (already `hide_stories_tray`)
4. Eradicate Posts feed → `hide_feed` / the Following redirect
5. Hide Suggested followers → `remove_suggested_module`
6. Hide Threads links → no current equivalent; needs a measured anchor
7. Redirect to Following feed → the new redirect above

### The off-site nav promos are a real surface, measured by accident

A nav-mapping run clicked an entry in Instagram's own left navigation and landed
on `https://edits.instagram.com/app/effects/?utm_source=ig_web_nav&utm_campaign=afm`.
The `utm_source=ig_web_nav` proves it was reached from the web nav, not typed.

So the left nav carries **off-site Meta app promos** — an "Edits" entry here, and
Antigram separately names "Threads links". These are the same species as the
capture surfaces inside the feed: an entry point that takes the reader out of
the thing they came to do. They belong in the catalogue as a nav `HIDE`, with
the anchor the surface map measures.

**Scope correction, from the reader:** `instagram.com` is the target.
`edits.instagram.com` is NOT a surface to support or overhaul — the control
hides the *link* to it, nothing more. Note that `manifest.json`'s
`*://*.instagram.com/*` would technically match that subdomain, while
`rules/instagram.json`'s `matches` are only `www.instagram.com` and
`instagram.com`, so no rule applies there. Leave it that way.

## 3. Engine work this implies

- `resolveRedirect(redirects, pathname)` in `src/shared/engine.js` matches and
  rewrites **pathname only**, and `applyBehaviours` calls it with
  `location.pathname`. `?variant=following` is a query, so the Following
  redirect cannot be expressed in `rules/instagram.json` as the schema stands.
- Instagram's own navigation drops the parameter: after
  `history.pushState({}, '', '/')` the url is `https://www.instagram.com/`.
  So the redirect must re-fire on SPA navigation. `apply.js` already patches
  `pushState`/`replaceState` and re-runs `applyBehaviours` after a 120ms settle,
  which would re-fire it — but via `location.replace`, i.e. a full reload on
  every in-app return to Home. That is a real cost and a deliberate choice.
