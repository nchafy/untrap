(() => {
  const o = {nodes: document.querySelectorAll("*").length, url: location.href,
             w: window.innerWidth, h: window.innerHeight};
  const m = document.querySelector("main");
  // right column candidates INSIDE main
  o.rightInMain = [];
  if (m) {
    for (const e of m.querySelectorAll("div,section")) {
      const r = e.getBoundingClientRect();
      if (r.width > 200 && r.width < 700 && r.height > 150 && r.x > 900 && !e.closest("article")) {
        o.rightInMain.push({x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
          role: e.getAttribute("role"),
          hrefs: [...e.querySelectorAll("a[href]")].map(a => a.getAttribute("href")).slice(0, 10),
          depth: (() => { let d = 0, p = e; while (p && p !== m) { d++; p = p.parentElement; } return d; })(),
          text: (e.textContent || "").trim().slice(0, 80)});
      }
    }
    o.rightInMain = o.rightInMain.slice(0, 14);
  }
  // selector probes, counted
  const S = {
    "feed_container_mainFirstDiv": "main > div",
    "story_tray": "div[data-pagelet='story_tray']",
    "story_tray_in_main": "main div[data-pagelet='story_tray']",
    "story_tray_sibling_feed": "div[data-pagelet='story_tray'] ~ div",
    "post": "main article",
    "post_suggested_has_span": "main article:has(span:not(:has(*)))",
    "post_with_followbtn": "main article:has(div[role='button'] div[dir='auto'])",
    "action_row": "main article section:has(svg[aria-label='Like'],svg[aria-label='Unlike'])",
    "action_row_strict": "main article div[role='button']:has(> div > svg[aria-label='Like'])",
    "svg_share": "main svg[aria-label='Share']",
    "svg_repost": "main svg[aria-label='Repost']",
    "svg_verified": "main svg[aria-label='Verified']",
    "author_row_a": "main article a[href^='/'][href$='/']:not([href*='/p/']):not([href*='/explore/']):not([href*='/reels/'])",
    "author_time": "main article time[datetime]",
    "caption_block": "main article div[dir='auto']",
    "caption_span": "main article span[dir='auto']",
    "loader": "main [data-visualcompletion='loading-state']",
    "loader_svg": "main svg[aria-label='Loading...']",
    "loader_progressbar": "main [role='progressbar']",
    "footer_nav": "main nav",
    "footer_nav_any": "nav",
    "sidebar_footer_links": "main nav a[href='/legal/privacy/']",
    "sidenav_home": "a[href='/'][role='link']",
    "sidenav_any": "div[role='button'] svg[aria-label='Home']",
    "explore_people_link": "a[href='/explore/people/']",
  };
  o.sel = {};
  for (const k in S) {
    try {
      const els = document.querySelectorAll(S[k]);
      let v = 0; for (const e of els) if (e.getClientRects().length) v++;
      o.sel[k] = {sel: S[k], n: els.length, v};
    } catch (e) { o.sel[k] = {sel: S[k], err: String(e).slice(0, 60)}; }
  }
  // text hunts
  const hunt = (re) => {
    const out = [];
    for (const e of document.querySelectorAll("div,span,a,button,h1,h2,h3,textarea,[role='textbox']")) {
      const t = (e.textContent || "").trim();
      const ph = e.getAttribute("aria-placeholder") || e.getAttribute("placeholder") || "";
      if ((t && t.length < 60 && re.test(t)) || (ph && re.test(ph))) {
        if (e.children.length > 1) continue;
        out.push({tag: e.tagName.toLowerCase(), role: e.getAttribute("role"), aria: e.getAttribute("aria-label"),
                  ph, text: t.slice(0, 50), inArt: !!e.closest("article"),
                  parent: e.parentElement && e.parentElement.tagName.toLowerCase()});
      }
    }
    return out.slice(0, 10);
  };
  o.addComment = hunt(/add a comment/i);
  o.suggestedLabel = hunt(/^suggested/i);
  o.seenAll = hunt(/seen all|caught up|new posts/i);
  o.suggestedForYouHeader = hunt(/^suggested for you$/i);
  // article classification by the in-header "Suggested for you" span
  const arts = [...document.querySelectorAll("main article")];
  o.artCount = arts.length;
  o.artSuggested = arts.filter(a => /Suggested for you/.test(a.textContent || "")).length;
  o.permalinks = arts.map(a => { const x = a.querySelector("a[href*='/p/'],a[href*='/reel/']"); return x ? x.getAttribute("href") : null; });
  return JSON.stringify(o);
})()
