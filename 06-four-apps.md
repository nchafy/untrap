# The grammar applied: Instagram, LinkedIn, YouTube, Reddit

2026-11-02. Runs the six-question derivation from [05-transferable-patterns.md](05-transferable-patterns.md) §3 against four products.

**Sourcing.** Surface selectors below are not my recollection of these UIs. They are taken from the open-source News Feed Eradicator sitelist, pinned at commit [`49c9b89`](https://github.com/jordwest/news-feed-eradicator/tree/49c9b898c60fd683a064a558585c5e3fc0d09af7/src/sitelist) (2026-10-28), which maintains per-site region definitions for all four of these products. Native platform levers are cited to the platform's own documentation where I could verify them, and labelled **unverified** where I could not. Selectors rot; treat them as evidence that the surface is enumerable, not as a maintained list.

The six questions, in leverage order: **(1)** which format has no terminus, and is the same content in one that does → REDIRECT; **(2)** where does "more" cost zero actions → LIMIT; **(3)** what continues without me → DISABLE; **(4)** what arrives unrequested → HIDE; **(5)** which displayed number is the reward → UNCOUNT; **(6)** how many actions to undo all of it.

---

## Summary: tractability ranking

| Rank | App | Why | Best single move |
|---|---|---|---|
| **1** | **Reddit** | A complete alternative shell exists that is natively paginated | Use `old.reddit.com` |
| **2** | **LinkedIn** | The feed is fully severable — the product's utility lives on other routes | Hide the feed, navigate to `/messaging/`, `/jobs/` directly |
| **3** | **YouTube** | All six operators available, and Shorts removal is complete and free | Hide all Shorts (8 surfaces, one toggle) + redirect Shorts to the normal player |
| **4** | **Instagram** | No non-capture shell for Reels, and the mobile app is the primary client | Hide Explore, Reels tab, Stories tray, Suggested |

The ranking is not about how addictive each product is. It is about **how much capture you can remove while leaving the product useful** — which is the constraint that decides whether an intervention survives (doc 05 §6.4).

---

## 1. Reddit — the one app with a free structural fix

### Q1. REDIRECT: `old.reddit.com`

Reddit is the only product of the four that ships two structurally different shells for the same content, and the difference is visible in the markup. The sitelist has to target **two entirely different feed elements** depending on host: `#siteTable` on `old.reddit.com` versus `shreddit-feed` on `www.reddit.com` ([reddit.ts](https://github.com/jordwest/news-feed-eradicator/blob/49c9b898c60fd683a064a558585c5e3fc0d09af7/src/sitelist/reddit.ts)).

That is not a cosmetic difference. The old shell is **natively paginated** — a fixed page of posts with a "next" control and `count`/`after` URL parameters — while the new shell is an infinite feed. Switching host does, for free and with zero maintenance, what the LIMIT operator does with a selector hack.

It also removes, in one move: the gallery carousel (`shreddit-gallery-carousel`), the games drawer (`faceplate-tracker[noun="games_drawer"]`), the "Recently viewed" rail (`recent-posts`), and the modern sidebar nav (`reddit-sidebar-nav`) — all of which the sitelist has to target individually on new Reddit.

**This is the highest-leverage single action in this entire document.** One host change, no extension required.

### Q2. LIMIT
Handled by Q1. If you must stay on new Reddit: `shreddit-feed` is the container, and the infinite loader sits at its end.

### Q3. DISABLE
Autoplay of video and GIFs is a user preference in Reddit's own settings (`reddit.com/settings/preferences`). Turning it off is native. Also worth disabling: "open posts in new tab" style conveniences that make the next item a zero-cost click.

### Q4. HIDE — what arrives unrequested
Reddit's unrequested surfaces, from the sitelist: the home feed and subreddit feeds (`#siteTable`, `shreddit-feed`), the navigation/sort tab menu (`ul.tabmenu`, `#sr-header-area`), the right sidebar (`div.side`, `#right-sidebar-contents`), the left nav (`reddit-sidebar-nav`), "Recently viewed", the gallery carousel, and the games drawer.

The important behavioural distinction on Reddit is **home/popular/all versus direct subreddit navigation**. Home, `r/popular` and `r/all` are the unrequested surfaces; `reddit.com/r/<specific>` is deliberate seeking. The sitelist covers both — note it defines separate regions for the home feed and for subreddit feeds matching `^/r/[a-zA-Z0-9_-]+/(top/)?$` — so you can keep subreddit browsing and kill the aggregated feeds, or kill both.

### Q5. UNCOUNT
Vote scores on posts and comments, and your own karma. Old Reddit and RES-style tooling make score hiding straightforward; scores are the reinforcer here ([10.1038/s41467-020-19607-x](https://doi.org/10.1038/s41467-020-19607-x)).

### Q6. Undo cost
Changing the URL back to `www.reddit.com` is one action, and muscle memory will do it. The host-level fix is structurally excellent and behaviourally fragile — worth pairing with a browser-level redirect rule so the typed `reddit.com` resolves to `old.reddit.com` automatically, which raises the undo cost from "type a different thing" to "edit a rule."

### Do this first
1. Force `old.reddit.com` via a redirect rule.
2. Turn off media autoplay in preferences.
3. Navigate to named subreddits; treat home, `r/popular` and `r/all` as off-limits surfaces.

---

## 2. LinkedIn — the feed is severable

### Q1. REDIRECT
No terminus-free video format of consequence on web, so this operator mostly idles. One useful fact from the sitelist: **single-post permalinks live at `/feed/update/<id>`, which is a different path from the feed itself** ([linkedin.ts](https://github.com/jordwest/news-feed-eradicator/blob/49c9b898c60fd683a064a558585c5e3fc0d09af7/src/sitelist/linkedin.ts)). So a shared post stays readable with the feed fully suppressed — the path-based split is already there in the product.

### Q2. LIMIT
LinkedIn's own container class is `.scaffold-finite-scroll`, which is an amusing name for an infinite feed. Also tracked: `div[componentkey^='container-update-list_mainFeed']` for the "For you" tab and `div[componentkey^='container-update-list_NetworkFeedListCollection']` for the "Network" tab.

The structural detail that matters: the sitelist comment records that **`/feed/` now redirects to `/feed/foryou/`, with a separate Network tab at `/feed/network/`.** LinkedIn split the feed into an algorithmic tab and a network tab. Where that is available, pointing yourself at the network tab is the nearest thing LinkedIn has to a chronological shell.

### Q3. DISABLE
Video autoplay in the feed. LinkedIn exposes this in its own settings; the feed also auto-loads new content on return, which hiding the container addresses.

### Q4. HIDE — and this is where LinkedIn is unusual
The sitelist targets two things: the main feed and the news sidebar (`#feed-news-module`, `div:has(> div > div[data-view-name="news-module"])`).

**LinkedIn is the only one of the four products where deleting the entire feed costs essentially nothing functionally.** The reasons people actually open LinkedIn — messaging, job search, looking someone up, posting — all live on separate routes: `/messaging/`, `/jobs/`, `/mynetwork/`, `/in/<profile>`, search. The feed is the capture surface and it is *orthogonal* to the utility.

Compare YouTube, where hiding the feed still leaves you needing search to find a video, or Instagram, where the feed largely *is* the product. On LinkedIn the capture surface detaches cleanly.

### Q5. UNCOUNT — unusually important here
LinkedIn's reward signals are status-loaded in a way the others' are not: reactions and comment counts on your posts, follower count, "N people viewed your profile", post impression counts, and the notification badge. If the reward-learning account is right about what drives engagement ([10.1038/s41467-020-19607-x](https://doi.org/10.1038/s41467-020-19607-x)), LinkedIn's numbers are the most motivationally loaded of the four, because they read as professional standing rather than popularity.

This is the app where I would expect UNCOUNT to outperform HIDE — stated as a prediction from the mechanism, not a finding; nobody has tested counter-hiding anywhere (doc 03 §5.3).

### Q6. Undo cost
Same one-click symmetry as everything else. Mitigated here by the fact that you don't need to visit `/feed/` at all — bookmarking `/messaging/` and `/jobs/` as your entry points means the feed is never the default destination, which is a path-length fix rather than a toggle.

### Do this first
1. Hide the feed container entirely; bookmark `/messaging/` and `/jobs/` as entry points so `/feed/foryou/` is never where you land.
2. Remove the news sidebar.
3. Turn off the notification badge, and hide reaction/follower/profile-view counts.

---

## 3. YouTube — Shorts removal is the complete, free, zero-cost win

Covered in depth in [04-untrap-friction-audit.md](04-untrap-friction-audit.md); here is the derivation in the same form, with what the audit adds.

### Shorts: the full surface list, and why removal is actually complete

Shorts is the one capture format on YouTube that can be removed *entirely* without costing you anything you wanted. Taking the surface enumeration from UnTrap's own capability graph, `youtube.shorts.hide_everywhere` is a **composite of exactly eight surfaces** (`shared/options/bundle/core.json`, capability `youtube.shorts.hide_everywhere`):

| # | Surface | Where Shorts reach you |
|---|---|---|
| 1 | `hide.home_feed` | Shorts shelf on the home page |
| 2 | `hide.video_sidebar` | Shorts in the related-videos column |
| 3 | `hide.video_description` | Shorts linked under a video |
| 4 | `hide.navigation_entry` | Shorts button in the sidebar / mobile bottom bar |
| 5 | `hide.search_results` | Shorts mixed into search results |
| 6 | `hide.subscriptions_feed` | Shorts in your subscriptions |
| 7 | `hide.channel_tab` | the Shorts tab on a channel |
| 8 | `hide.channel_home_sections` | Shorts shelf on a channel's home tab |

**All eight are free, and one toggle flips all eight** — `untrap_global_hide_all_shorts` resolves that composite capability (`popup/application/optionsFlow.js:182–206`).

Two further free controls complete it:

- **`untrap_redirect_shorts_to_exclude_player`** — rewrites `/shorts/<id>` to `/watch?v=<id>` via `location.replace` on entry, including typed URLs and links sent by other people (`content/js/Dynamic/dynamicShortsPage.js:23–25`).
- **`untrap_shorts_page_disable_exclude_scrolling`** — `preventDefault` on `wheel` and `touchmove`, so the swipe to the next Short is dead at the event level (`DisableInfinityScrollShorts/disableInfinityScrollsShorts.js:14,64,71`).

**The redirect is the architectural reason this works.** Surface enumeration is always incomplete — a notification, a playlist row, an embed, or next year's new surface can serve a Shorts link. It does not matter: whatever route gets you to a `/shorts/` URL, you land on the normal player instead. The eight toggles stop Shorts *appearing*; the redirect guarantees Shorts can't *play as Shorts* even when a surface is missed. Enumeration becomes an optimisation rather than a correctness requirement.

**And the paid Shorts controls are redundant.** Of 27 Shorts-related controls in the catalogue, 12 are free — all eight surfaces, the master toggle, the redirect, the scroll block — and 15 are Pro. Every one of those 15 decorates the Shorts player itself: hide the like button, the dislike button, the comments count, the subscribe button, the description, the sound button. If you take the free redirect, you never see that player, so there is nothing for them to hide. The code even says so: the master toggle's selector is `:not([id*="exclude"])`, deliberately skipping exactly those Shorts-player chrome options.

Net: **complete Shorts removal on YouTube costs nothing and needs 2 toggles** (hide all Shorts, redirect Shorts), with the scroll block as a third for belt-and-braces.

### Q1. REDIRECT
As above: `/shorts/<id>` → `/watch?v=<id>`. Abolishes the swipe format while leaving every video reachable. Best-in-class instance of this operator and the reason YouTube ranks above Instagram despite both having a short-form product.

### Q2. LIMIT
The continuation sentinel `ytd-continuation-item-renderer` is what YouTube's observer watches to fetch the next batch; removing it hard-stops the feed with no "load more" affordance. Row and column caps set where the stop lands.

### Q3. DISABLE
Autoplay. Native in the player, and also available as an extension toggle — though note that all three autoplay controls in UnTrap are Pro-gated, leaving the only zero-action path open on its free tier.

### Q4. HIDE
From the sitelist: the browse container (`ytd-browse`), the suggested-videos sidebar (`ytd-watch-next-secondary-results-renderer`), end-screen suggestions (`.ytp-fullscreen-grid`), comments (`ytd-comments`), live chat (`ytd-live-chat-frame`), the notifications button (`ytd-notification-topbar-button-renderer`), the Shorts guide entries, and the Explore guide section ([youtube.ts](https://github.com/jordwest/news-feed-eradicator/blob/49c9b898c60fd683a064a558585c5e3fc0d09af7/src/sitelist/youtube.ts)).

### Q5. UNCOUNT
View counts, like counts, subscriber counts, comment vote counts.

### The native lever: turning off watch history — strong mechanism, high cost to the task

YouTube's own documentation states that to stop video recommendations on Home you should "delete and turn off your watch history," and that turning history off stops new viewing from influencing "future recommendations, search results, and other YouTube experiences that rely on your history" ([support.google.com/youtube/answer/6342839](https://support.google.com/youtube/answer/6342839); the control lives at [myactivity.google.com/product/youtube](https://myactivity.google.com/product/youtube)).

Mechanically it is LIMIT and HIDE combined, applied at the server rather than the DOM: with no history the recommender has nothing to personalise against, Home degrades toward empty, it cannot break on a redesign, and — uniquely among everything in this document — **it reaches the mobile app**.

**But it taxes the legitimate task heavily, and that disqualifies it as a default.** Turning history off also loses resume-where-you-left-off and "Continue watching", your own searchable record of what you watched, and personalisation of results you actually wanted. Those are the reasons people open YouTube, not the reasons they get captured by it. Doc 05 §6.4 says every control must be checked against "does this tax the thing I came here to do?" — this one fails that check, and an earlier version of this document ranked it first anyway. That was wrong.

Position it correctly: a **high-cost, high-reach option** for someone who wants the recommender off everywhere including mobile and will accept losing their history to get it. Not the first move, and not the default.

The cheap substitute for most of its benefit: **bookmark `youtube.com/feed/subscriptions` and never visit `youtube.com`.** Same selection-point effect, zero cost to the task, no setting changed.

### Q6. Undo cost
One click per toggle, as everywhere. History, if you do turn it off, is re-enabled in two clicks with immediate reward. UnTrap's settings protection is the only mechanism surveyed that raises this cost, and it is paid.

### Do this first
1. **Hide all Shorts** (one toggle, eight surfaces) **and redirect Shorts to the normal player.** Free, complete, and costs nothing you wanted.
2. **Bookmark `/feed/subscriptions` as your entry point**; stop visiting the bare domain. Free, no settings touched.
3. **Hide the suggested sidebar and end-screen suggestions; disable infinite scroll** on whatever feeds you still use.
4. Disable autoplay — Pro in UnTrap, free in YouTube's own player toggle, and worth doing by either route since it is the last zero-action path.
5. Optional, high-cost: delete and turn off watch history, if mobile reach matters more to you than resume and your own history.

---

## 4. Instagram — the hard case, and worth being honest about why

### Q1. REDIRECT — the operator is unavailable
This is the decisive problem. Reels is the terminus-free format, and I could not verify any non-capture shell that serves the same content with an end — the equivalent of `/watch?v=` for Shorts or `old.reddit.com` for Reddit. **Unverified claim avoided:** I have not confirmed whether an individual `/reel/<id>` permalink terminates or continues scrolling, so I am not asserting either way. If it terminates, forcing that path is Instagram's single best move and worth testing first.

### Q2. LIMIT — complicated by how Instagram ends its feed
Instagram's followed-posts feed does have a natural end; what the product does at that end is append **"Suggested for you"** content. The sitelist targets that region by the anchor it contains: `div:has(> div > a[href="/explore/people/"])` ([instagram.ts](https://github.com/jordwest/news-feed-eradicator/blob/49c9b898c60fd683a064a558585c5e3fc0d09af7/src/sitelist/instagram.ts)).

That makes the suggested block the functional equivalent of a continuation sentinel: it is the mechanism that converts a bounded feed into an unbounded one. **Removing the suggested block is therefore a LIMIT operation on Instagram, not merely a HIDE** — it restores the terminus the followed feed already had. That is the most interesting finding in this section.

### Q3. DISABLE
Video autoplay in feed and Stories auto-advance. Stories are structurally notable: they auto-advance to the next account's story, which is a zero-action continuation across accounts, not just within one.

### Q4. HIDE
From the sitelist: the main feed (`main > :nth-child(1) > div[style]`), the Stories tray (`section > main div.xw7yly9 > div.xmnaoh6`), "Suggested for you", and Explore page suggestions on `/explore/` (`main div:has(> div > div > a[href^="/p/"])`).

Note what those selectors look like compared with YouTube's and Reddit's. YouTube gives you `ytd-comments`; Reddit gives you `shreddit-feed`. Instagram gives you `div.xw7yly9 > div.xmnaoh6` — obfuscated, generated class names. **Instagram is materially more expensive to target and more fragile to maintain**, which is a practical reason tools cover it worse, independent of any intent.

### Q5. UNCOUNT
Like counts — and Instagram has shipped a native "hide like counts" setting, which is unusual among these four in being a first-party UNCOUNT control. Also follower counts and the activity badge.

### Q6. Undo cost, and the bigger problem
The structural issue is not the undo cost, it is **reach**. Instagram's primary client is the mobile app, which no selector-based intervention touches (doc 05 §6.3). A person whose Instagram use is 90% phone gets close to nothing from a web extension. Of the four products here, this is the one where the whole approach most plausibly fails to engage with where the behaviour happens.

### Do this first
1. Remove the "Suggested for you" block — on the analysis above this is a terminus restoration, not just decluttering.
2. Hide the Stories tray, the Explore surfaces, and the Reels tab.
3. Turn on the native hide-like-counts setting; disable autoplay.
4. Accept that if your use is mostly in the app, 1–3 are cosmetic, and the honest intervention is a blocking or device-level one.

---

## 5. What the four comparisons teach

**The REDIRECT operator decides the ranking.** Reddit has a whole alternative shell; YouTube has a per-item one; LinkedIn doesn't need one because its feed is severable; Instagram has none that I could verify. Availability of a non-capture shell for the same content is the best single predictor of how tractable a product is.

**Native levers have better reach but often a worse cost-to-task ratio.** Reddit's autoplay preference and Instagram's hide-like-counts setting are strictly better than any selector — they survive redesigns and cost you nothing. YouTube's watch-history switch has the best reach of anything here (it is the only lever that touches the mobile app) and the worst cost (it takes resume, "Continue watching" and your own history with it). So the rule is not "prefer native"; it is **rank every lever by leverage ÷ cost-to-the-legitimate-task**, which is what keeps a configuration installed. On that ranking, a selector that removes Shorts beats a setting that removes your history.

**The "end of feed" is a design decision, and it is the attack surface.** Instagram's followed feed terminates and then appends suggestions; YouTube's never terminates; old Reddit's terminates with a next-page control. Whatever a product does at the point where followed content runs out is where the LIMIT operator applies, and the implementation differs per product: remove a block, remove a sentinel, or change host.

**Selector quality predicts tool quality.** `shreddit-feed` and `ytd-comments` are semantic and stable; `div.xw7yly9 > div.xmnaoh6` is generated and will churn. Products with obfuscated class names are harder to intervene on, so expect worse tooling and more breakage there regardless of anyone's effort.

**The reach limit is the one that actually matters.** Everything in this document is web-only except the YouTube history setting. Substitution across apps is unmeasured and unaddressed ([10.1371/journal.pone.0272416](https://doi.org/10.1371/journal.pone.0272416)), and for any product whose usage is predominantly in a native app, this entire grammar reaches the minority of the behaviour.

---

## Appendix: method and limits

Selectors and path patterns are quoted from the News Feed Eradicator sitelist at pinned commit [`49c9b89`](https://github.com/jordwest/news-feed-eradicator/tree/49c9b898c60fd683a064a558585c5e3fc0d09af7/src/sitelist), chosen because it is open source, actively maintained, and covers exactly these four products — not because it is the best tool for any of them. The YouTube claim about watch history is quoted from Google's own support article. `old.reddit.com`, `reddit.com/settings/preferences` and `linkedin.com/feed/` return 403 to a plain `curl` request (bot filtering, not absence); they resolve normally in a browser.

Claims I did not verify and have labelled as such in place: whether an Instagram `/reel/<id>` permalink terminates or continues scrolling; the current availability of a chronological Following feed on Instagram web; the exact present-day location of autoplay settings on each product, which move frequently. Per-app "do this first" lists are ranked by the operator leverage order established in doc 05 §1, not by measured outcomes — no study tests any of these configurations.
