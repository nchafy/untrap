(() => {
  const o = {};
  o.nodes = document.querySelectorAll("*").length;
  o.url = location.href;
  o.pagelets = [...document.querySelectorAll("[data-pagelet]")].map(e => ({
    v: e.getAttribute("data-pagelet"), tag: e.tagName.toLowerCase(),
    inMain: !!e.closest("main"), rect: (r => ({x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height)}))(e.getBoundingClientRect()),
    arts: e.querySelectorAll("article").length, text: (e.textContent || "").trim().slice(0, 50)}));
  o.visualcompletion = [...new Set([...document.querySelectorAll("[data-visualcompletion]")].map(e => e.getAttribute("data-visualcompletion")))];
  o.ce = [...document.querySelectorAll("[contenteditable]")].map(e => ({tag: e.tagName.toLowerCase(), ph: e.getAttribute("aria-placeholder") || e.getAttribute("data-lexical-editor"), aria: e.getAttribute("aria-label"), inArt: !!e.closest("article")}));
  o.textareas = [...document.querySelectorAll("textarea")].map(e => ({aria: e.getAttribute("aria-label"), ph: e.placeholder, inArt: !!e.closest("article")}));
  o.forms = [...document.querySelectorAll("form")].map(e => ({m: e.getAttribute("method"), cls: !!e.className, inArt: !!e.closest("article"), aria: e.getAttribute("aria-label"), text: (e.textContent||"").trim().slice(0,40)}));
  // sidebar hunt: direct children of body-level layout that sit to the right of main
  const m = document.querySelector("main");
  const mr = m ? m.getBoundingClientRect() : null;
  o.mainRect = mr ? {x: Math.round(mr.x), w: Math.round(mr.width), h: Math.round(mr.height)} : null;
  o.rightOfMain = [];
  if (mr) {
    for (const e of document.querySelectorAll("div,section,aside")) {
      const r = e.getBoundingClientRect();
      if (r.width > 180 && r.height > 120 && r.x >= mr.x + mr.width - 40 && !e.closest("main") && !e.closest("nav")) {
        o.rightOfMain.push({tag: e.tagName.toLowerCase(), role: e.getAttribute("role"),
          x: Math.round(r.x), w: Math.round(r.width), h: Math.round(r.height),
          links: [...e.querySelectorAll("a[href]")].map(a => a.getAttribute("href")).slice(0, 8),
          text: (e.textContent || "").trim().slice(0, 70),
          parentTag: e.parentElement && e.parentElement.tagName.toLowerCase(),
          childIdx: e.parentElement ? [...e.parentElement.children].indexOf(e) : -1});
      }
    }
    o.rightOfMain = o.rightOfMain.slice(0, 12);
  }
  // nav / stories tray
  o.navLinks = [...document.querySelectorAll("nav a[href]")].map(a => a.getAttribute("href"));
  o.navRects = [...document.querySelectorAll("nav")].map(n => (r => ({x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height)}))(n.getBoundingClientRect()));
  // first list-ish horizontal scroller in main = stories tray candidate
  o.scrollers = [];
  for (const e of document.querySelectorAll("main div")) {
    if (e.scrollWidth > e.clientWidth + 50 && e.clientWidth > 300) {
      o.scrollers.push({w: e.clientWidth, sw: e.scrollWidth, role: e.getAttribute("role"),
        links: [...e.querySelectorAll("a[href]")].map(a => a.getAttribute("href")).slice(0, 6),
        imgAlts: [...e.querySelectorAll("img[alt]")].map(i => i.getAttribute("alt")).slice(0, 4),
        canvases: e.querySelectorAll("canvas").length,
        text: (e.textContent || "").trim().slice(0, 60)});
    }
  }
  o.scrollers = o.scrollers.slice(0, 6);
  // story ring canvas (ig draws the gradient ring in canvas)
  o.canvases = document.querySelectorAll("canvas").length;
  o.canvasesInMain = document.querySelectorAll("main canvas").length;
  // action-row arias page-wide
  o.svgArias = (() => { const c = {}; for (const s of document.querySelectorAll("svg[aria-label]")) { const k = s.getAttribute("aria-label"); c[k] = (c[k] || 0) + 1; } return c; })();
  o.progressbars = [...document.querySelectorAll("[role='progressbar']")].map(e => ({aria: e.getAttribute("aria-label"), inMain: !!e.closest("main"), lastInMain: (() => { const m2 = document.querySelector("main"); return m2 ? m2.contains(e) : false; })(), text: (e.textContent||'').slice(0,30)}));
  return JSON.stringify(o);
})()
