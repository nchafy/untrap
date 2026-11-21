# A control catalogue for Instagram, LinkedIn, YouTube and Reddit

2026-11-02. Builds on the operator grammar in [05-transferable-patterns.md](05-transferable-patterns.md) and the per-app derivation in [06-four-apps.md](06-four-apps.md).

This is a **menu, not a prescription**. UnTrap's design bet is that the right configuration differs per person, so the product ships controls rather than opinions ([01-untrap-features.md](01-untrap-features.md)). Same bet here: everything below is independently togglable, nothing assumes you want the others, and §6 offers three starting presets per app for people who would rather not read a table.

## How controls are specified, and why not as CSS

Each control is **surface + operator + rationale**. Selectors appear only where a public source provides one, and are cited.

That is deliberate, not a gap. Doc 05 §5 established that selector churn is the permanent tax on this approach while the surface enumeration is the durable part — Instagram's `div.xw7yly9 > div.xmnaoh6` will rot, but "the Stories tray" will not. A catalogue of surfaces survives every redesign; a catalogue of selectors needs re-deriving against the live DOM. Builders should treat the surface list as the spec and resolve selectors at implementation time.

**Operators:** `REDIRECT` close the format, keep the content · `LIMIT` reimpose a unit · `DISABLE` kill a zero-action continuation · `HIDE` remove the shortcut · `DEGRADE` dull the cue · `UNCOUNT` remove the reinforcer.

**Tags:** `[S]` sourced selector exists · `[N]` native platform setting exists · `[M]` mechanism-backed in the literature · `[U]` untested, theory-led.

---

## 1. YouTube — 36 controls

### Entry and landing
| Control | Op | Note |
|---|---|---|
| Redirect home to subscriptions | REDIRECT | `/feed/subscriptions` as the landing route `[M]` |
| Redirect home to a blank or custom page | REDIRECT | removes the warm-start reward entirely |
| Hide the home feed | HIDE | `ytd-browse` `[S]` |
| Cap home feed rows | LIMIT | reimposes a unit count `[M]` |
| Cap home feed columns | LIMIT | — |
| Disable home infinite scroll | LIMIT | remove the continuation sentinel `ytd-continuation-item-renderer` |
| Hide "Breaking news" / "Trending" shelves | HIDE | — |
| Hide watched videos from the feed | HIDE | reduces re-watch pull |
| Turn off watch history | LIMIT | `[N]` empties Home server-side and reaches mobile — but costs resume, "Continue watching" and your own history |

### Shorts (complete removal is 2 controls)
| Control | Op | Note |
|---|---|---|
| **Hide all Shorts** | HIDE | one toggle over an 8-surface composite: home shelf, video sidebar, description, nav entry, search results, subscriptions, channel tab, channel home sections |
| **Redirect Shorts to the normal player** | REDIRECT | `/shorts/<id>` → `/watch?v=<id>`; backstops any surface the enumeration misses |
| Disable Shorts scrolling | DISABLE | `preventDefault` on `wheel`/`touchmove` |

### Watch page
| Control | Op | Note |
|---|---|---|
| Hide the related-videos sidebar | HIDE | `ytd-watch-next-secondary-results-renderer` `[S]`, agency-undermining surface `[M]` |
| Hide end-screen suggestions | HIDE | `.ytp-fullscreen-grid` `[S]`; closes the Zeigarnik open-loop `[M]` |
| Hide end-screen cards / annotations | HIDE | — |
| Disable autoplay | DISABLE | `[N]` the last zero-action path `[M]` |
| Hide "Play next" / "Play previous" | HIDE | — |
| Disable related-videos infinite scroll | LIMIT | — |
| Hide live chat | HIDE | `ytd-live-chat-frame` `[S]` |
| Hide comments | HIDE | `ytd-comments` `[S]` |
| Auto theater / fullscreen on open | — | reduces peripheral surface area |

### Video cards (thumbnails)
| Control | Op | Note |
|---|---|---|
| Hide thumbnails | HIDE | kills the curiosity-gap cue outright `[M]` |
| Blur thumbnails | DEGRADE | `[M]` gap signal weakened before evaluation |
| Grayscale thumbnails | DEGRADE | `[M]` one direct study |
| Thumbnail opacity | DEGRADE | graded version of the above |
| Disable play-on-hover | DISABLE | removes an unrequested autoplay |
| Hide video duration | UNCOUNT | — |
| Full titles instead of truncated | — | truncation manufactures a curiosity gap `[U]` |

### Navigation and signals
| Control | Op | Note |
|---|---|---|
| Hide the Explore / Trending section | HIDE | `ytd-guide-section-renderer` `[S]` |
| Hide the sidebar entirely / auto-collapse | HIDE | — |
| Hide the notifications bell and badge | HIDE | `ytd-notification-topbar-button-renderer` `[S]`, `[M]` |
| Hide view counts | UNCOUNT | `[M]` `[U]` |
| Hide like / dislike counts | UNCOUNT | `[M]` `[U]` |
| Hide subscriber counts | UNCOUNT | `[M]` `[U]` |
| Hide search suggestions and previous searches | HIDE | stops the query being completed for you |
| Disable search-results infinite scroll | LIMIT | — |

---

## 2. Reddit — 31 controls

### The structural control
| Control | Op | Note |
|---|---|---|
| **Force `old.reddit.com`** | REDIRECT | the same content in a **natively paginated** shell; the two shells use different feed elements (`#siteTable` vs `shreddit-feed`) `[S]`. Does LIMIT, removes the carousel, games drawer, recent-posts rail and modern sidebar in one move |

Everything below is for people who want to stay on new Reddit, or who want more than the host change gives.

### Entry and landing
| Control | Op | Note |
|---|---|---|
| Hide the home feed | HIDE | `shreddit-feed` / `#siteTable` `[S]` |
| Block or redirect `r/popular` | REDIRECT | the aggregated feeds are the unrequested surfaces |
| Block or redirect `r/all` | REDIRECT | — |
| Redirect home to a named multireddit | REDIRECT | deliberate seeking replaces aggregation |
| Hide subreddit feeds | HIDE | separate region from home in the sitelist `[S]` |
| Disable feed infinite scroll | LIMIT | native on old Reddit |
| Cap posts per page | LIMIT | native `count`/`after` pagination on old Reddit |

### Feed items
| Control | Op | Note |
|---|---|---|
| Hide post thumbnails | HIDE | `[M]` |
| Blur / grayscale thumbnails | DEGRADE | `[M]` |
| Hide the gallery carousel | HIDE | `shreddit-gallery-carousel` `[S]` |
| Hide "Recently viewed" | HIDE | `recent-posts` `[S]` |
| Hide the games drawer | HIDE | `faceplate-tracker[noun="games_drawer"]` `[S]` |
| Hide promoted / sponsored posts | HIDE | — |
| Hide already-visited posts | HIDE | — |
| Collapse / hide crossposts | HIDE | — |

### Post page
| Control | Op | Note |
|---|---|---|
| Collapse comments by default | HIDE | the comment tree is the deepest time sink on Reddit |
| Cap comment depth shown | LIMIT | reimposes a unit on an unbounded tree `[U]` |
| Disable comment infinite loading | LIMIT | — |
| Hide "More replies" expanders | HIDE | — |
| Disable media autoplay | DISABLE | `[N]` in Reddit preferences |
| Hide the "Next post" / continue-scrolling affordance | DISABLE | — |

### Navigation and signals
| Control | Op | Note |
|---|---|---|
| Hide the left nav sidebar | HIDE | `reddit-sidebar-nav` `[S]` |
| Hide the right sidebar | HIDE | `div.side`, `#right-sidebar-contents` `[S]` |
| Hide the sort tab menu | HIDE | `ul.tabmenu`, `#sr-header-area` `[S]`; sorting is a re-roll of the same feed |
| Hide trending searches in the search bar | HIDE | — |
| Hide the notification badge | HIDE | `[M]` |
| Hide post scores | UNCOUNT | `[M]` `[U]` the primary reinforcer on Reddit |
| Hide comment scores | UNCOUNT | `[M]` `[U]` |
| Hide your own karma | UNCOUNT | `[M]` `[U]` |
| Hide award / badge decorations | HIDE | — |

---

## 3. LinkedIn — 27 controls

The distinguishing fact: LinkedIn's utility lives on routes the feed does not touch — `/messaging/`, `/jobs/`, `/mynetwork/`, `/in/<profile>`, search — and post permalinks sit at `/feed/update/<id>`, a different path from the feed itself `[S]`. So feed removal here costs almost nothing functionally.

### Entry and landing
| Control | Op | Note |
|---|---|---|
| **Hide the main feed** | HIDE | `.scaffold-finite-scroll`, `div[componentkey^='container-update-list_mainFeed']` `[S]` |
| Redirect `/feed/` to `/messaging/` or `/jobs/` | REDIRECT | `/feed/` now auto-redirects to `/feed/foryou/` `[S]` — intercept before it lands |
| Prefer the Network tab over For You | REDIRECT | `/feed/network/` is the nearest thing to a non-algorithmic shell `[S]` |
| Keep post permalinks working | — | `/feed/update/<id>` is path-separate, so shared posts stay readable with the feed dead `[S]` |
| Sort feed by Recent | LIMIT | `[N]` where still offered; chronological bounds the novelty supply |
| Disable feed infinite scroll | LIMIT | remove or stop the end-of-feed marker. Note `lkclean` does the inverse to *restart* scrolling — `margin-bottom: 8000px` pushes the end marker off-screen ([content.css](https://raw.githubusercontent.com/stefw/lkclean/main/public/content.css)) — confirming the marker is the control point |
| Cap posts per session | LIMIT | — |

### Feed items
| Control | Op | Note |
|---|---|---|
| Hide suggested / "promoted" posts | HIDE | — |
| Hide posts from people you don't follow | HIDE | removes algorithmic injection, keeps your network |
| Hide "X commented on this" reshares | HIDE | engagement-bait class of item |
| Hide celebratory posts (new job, anniversary) | HIDE | — |
| Hide polls | HIDE | — |
| Hide video posts / disable autoplay | DISABLE | `[N]` |
| Hide post images / blur them | DEGRADE | `[M]` |
| Collapse long posts (no "see more") | HIDE | "see more" is a manufactured curiosity gap `[M]` |

### Sidebars and modules
| Control | Op | Note |
|---|---|---|
| Hide the news sidebar | HIDE | `#feed-news-module`, `div:has(> div > div[data-view-name="news-module"])` `[S]` |
| Hide "People you may know" | HIDE | — |
| Hide "Add to your feed" | HIDE | — |
| Hide premium upsell modules | HIDE | — |
| Hide the "My Network" invitation grid | HIDE | — |

### Signals — the high-value group on LinkedIn
| Control | Op | Note |
|---|---|---|
| Hide the notification badge | HIDE | `[M]` |
| Hide "N people viewed your profile" | UNCOUNT | `[M]` `[U]` status-loaded signal |
| Hide post impression counts | UNCOUNT | `[M]` `[U]` |
| Hide reaction and comment counts | UNCOUNT | `[M]` `[U]` |
| Hide follower / connection counts | UNCOUNT | `[M]` `[U]` |
| Hide "Your profile strength" / completion nudges | HIDE | progress-bar pressure |
| Hide message read receipts and typing indicators | UNCOUNT | removes reciprocity pressure `[U]` |

LinkedIn's numbers read as professional standing rather than popularity, so I would expect `UNCOUNT` to outperform `HIDE` here — a prediction from reward-learning theory ([10.1038/s41467-020-19607-x](https://doi.org/10.1038/s41467-020-19607-x)), not a finding.

---

## 4. Instagram — 26 controls

Two caveats first, both from doc 06 §4. The **web is the minority client** for most people, so this catalogue reaches less of the behaviour than the other three. And the `REDIRECT` operator is unavailable until someone verifies whether a `/reel/<id>` permalink terminates or keeps scrolling — if it terminates, forcing that path is Instagram's best single control and belongs at the top of this list.

### Entry and landing
| Control | Op | Note |
|---|---|---|
| Hide the main feed | HIDE | `main > :nth-child(1) > div[style]` `[S]` |
| **Remove "Suggested for you"** | **LIMIT** | `div:has(> div > a[href="/explore/people/"])` `[S]`. This is the control that matters: the followed feed *already terminates*, and the suggested block is what converts it into an unbounded one. Removing it restores a terminus rather than merely decluttering |
| Hide the Stories tray | HIDE | `section > main div.xw7yly9 > div.xmnaoh6` `[S]` |
| Hide the Explore tab | HIDE | — |
| Hide Explore page suggestions | HIDE | `main div:has(> div > div > a[href^="/p/"])` on `/explore/` `[S]` |
| Hide the Reels tab | HIDE | the primary capture surface |
| Prefer the Following / Favourites feed | REDIRECT | documented on mobile; **web parity unverified** — check before relying on it |
| Redirect home to Direct Messages | REDIRECT | DMs are the utility; the feed is the capture |

### Reels and video
| Control | Op | Note |
|---|---|---|
| Disable Reels scrolling | DISABLE | event-level block, as with Shorts |
| Disable video autoplay in feed | DISABLE | — |
| Disable Stories auto-advance | DISABLE | auto-advance crosses *between accounts* — a zero-action continuation with no natural end `[M]` |
| Hide Reels in the feed | HIDE | — |
| Hide Reels in Explore | HIDE | — |

### Feed items
| Control | Op | Note |
|---|---|---|
| Hide post images / blur them | DEGRADE | `[M]` |
| Grayscale media | DEGRADE | `[M]` |
| Hide captions ("more" expanders) | HIDE | curiosity gap `[M]` |
| Hide comments on posts | HIDE | `[M]` |
| Hide suggested accounts inline | HIDE | — |
| Hide ads / sponsored posts | HIDE | — |

### Signals
| Control | Op | Note |
|---|---|---|
| Hide like counts | UNCOUNT | `[N]` Instagram ships this natively — use the native one `[M]` |
| Hide follower / following counts | UNCOUNT | `[M]` `[U]` |
| Hide view counts on Reels | UNCOUNT | `[M]` `[U]` |
| Hide the activity badge | HIDE | `[M]` |
| Hide "seen by" / read receipts | UNCOUNT | reciprocity pressure `[U]` |
| Hide online-status dots | UNCOUNT | `[U]` |
| Hide story view counts | UNCOUNT | `[M]` `[U]` |

---

## 5. The shared session layer

These are app-independent and belong once, not per app — UnTrap's architecture puts them all behind a single page-load gate with fixed precedence, which is the right shape because friction only works if it fires where the automatic action would ([10.1145/2851581.2892410](https://doi.org/10.1145/2851581.2892410)).

**The line this layer draws: friction, never denial.** A control here may cost you time, a keystroke or a moment's thought, but it must always let you through. That rules out a whole family UnTrap ships, and the exclusion is a product decision, not an oversight — see below.

| Control | What it does | Default |
|---|---|---|
| Opening delay | countdown before the app loads; always opens at the end of it | **off** |
| Entry confirmation | type a phrase to go on, optionally your own sentence rather than a stock warning | **off** |
| Presets | named configurations, switchable in one click | on |
| Preset scheduling | different configurations by time of day — changes *what* the app offers, not *whether* it opens | on |
| Settings lock | password or phrase on changes, with a recovery delay. **The only control that makes undoing cost more than doing** `[M]` | off |
| Cross-app total-time logging | the missing piece in every tool surveyed — without it you cannot see substitution `[M]` | on |

Both pass-through gates ship **off**. Nothing in this layer fires until it is deliberately switched on, and no preset in §6 turns them on.

**Deliberately excluded**, despite UnTrap shipping all four: per-app temporary block, scheduled block, session duration cap, inter-session cooldown. Each one *refuses* entry rather than charging for it. They are the best-evidenced family in the literature (§5.3 of [02-literature-review.md](02-literature-review.md)), so excluding them costs something real — but a tool whose thesis is that path length is the lever has no business locking the door, and a refusal is the thing a motivated user routes around first.

The logging row is the one gap worth closing if you build anything here. Every tool reviewed measures nothing, and the clearest null result in this literature is a single-app limit whose only effect was moving the behaviour elsewhere ([10.1371/journal.pone.0272416](https://doi.org/10.1371/journal.pone.0272416)). Controls scoped per app, measurement scoped across apps.

---

## 6. Starting presets

For people who want a configuration rather than a menu. Each is a starting point to adjust, not a recommendation to adopt whole.

### Light — remove what you never asked for
Keeps every surface you navigate to deliberately.

- **YouTube:** hide all Shorts · redirect Shorts to normal player · hide end-screen suggestions · hide notification badge
- **Reddit:** force `old.reddit.com` · disable media autoplay · hide games drawer and recently-viewed
- **LinkedIn:** hide news sidebar · hide "People you may know" · hide notification badge
- **Instagram:** remove "Suggested for you" · hide Explore suggestions · native hide-like-counts

### Standard — close the zero-action paths
Light, plus everything that continues without you.

- **YouTube:** + disable autoplay · hide related sidebar · disable home and search infinite scroll · cap feed rows · land on `/feed/subscriptions`
- **Reddit:** + hide home feed, `r/popular`, `r/all` · collapse comments by default · hide post scores
- **LinkedIn:** + hide the main feed entirely · land on `/messaging/` · hide profile-view and impression counts
- **Instagram:** + hide Stories tray · hide Reels tab · disable Stories auto-advance · disable autoplay

### Strict — deliberate access only
Standard, plus signal removal and a session layer.

- **YouTube:** + hide thumbnails or blur them · hide comments · hide all counts · optionally history off
- **Reddit:** + hide subreddit feeds (named-subreddit navigation only) · hide all scores and karma · cap comment depth
- **LinkedIn:** + hide all counts and read receipts · blur post images
- **Instagram:** + blur or hide media · hide comments · hide all counts and read receipts
- **All four:** settings lock with a recovery delay

No preset enables the opening delay or entry confirmation. Both stay off until you ask for them, including in Strict — a gate at the door is a different kind of decision from changing what a screen offers, and it is not one a preset should make for you.

---

## Appendix: sourcing and honesty notes

Selectors tagged `[S]` come from the News Feed Eradicator sitelist at pinned commit [`49c9b89`](https://github.com/jordwest/news-feed-eradicator/tree/49c9b898c60fd683a064a558585c5e3fc0d09af7/src/sitelist) (Instagram, LinkedIn, Reddit, YouTube), the LinkedIn end-of-feed technique from [`stefw/lkclean`](https://raw.githubusercontent.com/stefw/lkclean/main/public/content.css), and the YouTube Shorts composite and redirect from the shipped UnTrap v12.4 package ([xpi](https://addons.mozilla.org/firefox/downloads/file/5163656/untrap_for_youtube-12.4.xpi), capability `youtube.shorts.hide_everywhere`, `content/js/Dynamic/dynamicShortsPage.js:23–25`). uBlock Origin's annoyance lists were checked and carry almost nothing for these four surfaces (2 LinkedIn and 8 Instagram matches, mostly comment URLs), so they are not used as a source.

Controls without `[S]` are specified by surface and operator only. Their surfaces are ones I can describe from the products' documented structure and the operator grammar; **no selector is given because I did not verify one, and inventing CSS would be fabrication.** Controls tagged `[U]` have no empirical test behind them anywhere in the literature surveyed — `UNCOUNT` in particular is theory-led throughout (doc 03 §5.3). `[N]` marks a native platform setting, which should be preferred over a selector wherever it exists and does not cost you the task (doc 06 §5).

Control counts (36 / 31 / 27 / 26, total 120) are a deliberate fraction of UnTrap's 338. Doc 05 §1 found that 286 of those 338 are one operator applied exhaustively across surfaces, and that the three rarest operators carry most of the leverage. These lists keep the leverage and drop the long tail.
