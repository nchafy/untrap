# A redirect that destroyed outbound links

Reported 2026-12-05: following a link in someone's Instagram bio landed on the
Following feed instead of the destination.

## What happened

An Instagram bio link goes through Instagram's own shim:

```
https://l.instagram.com/?u=https%3A%2F%2Flink.dice.fm%2F...&e=...
```

Three facts met:

1. The shim's **pathname is `/`** — the destination is in the query.
2. `land_on_following` declares `from: "^/$"`, which matches that path.
3. `appForHost` accepted the host, because it took any subdomain:
   `hostname.endsWith("." + "instagram.com")`.

So the content script replaced the url with `/?variant=following` and the
destination was gone. That is denial, not friction: the reader was refused
somewhere they had chosen to go, which is the one thing this product's line
forbids.

It was reachable only with "Open Following instead of Home feed" on — which is
the switch the reader had just been told to turn on to get the stories row back.

## The fix

Each pack already names the hosts it governs, precisely:

| pack | hosts |
| --- | --- |
| instagram | `www.instagram.com`, `instagram.com` |
| youtube | `www.youtube.com`, `m.youtube.com`, `youtube.com` |
| reddit | `www.reddit.com`, `old.reddit.com`, `reddit.com`, `sh.reddit.com` |
| linkedin | `www.linkedin.com`, `linkedin.com` |

No pack names a shim. So a **redirect** now fires only on a host its pack names
(`E.hostAllowsRedirect`), and the content script is excluded from the shims
outright in the manifest — `l.instagram.com`, `lm.instagram.com`,
`out.reddit.com`, `l.facebook.com` — so nothing of ours runs on a page whose
only job is to send the reader elsewhere.

**Hiding and limiting stay permissive**, deliberately. The captures carry real
locale sites — `ca.linkedin.com`, `au.linkedin.com`, `br.linkedin.com` and
others — and a reader there should keep every control that only removes
something. The asymmetry is the point: a hide firing in one place too many
removes a sidebar; a redirect firing in one place too many destroys a link.

## Checks

Shown capable of failing. Restoring the subdomain match reddens four:

```
FAIL so the host is what must refuse it — l.instagram.com
FAIL but not for redirecting
FAIL no redirect fires on l.instagram.com
FAIL no redirect fires on lm.instagram.com
```

Removing the manifest exclusion reddens three more, one per shim.

One check exists only to keep the others honest: *"the shim's path is one the
redirect matches"*. The rule is correct about paths and was being asked about
the wrong host — if that stops being true, the host checks would pass for the
wrong reason.

## And a second report, same session

Pressing a video to unpause it still opened Reels. `play_not_reels` was scoped
to `^/$` and `^/explore`, so on a profile grid it never ran. The switch is
called "Disable Reels" and names no page, and the ask was that a control naming
no page applies to all of them — so it now does.

Safe anywhere: the guard swallows a click only on an anchor that both wraps a
video and resolves into `/reels/`, so a page without one is untouched.

That ask was under-applied more widely when the interface was trimmed. Nine
further controls are scoped to one surface under a switch that names none —
LinkedIn's blur, grey, reaction counts, profile views, People you may know and
promoted posts; Instagram's follower counts, sponsored posts and Meta-app
links. Not changed here, because each needs its own judgement about whether its
selectors are safe off the surface they were measured on.
