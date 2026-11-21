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

Highlights per app:

- **YouTube** — hide all Shorts across eight surfaces, and rewrite `/shorts/<id>` to `/watch?v=<id>` so the swipe format is unreachable while every video stays one click away. Autoplay off. Related rail, end screens and comments optional.
- **Reddit** — `old.reddit.com` as a host redirect, which is natively paginated and takes the carousel, games drawer, recent rail and modern sidebar with it. One control doing five controls' work.
- **LinkedIn** — hide the whole feed; messaging, jobs, search and post permalinks keep working, because LinkedIn's utility is on different routes from its capture surface.
- **Instagram** — remove "Suggested for you". That is a `LIMIT`, not a `HIDE`: the followed feed already ends, and the suggested block is what makes it endless.

## Opening an app

An optional pass-through gate: a countdown, or a typed confirmation using your own sentence. Both **off by default** and in no preset. It always lets you through.

## Time

Local, per-app, per-day active seconds, shown for all four together. This is the thing no tool surveyed does, and without a total you cannot see use moving from one app to another — the clearest null result in the research is a single-app limit whose only measurable effect was pushing use elsewhere.

Nothing is sent anywhere. There are no network calls and no host permissions beyond the four sites.

## Editing the rules

`rules/<app>.json` is the whole editable surface. Each control carries its id, operator, selectors, which paths it fires on, preset membership, and a `sourced` flag.

Controls with `"sourced": false` name a **real surface** but carry a selector I have not checked against the live DOM — the options page marks these "selector unverified". If a control appears to do nothing, that is the first place to look. Selectors rot, Instagram's fastest of all, because its class names are generated.

The engine fails open by design: a wrong selector does nothing rather than breaking the page.

## Tests

```
bash test/run.sh
```

Checks every source parses, runs 461 engine assertions, then runs 25 DOM assertions in headless Chrome against elements built from the shipped selectors.

This verifies the engine. It cannot verify the selectors against the live sites — that needs a browser, an account and a look.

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
