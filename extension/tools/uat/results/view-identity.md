# A reload should not be what shows the content

Reported 2026-12-08: on YouTube's search and video pages, content often needed a
reload before it appeared.

## Why

`viewKey(pathname, search, pack.viewParams)` decides what counts as one view,
and three stores hang off that key:

| store | what it holds |
| --- | --- |
| `pagesByPath` | which page the reader is on |
| `countsByPath` | how many items the surface has handed over |
| `capMemoryByPath` | which load each item arrived on |

The key falls back to the bare **pathname** when a pack declares no
`viewParams` — `if (!names.length) return path` — and only `instagram.json`
declared any.

So on YouTube every search shared the key `/results` and every video shared
`/watch`. Search for one thing, page through it, search for another: the pointer
still said page 3 and the cap still remembered the first query's items, so the
new results were not in the page being displayed and were hidden. Same for the
comments and the related column between two videos.

The page pointer lives in a DOM attribute, so a real reload clears it — which is
exactly why reloading worked, and why it looked intermittent rather than broken.

## The fix

| pack | viewParams | why |
| --- | --- | --- |
| youtube | `search_query`, `sp`, `v`, `list` | one pathname per surface; the query is the identity |
| linkedin | `keywords` | `/search/results/all/?keywords=…` is one pathname |
| instagram | `variant` (already) | the two home feeds |
| reddit | none, deliberately | its feeds differ in the pathname — `/r/<sub>/top` |

`sp` is a search filter chip and `list` a playlist: each changes what the
surface holds, so each is a different view. A timestamp or a locale parameter is
not.

## Why nothing caught it

`viewKey` had its own unit checks and every one passed a `viewParams` list in.
The case that bit was a pack that declares **none** — the fallback path — and no
check asked whether a pack that paginates needed one.

The new checks are pairs of real urls: which must be different views, and which
must stay one. Restoring the bug names it precisely:

```
FAIL youtube: /watch?v=AAAAAAAAAAA and /watch?v=BBBBBBBBBBB are different views
     — two videos share one comment counter — both key to /watch
FAIL youtube declares the parameters its views are told apart by
```

And over-splitting fails the other way — adding `t` to the list:

```
FAIL youtube: a timestamp does not make a new view
```

Reddit is the control in that table: it needs none, and a check that ever
demands one of it has started guessing.

## Not confirmed against the live site

The account carries an automated-behaviour warning from this project's own
testing, so nothing here was measured against YouTube signed in. The mechanism
is certain from the code — the fallback, the three stores keyed on it, and the
DOM-attribute pointer that a reload clears, which matches the reported
intermittency exactly.
