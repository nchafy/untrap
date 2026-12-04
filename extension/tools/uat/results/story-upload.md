# Posting a story from the web

Asked 2026-12-04: post stories from the web view, as a tile in the stories row
on Home and Following, following Instagram's own design. Measured before
anything was built.

## The composer exists only under a mobile User-Agent

`python3 -I tools/uat/story_upload_probe.py all`, signed in:

| state | media file inputs | a "Your story" tile |
| --- | --- | --- |
| desktop, 1512x900 | 0 | no |
| phone viewport (390x844), desktop UA | 0 | no |
| phone viewport **and** iOS Safari UA | **3** | **yes** |

So the viewport is not what unlocks it — the User-Agent is. The inputs accept
`image/avif,image/jpeg,image/png` and `image/jpeg`. **No `video/*` on any of
them**: story upload from mobile web is photo-only.

The mobile "your story" tile carries `href=None`. It is a button, not a link, so
there is nothing to navigate to even on the mobile site.

## There is NO desktop composer route — a retraction

`tools/uat/story_route_probe.py` first reported two finds, and both were wrong:

- `/create/select/` — stayed, 1 file input accepting `image/jpeg`
- `/stories/create/` — bounced to `/create/`, 1 file input accepting `image/jpeg`

`/create/` is not a composer. It is the **profile page of the account whose
username is `create`** — "Chris Shelley, 169 posts, 74.7K followers" — because
Instagram resolves an unknown first path segment as a username. The file input
is profile furniture: measured on `https://www.instagram.com/instagram/`, an
unrelated profile, the same single `image/jpeg` input is present, and on the
home feed there are none at all.

| url | resolved as | file inputs |
| --- | --- | --- |
| `/instagram/` | a profile | `['image/jpeg']` |
| `/create/` | a profile | `['image/jpeg']` |
| `/` | the feed | `[]` |

So counting a media file input is not a test for a composer, and every positive
the route probe reported has been withdrawn. Its own control route said so at
the time — `/direct/new/` rendered with **0** file inputs, which should have
been read as "this signal does not identify a composer" rather than as a
negative about that route.

## What that leaves

A tile in the stories row has nothing to open. Pointing it at `/create/story/`
bounces to the home feed, and `/stories/create/` lands on a stranger's profile —
either would be a defect, so no tile was added.

Two routes remain, and both are the reader's call:

1. **A User-Agent override scoped to one tab.** A session
   `declarativeNetRequest` rule keyed on `tabId`, plus a `world: "MAIN"` patch of
   `navigator.userAgent`, because the app branches on the property and not only
   on the header. Needs the `declarativeNetRequest` permission, which the
   extension does not currently hold and which lets it rewrite request headers
   for instagram.com.
2. **No code.** Chrome's device toolbar does it today: Cmd+Shift+M, pick a
   phone, reload `instagram.com`. That is the exact state measured in row three
   of the first table, and the "Your story" tile appears.

A site-wide mobile UA is ruled out on evidence: it would serve mobile Instagram
everywhere and break every selector in `rules/instagram.json`, including the
stories row this was meant to live in.

## Design, for whenever it is built

The stories row the extension already builds matches the native tray, and the
native tiles measured 90x102 on desktop and 98x108 under the mobile UA. A
"+ Your story" tile must take its ring, plate and ink from the existing tokens
in `apply.js` rather than introduce new ones, and sit first in the row, which is
where Instagram puts it.
