# Measured: how to fetch the reader's stories tray

Taken 2026-11-22 on the signed-in validation profile. This is the spec for the
stories row the reader asked for on the Following feed, where Instagram sends no
tray data at all. Scripts named below are under `tools/uat/`.

## The request — no rotating id

```js
fetch('/api/v1/feed/reels_tray/', {
  method: 'GET',
  credentials: 'include',
  headers: {
    'x-ig-app-id': '936619743392459',   // static, read off the page as APP_ID
    'x-csrftoken': <csrftoken cookie>,  // document.cookie, not httpOnly
    'x-requested-with': 'XMLHttpRequest',
  },
})
```

HTTP 200, `application/json`, 45,384 bytes, a tray of 20 entries, 319–461 ms
over six consecutive calls from the extension's isolated content-script world.
No 429 and no soft block; the response advertises `refresh_window_ms: 5000`.

**No `doc_id` and no GraphQL.** This was the thing to establish, because a
rotating query id was the whole fragility objection — three earlier attempts to
identify a GraphQL tray query returned the wrong one each time. GraphQL was
never needed and no `doc_id` was guessed.

Header ablation (`scratch_ig_tray_headers.py`): all three headers → 200/20; app
id alone → 200/20; csrf + x-requested-with → 200/20; **no headers at all** →
200/20. Only the session cookie is load-bearing today. Send all three anyway —
they are what Instagram's own web app sends, and the app id is the one most
likely to become mandatory. `sessionid` is httpOnly and is never touched by the
code; auth rides the cookie jar.

Note for anyone tempted to copy the default feed instead: there, the tray
arrives **server-rendered** in an inline `<script>` (36,687 chars containing
`reels_tray`, `__typename "XDTReelDict"`), so there is no client-side tray XHR
on that feed to imitate.

## The fields that matter

Per tray entry, of 36:

| what | where |
|---|---|
| username | `entry.user.username` |
| display name | `entry.user.full_name` |
| avatar | `entry.user.profile_pic_url` — absolute `scontent-*.cdninstagram.com`, non-null 20/20 on all six calls, verified loadable (`naturalWidth` 150×150) |
| **muted** | `entry.muted` (boolean) |
| unseen | `entry.seen < entry.latest_reel_media` |
| order | `entry.ranked_position` 1..20, matching array order |

**Unseen is a comparison, not a flag.** There is no boolean `seen` field: both
`entry.seen` and `entry.latest_reel_media` are unix seconds, and `seen` is 0
when never opened. The rule above reproduced the native `aria-label`s 12/12 on
two independent loads, including the awkward case `nycjewelryweek`
(seen 1795320594 < latest 1795364736 → native label "not seen").

**Do not sort by `ranker_scores.ptap`.** It is present on only 4–5 of 20
entries. An early attempt sorted by it and matched the native order — by
coincidence of a stable sort — then broke on the next call. Use the array order
as given.

The viewer's own story is not in `tray` (no entry whose `user.pk` equals the
`ds_user_id` cookie), so nothing needs filtering out.

## Muted, confirmed three ways

The reader was explicit that muted accounts must not appear, so this was not
taken on one field's name. Exactly 1 of 20 was muted.

1. `entry.muted` is true for `92ndstreety`, false for the rest.
2. The same payload carries an independently named field that agrees:
   `entry.user.friendship_status.is_muting_reel` — true for that account, false
   for `wwake`.
3. A **different endpoint** confirms it off the tray payload entirely:
   `GET /api/v1/friendships/show/209372130/` → `{"is_muting_reel": true,
   "muting": false, "following": true}`, against
   `/api/v1/friendships/show/43243227/` → `is_muting_reel: false`. Note `muting`
   (posts muted) is false in both, so the flag is specific to **stories**, which
   is what the reader means. (`scratch_ig_tray_muted.py`)

Stable across 6 consecutive calls plus 3 earlier one-offs, and the same account
is the only muted one in the default feed's server-rendered payload.

Filter: drop `entry.muted`, and belt-and-braces drop
`entry.user.friendship_status.is_muting_reel`.

**Honest limit:** I could not prove *by render* that Instagram itself drops the
muted account, because it sits at `ranked_position` 20 and the native tray only
ever puts 12 nodes in the DOM.

## It matches Instagram's own tray

`scratch_ig_tray_vs_native.py` reads the rendered tray and fetches the endpoint
in the same page, seconds apart. The native 12 and the API's first 12 non-muted
are the **same set** — "native minus api" is empty, so the API never missed an
account Instagram showed. The native tray stayed at exactly 12 nodes across
three loads, six trusted clicks of its Next arrow, and a 3400×1400 viewport, so
12 is what Instagram renders rather than what fits.

## Still to build

The row itself. `build` and `validate` both died on expired AWS credentials, so
none of it exists yet. Requirements as the reader set them: derived at runtime
for whoever is signed in, muted excluded, off by default, one request per page
load at most, fail open to no row, and `README.md`'s "there are no network
calls" rewritten to the truth rather than deleted.
