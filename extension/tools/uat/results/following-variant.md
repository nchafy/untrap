# Measured: the Following feed variant vs the default feed

Taken 2026-11-18 on the signed-in validation profile, extension controls all
off, so this is Instagram's own behaviour and not the extension's.

Reproduce with `tools/uat/uta.py`: load each url, scroll six screens at 1400px,
and count `main article` elements whose first 300 characters match
/suggested for you|suggested posts/i.

| url | in-feed suggested posts | total posts |
|---|---|---|
| `https://www.instagram.com/?variant=following&hl=en` | **0** (initial and after scrolling) | 3 → 9 |
| `https://www.instagram.com/` | 2 → **4** | 4 → 11 |

The Following variant removes in-feed suggested posts at the source. The default
feed's share of suggested posts *grows* as the reader scrolls. The three
remaining "Suggested for you" headings on the variant belong to the right-hand
sidebar module ("Suggested for you  See all"), not to feed posts — a different
surface, addressed by `remove_suggested_module`.

This matters because the current `remove_suggested_posts` control is a `LIMIT`
implemented as a text-matched hide: it removes suggested posts *after* Instagram
has rendered them, one by one, forever. Landing on the variant stops them being
produced.

## Two things the implementation has to handle

**1. The engine cannot express this redirect yet.**
`resolveRedirect(redirects, pathname)` in `src/shared/engine.js` matches and
rewrites `pathname` only, and `applyBehaviours` in `src/content/apply.js` calls
it with `location.pathname`. `?variant=following` is a query, so a rules-only
change cannot do it. Compare the existing `land_on_dms`
(`{from: "^/$", to: "/direct/inbox/"}`) — path to path.

**2. Instagram's own navigation drops the parameter.**

```
start:                     https://www.instagram.com/?variant=following&hl=en
after history.pushState('/'): https://www.instagram.com/
```

So the reader who lands on the variant and then taps Home is back on "For you"
with suggested posts. The redirect must re-fire on SPA navigation. `apply.js`
already patches `pushState`/`replaceState` and re-runs `applyBehaviours` after a
120ms settle, which calls `resolveRedirect` — so a query-aware redirect would
re-fire there. Note the cost: it re-fires through `location.replace`, which is a
full reload on every in-app return to Home. That is friction, not denial, but it
is a real cost and must be a deliberate choice rather than a surprise.

Also measured: `a[href="/"]` had no visible match on the home page, so the
left-nav Home entry is not a plain `href="/"` anchor. Any rule that wants to
address the nav needs the anchor the surface map reports, not this guess.
