(() => {
  const S = {
    "feed_container": "main > div > div:has(> div > article)",
    "feed_container_alt": "main div:has(> div > article)",
    "feed_item_wrapper": "main div:has(> article)",
    "post": "main article",
    "post_header_row": "main article div:has(> div > a[href^='/'] > img)",
    "post_author_link": "main article a[href^='/'][role='link']:not([href*='/p/']):not([href*='/explore/']):not([href*='/reel'])",
    "post_author_avatar": "main article a[href^='/'] img[alt$=\"'s profile picture\"]",
    "post_time": "main article time[datetime]",
    "post_verified": "main article svg[aria-label='Verified']",
    "post_more": "main article svg[aria-label='More options']",
    "action_row": "main article section:has(svg[aria-label='Like'],svg[aria-label='Unlike'])",
    "action_like": "main article svg[aria-label='Like'], main article svg[aria-label='Unlike']",
    "action_comment": "main article svg[aria-label='Comment']",
    "action_share": "main article svg[aria-label='Share']",
    "action_repost": "main article svg[aria-label='Repost']",
    "action_save": "main article svg[aria-label='Save']",
    "likes_liked_by": "main article a[href$='/liked_by/']",
    "caption_span_dir": "main article span[dir='auto']",
    "caption_section_after_action": "main article section ~ div span[dir='auto']",
    "comment_textarea": "main article textarea",
    "comment_textbox_role": "main article [role='textbox']",
    "comment_contenteditable": "main article [contenteditable]",
    "comment_form": "main article form",
    "view_comments_link": "main article a[href*='/comments/']",
    "suggested_post": "main article:has(span[dir='auto'])",
    "suggested_header_h3": "main h3",
    "suggested_header_any_h3": "h3",
    "caught_up_block": "main div:has(> div > span)",
    "sidebar_module_existing_rule": "main div:has(> div > a[href='/explore/people/'])",
    "sidebar_module_rule_v2": "div:has(> div > div > a[href='/explore/people/'])",
    "sidebar_aside_rule": "aside:has(a[href='/explore/people/'])",
    "sidebar_see_all": "main a[href='/explore/people/']",
    "right_rail_footer_nav": "main nav",
    "right_rail_footer_privacy": "main nav a[href='/legal/privacy/']",
    "story_tray": "div[data-pagelet='story_tray']",
    "story_tray_items": "div[data-pagelet='story_tray'] img[alt$=\"'s profile picture\"]",
    "story_tray_rings": "div[data-pagelet='story_tray'] canvas",
    "loader": "main [data-visualcompletion='loading-state']",
    "loader_svg": "main svg[aria-label='Loading...']",
    "loader_progressbar": "main [role='progressbar']",
    "sidenav_home": "a[href='/'][role='link']",
    "sidenav_explore": "a[href='/explore/']",
    "sidenav_reels": "a[href='/reels/']",
    "sidenav_dm": "a[href='/direct/inbox/']",
    "sidenav_svg_home": "svg[aria-label='Home']",
    "sidenav_svg_notifications": "svg[aria-label='Notifications']",
    "video_in_post": "main article video",
    "muted_badge": "main article svg[aria-label='Audio is muted']",
  };
  const o = {url: location.href, nodes: document.querySelectorAll("*").length,
             y: Math.round(window.scrollY), h: Math.round(document.documentElement.scrollHeight),
             w: window.innerWidth, vh: window.innerHeight,
             hidden: document.hidden, focus: document.hasFocus(), sel: {}};
  for (const k in S) {
    try {
      const els = document.querySelectorAll(S[k]);
      let v = 0; for (const e of els) if (e.getClientRects().length) v++;
      o.sel[k] = {sel: S[k], n: els.length, v};
    } catch (e) { o.sel[k] = {sel: S[k], err: String(e).slice(0, 70)}; }
  }
  o.h3texts = [...document.querySelectorAll("h3")].map(e => (e.textContent || "").trim().slice(0, 40));
  o.artCount = document.querySelectorAll("main article").length;
  o.artSugg = [...document.querySelectorAll("main article")].filter(a => /Suggested for you/.test(a.textContent || "")).length;
  return JSON.stringify(o);
})()
