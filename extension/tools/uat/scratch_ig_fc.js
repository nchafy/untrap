(() => {
  const c = document.querySelectorAll("main div:has(> article)");
  const o = {url: location.href, nodes: document.querySelectorAll("*").length,
             containers: c.length, arts: document.querySelectorAll("main article").length};
  o.each = [...c].map(e => ({
    arts: e.querySelectorAll(":scope > article").length,
    children: e.children.length,
    childTags: [...new Set([...e.children].map(x => x.tagName.toLowerCase()))],
    attrs: [...e.attributes].map(x => x.name),
    style: e.getAttribute("style"),
    hasH3: e.querySelectorAll("h3").length,
    depthInMain: (() => { let d = 0, p = e, m = document.querySelector("main"); while (p && p !== m) { d++; p = p.parentElement; } return d; })(),
    rect: (r => ({x: Math.round(r.x), w: Math.round(r.width), h: Math.round(r.height)}))(e.getBoundingClientRect())}));
  o.trayBeforeFeed = (() => {
    const t = document.querySelector("div[data-pagelet='story_tray']");
    const f = c[0];
    if (!t || !f) return null;
    return !!(t.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING);
  })();
  o.loaderAfterFeed = (() => {
    const l = document.querySelector("main [data-visualcompletion='loading-state']");
    const f = c[0];
    if (!l || !f) return null;
    return {afterFeed: !!(f.compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING),
            insideFeed: f.contains(l)};
  })();
  return JSON.stringify(o);
})()
