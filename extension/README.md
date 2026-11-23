# UnTrap for All

A Manifest V3 extension that puts friction back into YouTube, Reddit, LinkedIn and Instagram on the web.

**The line it holds: friction, never denial.** A control may cost you time, a keystroke or a moment's thought. None of them refuses you entry. There are no blocks, no schedules, no session caps and no cooldowns — [that exclusion is deliberate](../08-implementation-plan.md#6-deliberately-out-of-scope), and it gives up the best-evidenced family in the research to keep the product coherent.

Everything is off until you turn it on, with **one exception**, chosen deliberately: Instagram's stories row on the Following feed is on by default, because it adds something back rather than taking something away. It has no switch of its own; **Hide the Stories tray** turns it off, along with [the request it makes](#the-one-request). Everything else here is off until you turn it on, and presets are offered, never pre-applied.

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

One control is outside the six and is marked `ADD` rather than dressed as one of them. Instagram's stories row **adds** something the site did not send, where every operator above removes or delays something it did. It is the one control that is on by default and the one that makes [a request](#the-one-request), and it has no switch of its own: **Hide the Stories tray** is its off switch.

Highlights per app:

- **YouTube** — hide all Shorts across eight surfaces, and rewrite `/shorts/<id>` to `/watch?v=<id>` so the swipe format is unreachable while every video stays one click away. Autoplay off. Related rail, end screens and comments optional.
- **Reddit** — `old.reddit.com` as a host redirect, which is natively paginated and takes the carousel, games drawer, recent rail and modern sidebar with it. One control doing five controls' work.
- **LinkedIn** — hide the whole feed; messaging, jobs, search and post permalinks keep working, because LinkedIn's utility is on different routes from its capture surface.
- **Instagram** — remove "Suggested for you". That is a `LIMIT`, not a `HIDE`: the followed feed already ends, and the suggested block is what makes it endless. And on the Following feed, the stories tray Instagram never sends there, drawn to the same measurements as its own.

## Opening an app

An optional pass-through gate: a countdown, or a typed confirmation using your own sentence. Both **off by default** and in no preset. It always lets you through.

## Time

Local, per-app, per-day active seconds, shown for all four together. This is the thing no tool surveyed does, and without a total you cannot see use moving from one app to another — the clearest null result in the research is a single-app limit whose only measurable effect was pushing use elsewhere.

The time log is local. It is never sent anywhere, and the options page clears it.

## The one request

Every control but one works by removing or delaying something the site already sent, so it needs no network at all. The exception is Instagram's stories row on the Following feed, and **it is on by default** — that is the reader's own decision, taken knowing the cost on this page. Instagram's Following feed is never sent the stories tray that its other feed gets, so there is nothing local for a row to be drawn from. The row asks for it.

What that costs, and when: **one** `GET /api/v1/feed/reels_tray/` on `instagram.com` **per load of the Following feed**, same origin, from the content script already running on the page you are looking at, carrying your own Instagram session cookie. It is the same request Instagram's own web app makes for itself on the other feed. Nothing is asked for on any other page, on the other feed, or anywhere else on the web. Once per page load, never retried, never polled — moving around inside the site redraws the row from the answer already in hand rather than asking again. That answer lives in the page's memory and nowhere else: nothing is written to storage, nothing is cached to disk, nothing outlives the tab. Accounts whose stories you have muted are left out, and if the reply ever stops saying who is muted, no row is drawn at all.

The faces come from `scontent-*.cdninstagram.com`, which is Instagram's own image CDN and the host every photograph on the page you are looking at already loads from. Your browser fetches them as it fetches the rest of the page's pictures: one per account in the row, measured at 23 more image requests to that host on a feed load that made 86 of them with the row hidden. An avatar url pointing anywhere else is **not loaded at all** — the row shows the account's initial instead — so that host cannot be moved by what the reply happens to contain. The list of hosts a face may come from is one entry long, `.cdninstagram.com`, which is `AVATAR_HOSTS` in `src/shared/engine.js`. Every avatar url the live tray has returned was on it: 21 of 21 entries.

**Hide the Stories tray** is the one switch, and it turns off both trays and the request. Tick it and Instagram's own tray goes on its feed, this row goes on the other, and nothing is asked for: the request is skipped rather than made and thrown away. It is in the Strict preset and can be ticked on its own at any tier.

Nothing goes to a third party. There is no telemetry, no analytics and no reporting of any kind, in this control or anywhere else — the only hosts reached are `instagram.com` and Instagram's own image CDN on `.cdninstagram.com`, both of them the site you are already on. That is the whole gate, not a subdomain of it: every avatar url the live tray has returned was on `scontent-*.cdninstagram.com`, but a face on any other `.cdninstagram.com` host would load too, and one on `fbcdn.net` or anywhere else would not load at all. Host permissions are still the four sites and nothing else, and an endpoint in a rule file that carries a host is refused rather than requested, so the destination cannot be moved by editing `rules/instagram.json`. Tick **Hide the Stories tray** and nothing here asks the network for anything.

One other thing does reach the network, and it is not this control. **Run sweep**, the diagnostic button on the options page, opens the 23 pages listed as `validateUrls` across the four rule packs, in background tabs, signed in as you, so it can measure whether the shipped selectors still match. It loads those sites and reads the result; it sends nothing anywhere. It happens only when the button is pressed, and never on its own.

## Editing the rules

`rules/<app>.json` is the whole editable surface. Each control carries its id, operator, selectors, which paths it fires on, preset membership, and a `sourced` flag.

Controls with `"sourced": false` name a **real surface** but carry a selector I have not checked against the live DOM. The flag is in the rule file; the options page does not surface it, despite what this line claimed before. If a control appears to do nothing, that is the first place to look. Selectors rot, Instagram's fastest of all, because its class names are generated.

The engine fails open by design: a wrong selector does nothing rather than breaking the page.

## Tests

```
bash test/run.sh
```

Checks every source parses, runs 1,055 engine assertions, then runs DOM and content-script assertions in headless Chrome against elements built from the shipped selectors — including the stories row's parsing, its muted filter and every way its one request can fail. `test/stories.test.html` holds the row itself: that a control with no setting still runs, that **Hide the Stories tray** removes both trays and makes no request at all, that a face which will not load leaves the account's initial rather than a hole, and that the row's container, item, ring, avatar and name are the sizes measured off Instagram's own tray — and the positions too, which is what a round of size-only assertions missed: the 104px pitch and the 14px between faces, where the name sits inside the item, that the ring clears it, and the name's colour per seen state.

`tools/negative-controls.py` reverts one decision in the shipped source at a time and checks that the check about it goes red. 52 of 52 are caught today; a case whose mutation leaves the suite green is a check that was never testing anything.

This verifies the engine. It cannot verify the selectors against the live sites — that needs a browser, an account and a look.

```
python3 -I tools/negative-controls.py
```

Breaks one shipped decision at a time — the muted filter, the same-origin guard, the avatar host gate, the always-on mechanism, the one switch that takes both trays, the ring's own geometry, the no-retry rule, the palette, whether a click can reach a link, 41 in all — and fails if the check that is supposed to notice stays green. A check that has never been seen to fail has not been shown to check anything. It mutates real files and reverts them, so it is not part of `test/run.sh`.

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
