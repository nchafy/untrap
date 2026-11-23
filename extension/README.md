# UnTrap for All

A Manifest V3 extension that puts friction back into YouTube, Reddit, LinkedIn and Instagram on the web.

**The line it holds: friction, never denial.** A control may cost you time, a keystroke or a moment's thought. None of them refuses you entry. There are no blocks, no schedules, no session caps and no cooldowns — [that exclusion is deliberate](../08-implementation-plan.md#6-deliberately-out-of-scope), and it gives up the best-evidenced family in the research to keep the product coherent.

Everything is off until you turn it on. Presets are offered, never pre-applied.

## Install (unpacked, for development)

1. Open `chrome://extensions` in Chrome or Edge.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose this `extension/` folder.
4. The options page opens on install. Nothing is active until you tick something.

Firefox needs `about:debugging` → **This Firefox** → **Load Temporary Add-on**, and `browser_specific_settings` adding to the manifest first.

## What it does

Six operators, from [05-transferable-patterns.md](../05-transferable-patterns.md):

| Operator | Effect | How |
|---|---|---|
| `HIDE` | removes a shortcut; the content stays reachable | CSS |
| `LIMIT` | reimposes a unit — a hard end instead of an endless one | CSS on the continuation sentinel, or `:nth-child` |
| `REDIRECT` | closes a capture format while keeping the content | URL rewrite |
| `DISABLE` | kills a zero-action continuation | JS event and media handling |
| `DEGRADE` | dulls the cue without removing the element | CSS filter |
| `UNCOUNT` | removes the reinforcer, not the thing it sits on | CSS |

Two controls are outside the six and are marked `ADD` rather than dressed as one of them. Instagram's stories row **adds** something the site did not send — a row of the accounts with a story, and a viewer that plays them in place — where every operator above removes or delays something it did. Its companion marks a story seen, which is the only thing this extension writes anywhere. Both are off by default, in no preset, and both are [the network surface](#what-it-asks-the-network-for-and-the-one-thing-it-writes).

Highlights per app:

- **YouTube** — hide all Shorts across eight surfaces, and rewrite `/shorts/<id>` to `/watch?v=<id>` so the swipe format is unreachable while every video stays one click away. Autoplay off. Related rail, end screens and comments optional.
- **Reddit** — `old.reddit.com` as a host redirect, which is natively paginated and takes the carousel, games drawer, recent rail and modern sidebar with it. One control doing five controls' work.
- **LinkedIn** — hide the whole feed; messaging, jobs, search and post permalinks keep working, because LinkedIn's utility is on different routes from its capture surface.
- **Instagram** — remove "Suggested for you". That is a `LIMIT`, not a `HIDE`: the followed feed already ends, and the suggested block is what makes it endless.

## Opening an app

An optional pass-through gate: a countdown, or a typed confirmation using your own sentence. Both **off by default** and in no preset. It always lets you through.

## Time

Local, per-app, per-day active seconds, shown for all four together. This is the thing no tool surveyed does, and without a total you cannot see use moving from one app to another — the clearest null result in the research is a single-app limit whose only measurable effect was pushing use elsewhere.

The time log is local. It is never sent anywhere, and the options page clears it.

## What it asks the network for, and the one thing it writes

Every control but two works by removing or delaying something the site already sent, so it needs no network at all. The two exceptions are both Instagram's, both **off by default** and in no preset: **Show a stories row on the Following feed**, and **Mark a story seen when you watch it in the row**. Instagram's Following feed is never sent the stories tray that its other feed gets, so there is nothing local for a row to be drawn from, and no story to be played from either.

With the row on, and only while you are looking at `/?variant=following`:

| what | where | when |
|---|---|---|
| `GET /api/v1/feed/reels_tray/` — who has a story | `instagram.com`, same origin | once per page load |
| the avatars in the row | `scontent-*.cdninstagram.com` | with the row, one per account |
| `POST /api/graphql` — one account's story media | `instagram.com`, same origin | once per account whose story you open |
| the photos and the video themselves | `scontent-*.cdninstagram.com` | as you watch them |
| `POST /api/graphql` — "seen" | `instagram.com`, same origin | once per segment watched, and only with the second control on |

**This corrects a claim this file used to make.** Earlier builds said no host but `instagram.com` was ever contacted, and that the row drew names rather than faces for exactly that reason. The row draws faces now and the viewer plays real media, so that sentence is false and is replaced by the table above: Instagram's own CDN — `scontent-*.cdninstagram.com` and `*.fbcdn.net` — is contacted too. Those are the only other hosts. A url that arrives in a response is refused unless it is on one of them over https, so a changed payload cannot point your browser somewhere else. Nothing is sent to the CDN but the request for the picture.

Everything else is the same as it was: the requests are the ones Instagram's own web app makes for itself, from the content script already running on the page you are looking at, carrying your own Instagram session cookie. Answers live in the page's memory and nowhere else — nothing is written to storage, nothing is cached to disk, nothing outlives the tab. Moving around inside the site redraws the row from the answer already in hand rather than asking again. Accounts whose stories you have muted are left out of the row and out of the chain, and if the reply ever stops saying who is muted, no row is drawn at all.

**The write, plainly.** With **Mark a story seen** on, watching a story in the row's viewer tells Instagram you watched it — the same mutation its own viewer sends, carrying the reel, the segment, the segment's timestamp and the time you watched it. That is the only thing this extension has ever written to your account. It fires once per segment, only after that segment has rendered and stayed on screen, never for one you skipped past before it appeared, and never twice for the same segment. Leave it off, which is how it ships, and the viewer plays stories and tells Instagram nothing. A write that fails is swallowed: it never interrupts what you are watching.

**It fails open, and that is the part that matters.** The viewer needs two of Instagram's `doc_id`s, which rotate; both live in `rules/instagram.json` so a new one can be pasted in without a code change, and each is checked for being a digit string before it is sent. If one has rotted, if a response is not the shape this was written against, if the media will not load, if a request times out or is rate limited, the viewer does not open a black screen — you are sent to `/stories/<username>/`, where the row's links have always pointed, and the reason is said once in the console. A reader is never left unable to reach a story because this viewer broke.

Nothing goes to a third party. There is no telemetry, no analytics and no reporting of any kind, in these controls or anywhere else. Host permissions are still the four sites and nothing else, and an endpoint in a rule file that carries a host is refused rather than requested, so the destination cannot be moved by editing `rules/instagram.json`. Leave both controls off — which is how they ship — and nothing here asks the network for anything.

One other thing does reach the network, and it is not this control. **Run sweep**, the diagnostic button on the options page, opens the 23 pages listed as `validateUrls` across the four rule packs, in background tabs, signed in as you, so it can measure whether the shipped selectors still match. It loads those sites and reads the result; it sends nothing anywhere. It happens only when the button is pressed, and never on its own.

## Editing the rules

`rules/<app>.json` is the whole editable surface. Each control carries its id, operator, selectors, which paths it fires on, preset membership, and a `sourced` flag.

Controls with `"sourced": false` name a **real surface** but carry a selector I have not checked against the live DOM. The flag is in the rule file; the options page does not surface it, despite what this line claimed before. If a control appears to do nothing, that is the first place to look. Selectors rot, Instagram's fastest of all, because its class names are generated.

The engine fails open by design: a wrong selector does nothing rather than breaking the page.

## Tests

```
bash test/run.sh
```

Checks every source parses, runs over 1,100 engine assertions, then runs DOM and content-script assertions in headless Chrome against elements built from the shipped selectors — including the stories row's parsing, its muted filter, its avatar fallback, every way each of its three requests can fail, the gating on the one write, and that an unusable `doc_id` leaves the row as plain links to `/stories/<username>/`.

This verifies the engine. It cannot verify the selectors against the live sites — that needs a browser, an account and a look.

```
python3 -I tools/negative-controls.py
```

Breaks one shipped decision at a time — the muted filter, the same-origin guard, the preset membership, the no-retry rule, the palette, whether a click can reach a link, 31 in all — and fails if the check that is supposed to notice stays green. A check that has never been seen to fail has not been shown to check anything. It mutates real files and reverts them, so it is not part of `test/run.sh`.

## Layout

```
manifest.json          MV3; host access limited to the four sites
rules/<app>.json       control definitions — the editable surface
src/shared/engine.js   operator engine: compile CSS, collect behaviours
src/shared/store.js    settings, defaults, rule loading
src/content/apply.js   document_start: inject CSS, wire behaviours, follow SPA navigation
src/background/sw.js   host redirects, the opening gate, time logging
src/gate/              the opening delay and confirmation screen
src/options/           the catalogue UI, presets, time report
test/                  engine assertions, DOM assertions, runner
```
