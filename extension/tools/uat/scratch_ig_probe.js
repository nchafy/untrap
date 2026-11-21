(() => {
  const S = {
    "main": "main",
    "main>div": "main > div",
    "article": "main article",
    "article_any": "article",
    "article_role_pres": "article[role='presentation']",
    "article_header": "main article header",
    "article_header_a": "main article header a[href]",
    "article_header_img": "main article header img",
    "author_link_roleLink": "main article header a[role='link'][href^='/']",
    "svg_like": "main svg[aria-label='Like']",
    "svg_unlike": "main svg[aria-label='Unlike']",
    "svg_comment": "main svg[aria-label='Comment']",
    "svg_share": "main svg[aria-label='Share Post']",
    "svg_save": "main svg[aria-label='Save']",
    "svg_more": "main svg[aria-label='More options']",
    "article_section": "main article section",
    "actionrow_section_has_like": "main article section:has(svg[aria-label='Like'],svg[aria-label='Unlike'])",
    "caption_h1": "main article h1",
    "caption_span_dir": "main article span[dir='auto']",
    "comment_textarea": "main article textarea",
    "comment_textarea_aria": "main textarea[aria-label]",
    "comment_form": "main article form",
    "comment_form_post": "form[method='POST']",
    "likes_link": "main article section a[href$='/liked_by/']",
    "likes_span_rolebutton": "main article section span[role='button']",
    "time_link": "main article a[href*='/p/'] time",
    "post_permalink": "main article a[href^='/p/']",
    "reel_permalink": "main article a[href^='/reel/']",
    "video": "main article video",
    "img_main": "main article img",
    "aside": "aside",
    "aside_any": "body aside",
    "explore_people": "a[href='/explore/people/']",
    "nav_explore": "a[href='/explore/']",
    "nav_reels": "a[href='/reels/']",
    "nav_dm": "a[href='/direct/inbox/']",
    "nav_home": "a[href='/']",
    "nav_role": "nav",
    "nav_div_role_nav": "div[role='navigation']",
    "stories_link": "a[href^='/stories/']",
    "stories_presentation": "main div[role='presentation']",
    "loading_svg": "svg[aria-label='Loading...']",
    "loading_state": "[data-visualcompletion='loading-state']",
    "progressbar": "[role='progressbar']",
    "dialog": "[role='dialog']",
    "footer_links": "footer a",
    "sponsored_hint": "main article a[href*='utm_source']",
  };
  const out = {};
  for (const k in S) {
    let n = 0, v = 0;
    try {
      const els = document.querySelectorAll(S[k]);
      n = els.length;
      for (const e of els) if (e.getClientRects().length) v++;
    } catch (err) { out[k] = {sel: S[k], err: String(err).slice(0, 80)}; continue; }
    out[k] = {sel: S[k], n, v};
  }
  // text-anchored probes
  const textHits = (needle, tags) => {
    const res = [];
    for (const el of document.querySelectorAll(tags)) {
      const t = (el.textContent || "").trim();
      if (t && t.length < 80 && t.toLowerCase().includes(needle)) {
        res.push({tag: el.tagName.toLowerCase(), role: el.getAttribute("role"),
                  text: t.slice(0, 60),
                  inMain: !!el.closest("main"), inArticle: !!el.closest("article"),
                  inAside: !!el.closest("aside"),
                  path: (() => { let p = [], e = el; for (let i = 0; i < 5 && e; i++) { p.push(e.tagName.toLowerCase()); e = e.parentElement; } return p.join("<"); })()});
      }
    }
    return res;
  };
  out._text_suggested = textHits("suggested for you", "span,div,h1,h2,h3,a");
  out._text_sponsored = textHits("sponsored", "span,div,a");
  out._text_followed = textHits("follow", "span,button,div[role='button']").slice(0, 6);
  out._nodes = document.querySelectorAll("*").length;
  out._url = location.href;
  out._scrollY = window.scrollY;
  out._docH = document.documentElement.scrollHeight;
  out._innerW = window.innerWidth;
  out._innerH = window.innerHeight;
  out._hidden = document.hidden;
  out._hasFocus = document.hasFocus();
  return JSON.stringify(out);
})()
