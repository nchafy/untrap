# UnTrap audited as a friction instrument

2026-11-02. Reads [03-friction-mechanisms.md](03-friction-mechanisms.md) back onto the shipped product described in [01-untrap-features.md](01-untrap-features.md).
All structural claims come from the shipped v12.4 package ([untrap_for_youtube-12.4.xpi](https://addons.mozilla.org/firefox/downloads/file/5163656/untrap_for_youtube-12.4.xpi)), with the file and line given.

---

## 0. The metric: path length

Friction here means **the number of steps and decisions between a person and the next unit of content**. Platforms drove that number toward zero: the feed delivers candidates unrequested, autoplay delivers the next video at zero actions, infinite scroll makes "more" require no decision at all, and Shorts arrive on surfaces you did not navigate to.

So the question for each control is not "does it remove something" but **"which path gets longer, and by how much."** Hiding the Shorts shelf does not delete Shorts; Shorts remain at `/shorts`. What it deletes is the *shortcut*. Removing a shortcut is the most common way to add friction, and it is what 67% of this product does.

Reclassifying all 338 controls in `shared/options/bundle/core.json` by effect on path length:

| Effect | Count | What changes | Example |
|---|---|---|---|
| **Lengthen the path** | 228 (67%) | Content stays reachable; passive delivery becomes active seeking | hide home suggestions, hide related videos, hide Shorts shelf, hide sidebar buttons, hide channel tabs |
| **Delete information** | 52 (15%) | No alternative path remains in-product | hide like counts, view counts, subscriber counts, badges, comment metadata |
| **Insert a terminus** | 15 (4%) | Unbounded stream becomes bounded | disable infinite scrolling, row/column caps, disable autoplay, hide end-screen suggestions |
| **Close the format** | 4 (1%) | The addictive *structure* becomes unreachable, the content does not | redirect Shorts to the normal player, home-page redirect, native player |
| **Dull the cue** | 14 (4%) | Element stays, signal weakens | blur / grayscale / opacity thumbnails |
| **Other** | 25 (7%) | Appearance, convenience, utility | fonts, colours, auto-expand, ad skipping |

Two-thirds of the product is friction in the plain sense: the thing is still there, getting to it now costs steps you have to choose to take.

The 52 information-deletion controls are the genuine exception — hiding a like count removes a number that exists nowhere else in the interface. That subset is not friction, it is signal removal, and it works by a different mechanism (removing the reinforcer, [10.1038/s41467-020-19607-x](https://doi.org/10.1038/s41467-020-19607-x)) rather than by raising cost.

---

## 1. The four paths, before and after

Step counts below are read off the implementation, not measured on users. They count discrete user actions plus required decisions.

### 1.1 "Open YouTube" → watching something

| | Actions | Decisions |
|---|---|---|
| **Stock** | open tab → click a thumbnail = **1 click** | none — candidates arrive unrequested |
| **Feed hidden + home redirected** | open tab → blank or custom page → type a query *or* click Subscriptions → scan → click = **2–3 actions** | **one new required decision: name what you want** |

The click count barely moves. The decision count goes from zero to one, and that one is the whole point: it reinstates intention formation, which is the step the recommender exists to delete (§2.2 of doc 03). The platform's ranking is trained on expected watch time precisely so that this step is unnecessary ([10.1145/2959100.2959190](https://doi.org/10.1145/2959100.2959190)).

This is the cheapest-to-apply and highest-leverage friction in the product, and it is free.

### 1.2 Video ends → next video

| | Actions |
|---|---|
| **Stock** | **0** (autoplay), or 1 click (related sidebar / end screen) |
| **Related + end screens hidden, autoplay off** | video stops → go back to search or subscriptions → query or scan → click = **≈3 actions** plus a fresh decision |

**Important free-tier gap:** all three autoplay controls — `untrap_global_disable_video_autoplay`, `untrap_video_page_disable_autoplay`, `untrap_video_player_hide_autoplay_button` — are Pro-gated. On the free tier you can hide every *visible* route to the next video and the next video will still start by itself. The termination point is only half-closed without paying, and the half that remains open is the zero-action one.

### 1.3 Feed exhausted → more feed

This is where UnTrap does something sharper than pagination, and it is worth being precise because it is not what the feature name suggests.

"Disable infinite scrolling" is implemented by hiding YouTube's continuation sentinel — `ytd-continuation-item-renderer` (`content/js/Dynamic/homeFeedBudget.js:16,194`). That element is what YouTube observes to decide it should fetch the next batch. Hide it and the fetch never fires.

| | Actions to get more |
|---|---|
| **Stock** | **0** — scrolling is continuous and unbounded; "more" is never a decision |
| **Infinite scroll disabled** | the feed **hard-stops** at the configured budget. No "load more" control is injected anywhere in the package — the only `loadMoreButton` in the build belongs to the AI transcript feature. To get more you reload the page, and it stops again at the same budget. |

So UnTrap does not restore pagination. It installs a **wall**. That is strictly stronger friction than pagination, and for a reason worth noting: a "next page" button is a one-click continue placed exactly at the stopping point, which is an affordance to keep going. A wall offers nothing there, and the terminus is unmissable — which is what the unit-boundary mechanism requires ([10.1111/j.1467-9280.2006.01738.x](https://doi.org/10.1111/j.1467-9280.2006.01738.x)).

Where the wall sits is configurable: `untrap_home_visible_video_limit` plus the row and column caps (`untrap_home_suggestions_rows_count`, `..._columns_count`). Row and column caps are the most literal intervention in the product — they reimpose a unit count where the platform deleted one.

### 1.4 Shorts

Shorts get the most thorough treatment in the product, across three different mechanisms.

| Mechanism | Effect on path |
|---|---|
| **Hide Shorts surfaces** (home shelf, sidebar button, search results, subscriptions, channel tab, video description) | Passive encounter drops to zero. Stock path length to Shorts is **0** — you do not seek them, they arrive. After hiding, reaching Shorts requires typing a URL or an explicit search: **2–3 deliberate actions.** |
| **Redirect Shorts to the normal player** | `/shorts/<id>` is rewritten to `/watch?v=<id>` via `location.replace` on entry to any Shorts URL (`content/js/Dynamic/dynamicShortsPage.js:23–25`, fired from `shortsPageIsOpened`). This triggers on **direct navigation and typed URLs**, not just in-page clicks. The swipe format becomes unreachable in the browser; the videos remain fully available as ordinary videos with a seek bar and an end. |
| **Disable Shorts scrolling** | `preventDefault` on `wheel` and `touchmove` (`content/js/DisableInfinityScrollShorts/disableInfinityScrollsShorts.js:14,64–73`). The swipe to the next Short is blocked at the event level, making each Short a terminal unit. |

The redirect is the single best instrument in the whole product on the friction analysis. It does not make Shorts harder to reach — it **abolishes the format while preserving access to the content**. Path to the swipe loop becomes infinite; path to any individual video stays short. That is the cleanest possible separation of "the thing I might want" from "the structure that makes me not stop," and it is free.

All three Shorts mechanisms are in the free allowlist.

---

## 2. Why the hiding actually bites: injection timing

Content scripts and 39 stylesheets register at `run_at: document_start` across all frames (`manifest.json`). Elements are suppressed before first paint.

This is load-bearing for a path-length argument. If hiding ran at `document_idle`, the feed would render and then vanish — and a shortcut that is visible for 200 ms is a shortcut that was offered. Path length only actually increases if the shortcut never appears. UnTrap's does not.

---

## 3. Where friction is *not* added: the undo path

Adding steps to reach content is only half of a friction design. The other half is how many steps it takes to remove the friction.

**Working in its favour:**

- **No one-click master switch.** The internal `untrap_global_enable` binding is `exposed: false` with no UI placements (`shared/options/bundle/core.json`) — there is no "pause UnTrap" button in the catalogue.
- **Feature deactivation is confirmed:** *"Deactivate '{feature}'? This feature will be turned off."* (`popup/application/featureDeactivationCopy.js`).
- **Settings protection, where enabled, is genuine.** Phrase or password (min 8 chars), unlock for a single use or 5 minutes, covering five scopes — focus, blocks, **disable**, importReset, sync — all on by default, with recovery gated behind a waiting period chosen from a ladder running 1 minute to 1 year (`shared/settingsProtection/settingsProtectionContract.js`).

**Working against it:**

- **The 228 path-lengthening toggles are symmetric.** One click hides the home feed; one click brings it back. The path to *restoring the shortcut* is exactly as short as the path to removing it.
- **Free users have nothing else**, because settings protection is Pro. Free UnTrap lengthens the path to content while leaving the path to its own settings at one click — and the documented failure mode is that users loosen self-imposed settings gradually and sincerely, expecting to retighten them soon ([10.1145/3411764.3445695](https://doi.org/10.1145/3411764.3445695)).
- **Hotkeys cut the undo to one keystroke.** Don't bind them to the controls that matter.
- **Out-of-tool escapes stay open:** the browser's extension toggle, a second profile or browser, and the native YouTube app, which UnTrap cannot touch ([untrap.app FAQ](https://untrap.app/)).

---

## 4. Friction added, per point, with pricing

| Friction point | Longest-path instrument available | Free? |
|---|---|---|
| **Selection** | Hide home suggestions + hide related sidebar + home redirect → forces query formation | **Free** |
| **Cycle time / format** | Redirect Shorts to normal player → abolishes the swipe loop entirely | **Free** |
| **Termination (stream)** | Disable infinite scrolling + row/column caps → hard wall, no continue affordance | **Free** |
| **Termination (video)** | Disable autoplay | **Pro** — the zero-action path stays open on free |
| **Continuation (signal)** | Hide comments; hide/blur thumbnails | **Free**; grayscale, opacity, flip, and like/subscriber counts are **Pro** |
| **Initiation** | Opening delay, typed entry confirmation, session cap, inter-session cooldown, scheduled block | **Pro** (temporary block is free: 25/60/1440 min presets, 5–1440 range) |
| **Undo cost** | Settings protection + bypass prevention | **Pro** |

All initiation-side friction renders through one fullscreen gate with fixed precedence — `temporaryBlock > scheduledBlock > cooldown > entryConfirmation > sessionSetup > none` (`shared/gates/sessionGateState.js:26`). Firing at page load is correct: friction only converts an automatic action into a deliberate one if it lands where the automatic action would have ([10.1145/2851581.2892410](https://doi.org/10.1145/2851581.2892410)).

The pricing pattern: **the free tier lengthens the path to content; the paid tier lengthens the path to starting a session and the path to undoing your own settings.**

---

## 5. Four weaknesses the path-length view exposes

1. **Autoplay behind the paywall is the biggest hole.** It is the only zero-action path in the product, and closing it costs money. Everything else on the termination point is free, which makes this the one gap that undermines a free configuration.
2. **No continue affordance at the wall — a double-edged result.** The hard stop is stronger friction than pagination, but it also means a reload returns the same bounded feed rather than the next page. For a user who genuinely wants more, the only route is a reload, which is friction pointed at a legitimate use. That is the kind of tax that gets a tool switched off ([10.1145/3571810](https://doi.org/10.1145/3571810)).
3. **The undo path is not lengthened at all without paying.** Friction on content plus one-click friction removal is an unstable configuration.
4. **No measurement, so decay is invisible.** A package search for `timeSpent`, `usageStats`, `watchTime`, `totalTime`, `dailyUsage`, `screenTime` returns zero hits. You cannot see your own settings loosening, and you cannot detect the substitution problem — a platform-scoped intervention whose only measurable effect was moving behaviour to another app ([10.1371/journal.pone.0272416](https://doi.org/10.1371/journal.pone.0272416)).

---

## 6. The configuration that maximises path length, free only

1. **Hide home suggestions and redirect the home page.** Adds the one decision the recommender exists to remove ([10.1145/2959100.2959190](https://doi.org/10.1145/2959100.2959190)).
2. **Redirect Shorts to the normal player, hide every Shorts surface, disable Shorts scrolling.** Abolishes the format rather than just hiding the entrance.
3. **Disable infinite scrolling everywhere offered; set row and column caps low.** Installs the wall and chooses where it sits.
4. **Hide the related sidebar and end-screen suggestions.** Closes the surfaces users themselves name as agency-undermining ([10.1145/3411764.3445467](https://doi.org/10.1145/3411764.3445467)).
5. **Hide comments; blur thumbnails.** Removes the reinforcer ([10.1038/s41467-020-19607-x](https://doi.org/10.1038/s41467-020-19607-x)) and dulls the curiosity-gap cue ([10.1037/0033-2909.116.1.75](https://doi.org/10.1037/0033-2909.116.1.75)).

Then, if paying for anything: **autoplay off** (closes the last zero-action path) and **settings protection** (the only control that lengthens the undo path).

---

## Appendix: method and a correction

Classification was done by regex over the 338 `localOptionId` values in `shared/options/bundle/core.json` from the unpacked v12.4 XPI, bucketing on segmentation keys (`infinity_scroll`, `scrolling`, `rows_count`, `columns_count`, `autoplay`, `play_next`, `end_screen`), format keys (`redirect`, `start_page`, `native_video_player`), degradation keys (`grayscale`, `blur`, `opacity`, `flip`, `mirror`), and information-signal keys (counts, badges, avatars, timestamps, durations, verification marks); the remainder of `hide_*` is shortcut removal. Step counts in §1 are derived from the implementation, not measured on users. Free-versus-Pro status comes from `shared/plus/plusAccessPolicy.js` and the enforcement sites in `background/plus/plusAccessGate.js`. All DOIs were resolved against the Crossref REST API and matched on title, author and year.

**Correction to an earlier draft of this document.** It classified the 285 `hide_*` controls as "deletion, not friction," and concluded that UnTrap adds no friction to content. That was wrong, and wrong because of the definition rather than the counting: hiding a surface does not delete the content behind it, it removes a shortcut and lengthens the path. On the path-length metric used here, 228 of 338 controls add friction, and friction — not deletion — is what the product mostly does.
