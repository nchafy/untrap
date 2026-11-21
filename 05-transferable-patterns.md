# What generalises: a portable grammar for de-escalating an attention interface

2026-11-02. Synthesis over [03-friction-mechanisms.md](03-friction-mechanisms.md) and [04-untrap-friction-audit.md](04-untrap-friction-audit.md).

---

## 1. The finding that makes this portable

UnTrap advertises 250+ features and ships 338 controls. Decomposing every `localOptionId` in `shared/options/bundle/core.json` into *operator* × *surface*:

- **14 operators**, applied across **18 surfaces**.
- One operator, `hide`, accounts for **286 of 338** controls and appears on **16 of the 18 surfaces**.
- The remaining 13 operators account for 52 controls between them.

So the product is not 338 ideas. It is **one idea applied exhaustively, plus a short tail of rarer operators that do the structurally interesting work.** The option count is a function of how many surfaces you enumerate, not of how many concepts you have.

That inverts where the effort goes. The operator vocabulary is small, stable, and portable to any app. The surface enumeration is per-app, unglamorous, and is the entire labour.

And note the inverse relationship between frequency and leverage:

| Operator | Count | Leverage |
|---|---|---|
| `redirect` | 3 | **Highest** — abolishes a capture format outright |
| `limit` / count caps | 3 | **High** — reimposes a unit boundary where none exists |
| `disable` | 9 | **High** — inverts a zero-action default |
| `hide` | 286 | Moderate per instance, high in aggregate — removes shortcuts |
| `grayscale` / `blur` / `opacity` / `flip` | 12 | Low-moderate — dulls a cue |
| `restyle` / `sort` / `auto-state` | 15 | Negligible for attention |

**The three most powerful operators are the three rarest.** If you were porting this to another app and could ship only six controls, you would pick from the top three rows, not the big one.

---

## 2. The six operators worth stealing

In leverage order, with the generic form and the mechanism each attacks.

### 1. REDIRECT — close the format, keep the content

*Generic form:* intercept navigation to the capture format and rewrite it to the non-capture format showing the same item.

UnTrap's instance: `/shorts/<id>` → `/watch?v=<id>` via `location.replace`, firing on any entry including typed URLs (`content/js/Dynamic/dynamicShortsPage.js:23–25`).

Why it is the best operator available: it does not make the content harder to get, it makes the *structure* unreachable. The swipe loop becomes impossible; the video stays one click away. Every objection of the form "but I need that content" dissolves, which is what keeps the intervention installed.

*Porting rule:* wherever a platform offers the same content in two shells — one with a terminus, one without — force the one with the terminus.

### 2. LIMIT — reimpose a unit

*Generic form:* cap the number of items, and kill the mechanism that fetches more.

UnTrap's instance is the sharper half of this. Rather than fighting scroll events, it hides `ytd-continuation-item-renderer` (`content/js/Dynamic/homeFeedBudget.js:16,194`) — the sentinel element YouTube's observer watches to decide it should fetch the next batch. Remove the sentinel and the fetch never fires. The feed hard-stops; no "load more" control is injected.

This attacks the mechanism with the clearest supporting evidence: whoever defines the consumption unit defines the stopping rule ([10.1111/j.1467-9280.2006.01738.x](https://doi.org/10.1111/j.1467-9280.2006.01738.x)).

*Porting rule:* almost every infinite feed on the web is implemented with an observed sentinel at the list's end. Find it and remove it — that is one selector per feed, and it is more robust than intercepting scroll.

### 3. DISABLE — turn a zero-action continuation into an action

*Generic form:* find every path where the next item arrives at zero user actions, and make it cost one.

Autoplay is the canonical case. Note from the audit that UnTrap puts all three autoplay controls behind the paywall, which leaves the only genuinely zero-action path open on the free tier — a reminder that this operator is where the leverage is, not an afterthought.

*Porting rule:* enumerate zero-action paths first. One of them is worth more than fifty `hide` toggles.

### 4. HIDE — remove the shortcut, not the content

*Generic form:* delete the entry point; leave the destination reachable by deliberate navigation.

This is the bulk operator. Its value is aggregate rather than per-instance: 228 of the 338 controls lengthen some path, and together they convert an interface where content arrives unrequested into one where it must be sought.

The conceptual correction worth carrying: hiding a surface is not censorship of content, it is removal of a shortcut. Shorts still exist at `/shorts`. What changed is that reaching them costs deliberate steps instead of zero.

*Porting rule:* for every element, ask "if I delete this, is the content still reachable?" If yes, you are adding friction, not removing capability — ship it. If no, you are deleting information, which is operator 6 and should be decided separately.

### 5. DEGRADE — keep the item, weaken the signal

*Generic form:* reduce the perceptual salience of the cue without removing the element.

Blur, grayscale, opacity, play-on-hover off. The mechanism is the curiosity gap: thumbnails are engineered information gaps ([10.1037/0033-2909.116.1.75](https://doi.org/10.1037/0033-2909.116.1.75)), and degradation attacks the gap signal before it is evaluated. Direct evidence is one small study on phone grayscale ([10.1080/03623319.2020.1737461](https://doi.org/10.1080/03623319.2020.1737461)).

*Porting rule:* use where you must keep the list functional but want to strip its pull — a search result page you need, an inbox, a product grid.

### 6. UNCOUNT — remove the reinforcer

*Generic form:* hide the number, keep the thing the number is attached to.

Like counts, view counts, subscriber counts, notification badges, vote totals. This is the one operator that is *not* friction: there is no alternative path to a like count, so hiding it deletes information rather than lengthening a path. Its mechanism is separate — removing the reinforcer in a reward-learning loop ([10.1038/s41467-020-19607-x](https://doi.org/10.1038/s41467-020-19607-x)).

*Porting rule:* applies anywhere a quantity is displayed about social response. Untested as an intervention anywhere, so treat as theory-led.

---

## 3. The derivation procedure

The reusable artifact. Six questions that generate the control list for any app, in the order of their leverage.

1. **Which format has no terminus, and is the same content available in one that does?** → REDIRECT. (Shorts/Reels/TikTok feed → single-video player; "Top stories" → article page.)
2. **Where does "more" cost zero actions?** → LIMIT. Find the continuation sentinel; cap the count.
3. **What continues without me?** → DISABLE. Autoplay, auto-advance, auto-refresh, auto-play-on-hover, auto-expand threads.
4. **What arrives unrequested?** → HIDE. Anything on a landing surface you did not ask for: feeds, "suggested", "you might like", trending, discover tabs, sidebar promos.
5. **Which displayed number is the reward?** → UNCOUNT.
6. **How many actions does it take to undo questions 1–5?** → If the answer is "one click," the configuration is unstable. Users loosen self-imposed settings gradually and sincerely while expecting to retighten them soon ([10.1145/3411764.3445695](https://doi.org/10.1145/3411764.3445695)).

Question 6 is the one most tools skip, including UnTrap's free tier.

---

## 4. Where it ports

| Target | REDIRECT | LIMIT | DISABLE | HIDE | UNCOUNT |
|---|---|---|---|---|---|
| **Instagram** | Reels → single post permalink | kill feed sentinel | autoplay video | Explore tab, Reels tab, Suggested posts, Stories tray | likes, follower counts |
| **TikTok** | For You → per-video page | — (feed is the product) | autoplay/loop | For You tab, leaving Following only | like/view counts |
| **X / Twitter** | — | timeline cap | auto-refresh, autoplay | For You tab, Trends, Who to follow | likes, reposts, view counts |
| **Reddit** | — | kill infinite sentinel; restore paginated `?count=&after=` | autoplay, auto-expand media | r/popular, r/all, Home feed, Best sort | upvote totals, karma |
| **LinkedIn** | — | feed cap | autoplay | feed entirely, "People you may know" | reactions, follower count, profile views |
| **Netflix / Prime** | — | row caps | **post-play / next-episode countdown** (the single highest-value toggle there) | the entire browse grid, leaving only My List and search | match % |
| **Spotify / YouTube Music** | — | — | autoplay continuation after a queue ends | Home, Discover Weekly surfacing | play counts |
| **News sites** | AMP/feed → article permalink | kill infinite article-append | auto-refresh | "Most read", "You may like", related-article rails | comment counts |
| **Email / Slack** | — | inbox page size | auto-refresh, previews | unread badges, channel activity dots, "Recent" sidebar | unread counts (per [10.1016/j.chb.2019.07.016](https://doi.org/10.1016/j.chb.2019.07.016) — batching beats streaming) |
| **E-commerce** | — | result-page caps | — | "Recommended for you", "Customers also bought", deal carousels | review counts, "N people viewing" |
| **AI chat apps** | — | — | auto-suggested follow-up prompts | suggested-prompt chips, model-switch nudges | usage/streak counters |

Two observations from filling that table in.

**Netflix is the easiest win on this list.** Its capture mechanism is almost entirely one zero-action default — the next-episode countdown — so a single DISABLE toggle does what 228 HIDE toggles do on YouTube.

**TikTok is the hardest.** There is no non-capture shell to redirect to and no "Following-only" equivalent that leaves a usable product. Where the capture format *is* the product, this grammar has nothing to offer short of blocking. That is a real boundary of the approach, not a gap in the tooling.

---

## 5. Two engineering lessons that transfer

**Beat the paint, or the shortcut was still offered.** UnTrap registers content scripts and 39 stylesheets at `run_at: document_start` (`manifest.json`). At `document_idle` the feed would render and then vanish, and a shortcut visible for 200 ms is a shortcut that fired. Any tool of this kind must suppress before first paint or it is doing degradation, not removal.

**Pick the operator that matches the implementation, not the symptom.** UnTrap kills the home feed's infinite scroll by removing the observed sentinel — one selector, upstream of the fetch. But for Shorts it has to `preventDefault` on `wheel` and `touchmove` (`DisableInfinityScrollShorts/disableInfinityScrollsShorts.js:14,64,71`), because that loop is not sentinel-driven. Same user-visible symptom, two different correct techniques. Diagnose the mechanism before choosing the intervention.

**The maintenance cost is the real tax, and there is an architectural answer.** 338 controls coupled to a third-party DOM break silently whenever the platform redesigns. UnTrap's response is to ship the option catalogue as a signed artifact that can be fetched at runtime from `https://untrap.app/api/v3/options`, with a local bundle as fallback (`shared/options/optionsBundleClient.js:19,50,61`). Selector and option definitions can be updated without a new extension release and without store review. Anyone building against someone else's markup should copy that split: **code in the package, selectors in a signed remote artifact.**

---

## 6. Four limits to carry with the grammar

1. **Substitution defeats single-target scope.** The cleanest null result in this literature is a platform-scoped limit whose only measurable effect was moving the behaviour to another app, leaving total device time and well-being unchanged ([10.1371/journal.pone.0272416](https://doi.org/10.1371/journal.pone.0272416)). Friction on YouTube redirects attention; it does not necessarily reduce it. A grammar applied to one app inherits this problem by construction.
2. **No measurement means no feedback.** UnTrap stores no usage data at all. You cannot observe your own settings decaying, and you cannot detect substitution. If you build with this grammar, logging *total* time across targets is worth more than any individual control.
3. **The web is the only reachable surface.** None of this touches native apps. A user who moves to the phone app has exited the intervention entirely.
4. **Friction on the legitimate task is the failure mode.** The reason per-element hiding works and blanket blocking does not is that search and subscriptions stay fully usable, so the tool never has to be switched off to get something done. The self-control-tool literature's recurring finding is short evaluations and frequent abandonment ([10.1145/3571810](https://doi.org/10.1145/3571810)). Every control you add should be checked against "does this tax the thing I actually came here to do?"

---

## 7. The one-paragraph version

Attention capture is implemented as path-length reduction, so de-escalation is path-length restoration, and it needs only six operators: redirect a terminus-free format to one that ends, cap the list and kill its continuation sentinel, disable every zero-action continuation, hide the shortcuts while leaving the content reachable, dull the cues you must keep, and remove the counters that act as reinforcers. Derive the control list by asking which format never ends, where "more" is free, what continues without you, what arrives unrequested, and which number is the reward — then make undoing all of it cost more than one click. The operators port to any feed-shaped product; the limits that port with them are substitution, native apps, and the absence of measurement.

---

## Appendix: method

The operator × surface decomposition was computed by regex over the 338 `localOptionId` values in `shared/options/bundle/core.json` from the unpacked v12.4 XPI ([untrap_for_youtube-12.4.xpi](https://addons.mozilla.org/firefox/downloads/file/5163656/untrap_for_youtube-12.4.xpi)), bucketing ids into 14 operator classes and 18 surface prefixes. The per-platform mappings in §4 are my inference from the grammar, not observed implementations — they name what the operator would target on each product, and no claim is made that any existing tool implements them. All DOIs were resolved against the Crossref REST API and matched on title, author and year.
