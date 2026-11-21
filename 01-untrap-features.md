# UnTrap for YouTube — current feature set

Scope: UnTrap for YouTube, version 12.4, as shipped on 2026-11-02. Author: Yevhen Tretiakov.
Vendor copy: [untrap.app](https://untrap.app/). Store listing: [addons.mozilla.org/en-US/firefox/addon/untrap-for-youtube](https://addons.mozilla.org/en-US/firefox/addon/untrap-for-youtube/).
Feature counts below were read out of the shipped extension package, not the marketing copy: [untrap_for_youtube-12.4.xpi](https://addons.mozilla.org/firefox/downloads/file/5163656/untrap_for_youtube-12.4.xpi), file `shared/options/bundle/core.json`.

Distribution: Chrome/Opera/Brave ([listing](https://chromewebstore.google.com/detail/untrap-for-youtube/enboaomnljigfhfjfoalacienlhjlfil)), Edge ([listing](https://microsoftedge.microsoft.com/addons/detail/untrap-for-youtube/ngnefladcohhmmibccafkdbcijjoppdo)), Firefox, Safari/iOS ([App Store](https://apps.apple.com/us/app/id1637438059)). It modifies the YouTube *website* only — desktop, mobile web, and embeds. It does not touch the native YouTube app.

Adoption, Firefox only: 23,362 average daily users, 3.53/5 from 216 ratings (query: `https://addons.mozilla.org/api/v5/addons/addon/untrap-for-youtube/`, retrieved 2026-11-02).

## 1. The element-hiding catalogue

338 distinct controls, rendered at 463 placements (desktop and mobile variants of the same control count separately), across 12 categories. Marketing says "200+" on the site and "250+" on the store; 338 is the number in the shipped bundle.

| Category | Controls (desktop+mobile placements) | What it governs |
|---|---|---|
| Home Page | 21 | Redirect home to a custom URL; hide the suggestion feed; disable infinite scroll; set feed rows/columns; hide Shorts row, watched videos, playlists/mixes, banners, feed ads |
| Left Navigation Bar | 61 | Hide the whole sidebar or auto-collapse it; hide Shorts/Subscriptions/Explore/Trending/Library/Premium buttons individually; grayscale subscription avatars; hide notification dots |
| Header | 26 | Hide header, search bar, search suggestions, previous searches, voice search, notifications bell and count, Create/Upload buttons; recolour or grayscale the logo |
| Video Page | 128 | Hide related videos, live chat, comments (26 comment-level controls), end-screen suggestions, like/dislike/share/save/subscribe buttons, player chrome, view and like counts, description blocks; disable autoplay; auto theater mode; grayscale the video |
| Video Item (thumbnails) | 45 | Hide, blur, grayscale, flip, or replace thumbnails; set thumbnail opacity; disable play-on-hover; hide duration, views, channel name, badges |
| Search Page | 21 | Hide Shorts/channels/playlists/mixes/watched results, "People also search for", promoted results; disable infinite scroll; force a sort order |
| Subscriptions Page | 12 | Hide Shorts, watched, upcoming, live; hide or grayscale the subscription list |
| Channel Page | 70 | Hide banner, avatar, subscriber and video counts, Subscribe/Join buttons, tab bar entries, and home-tab sections; set the landing tab |
| Shorts Page | 32 | Redirect Shorts to the normal player; disable swipe scrolling; hide likes, comments, share, subscribe |
| Library Page | 22 | Hide account info, history, playlists, watch-later, liked videos |
| Embed Videos | 19 | Hide end-screen suggestions, recommendations-on-pause, title, watermark, "Watch on YouTube" |
| Decoration | 6 | Custom font, base colour, background colour |

The design centre of gravity is clear: strip recommendation surfaces, remove social-feedback counters, kill infinite scroll and autoplay, and degrade thumbnails. Section 5 of the literature review maps each of these to the mechanism it targets.

## 2. Beyond hiding: the behavioural tools

- **Content filters.** Four rule sets — videos, channels, comments, community posts — matched by keyword, channel ID, or regex.
- **Presets** (internally "environments"). Named configuration snapshots applied in one click.
- **Preset scheduling.** Switch presets automatically at set times of day.
- **Scheduled block.** Block YouTube entirely on a recurring schedule.
- **Temporary block.** Block YouTube for a fixed duration, on demand.
- **Session duration limits.** Cap time per visit.
- **Opening delay.** Insert a waiting timer before YouTube or the extension opens.
- **Entry confirmation.** Prompt for a typed confirmation before YouTube loads.
- **Settings protection.** Password-gate changes to UnTrap's own settings; the passphrase is stored on-device and never synced. Paired with bypass prevention.
- **Hotkeys.** Keyboard shortcuts for individual features.
- **Import/export** of settings, plus cross-device sync.

## 3. AI video summaries

Key-insight bullets, timestamped topic navigation, an improved transcript, and a top-comments digest; 40+ languages per the store listing. This is server-side: the extension calls `https://untrap.app/api/v2/untrap/summarize/{insight,timestamp,transcript,comments,jobs,limits}` (strings in `background/` of the 12.4 package). Transcript content therefore leaves the device. Everything else in §1 and §2 is local DOM and storage work.

Permissions requested are narrow: `storage`, `activeTab`, `management`, `alarms`, `scripting`, with host access limited to `www.youtube.com` and `m.youtube.com` (`manifest.json`, v12.4).

## 4. Free versus Pro — what the code actually enforces

The store description claims "all distraction-blocking, customization, and 250+ other features remain free" ([AMO listing](https://addons.mozilla.org/en-US/firefox/addon/untrap-for-youtube/)). The shipped 12.4 build does not match that claim. `shared/plus/plusAccessPolicy.js` defines a free allowlist, and `background/plus/plusAccessGate.js:125` refuses any activation of an option outside it:

- **Free:** 46 allowlisted "recommended" controls (hide home suggestions, disable infinite scroll, hide/blur thumbnails, hide all Shorts, redirect Shorts to the normal player, hide comments, hide related videos, hide live chat, hide end-screen suggestions, hide search suggestions, hide the notifications bell, hide sidebar Shorts/Subscriptions/Explore sections, hide Shorts in search/subscriptions/channel tabs, and similar), plus the summarize button, plus a bundled "hide all ads" toggle covering 8 ad options.
- **Pro:** the remaining ~283 controls (338 bindings, less 46 allowlisted, less the summarize toggle, less the 8 reachable through the free ads bundle), presets beyond the first (`limits.presets = 1`), content filter rules beyond 10 total across all four rule sets (`limits.contentFilterRules = 10`), scheduled block, preset scheduling, entry confirmation, opening delay, session durations, settings protection, the search-page option group, the global "tweaks" group (ad hiding, ad skipping, video quality, autoplay, native player), unlimited AI summaries (free tier is 3/day per the store listing), and cross-browser sync (`shared/plus/plusAccessContract.js`).

The site's own FAQ is the accurate description: "Pro adds the full set of YouTube controls, presets, content filters, video summaries, schedules and cross-browser sync" ([untrap.app](https://untrap.app/)).

Pricing is not published as static text. The purchase page loads Paddle and resolves a localised monthly or yearly price at runtime (`https://untrap.app/offer/` → `offer/js/localized-pricing.js`, `paddle-config.js`). Any specific figure would have to be read from the checkout in your own locale — this review does not assert one.

## 5. Practical read

The free tier already covers the four interventions with the strongest evidence behind them: no recommendation feed, no infinite scroll, no Shorts, no comments (see literature review §5). The paid tier mostly buys *commitment* features — schedules, delays, confirmation prompts, password-locked settings — which is the category the digital-self-control literature identifies as the one that survives contact with a motivated user (§5.3).
