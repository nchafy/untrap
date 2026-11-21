(() => {
  const arts = [...document.querySelectorAll("main article")];
  const out = arts.map((a, i) => {
    const p = a.querySelector("a[href*='/p/'],a[href*='/reel/']");
    return {i, hasPermalink: !!p,
      text: (a.textContent || "").trim().slice(0, 120),
      imgs: a.querySelectorAll("img").length,
      vids: a.querySelectorAll("video").length,
      hrefs: [...new Set([...a.querySelectorAll("a[href]")].map(x => x.getAttribute("href")))].slice(0, 6),
      arias: [...new Set([...a.querySelectorAll("[aria-label]")].map(x => x.getAttribute("aria-label")))].slice(0, 10),
      rect: (r => ({y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height)}))(a.getBoundingClientRect()),
      attrs: [...a.attributes].map(x => x.name)};
  });
  return JSON.stringify({url: location.href, nodes: document.querySelectorAll("*").length,
    arts: arts.length, withPermalink: out.filter(x => x.hasPermalink).length,
    nonPost: out.filter(x => !x.hasPermalink)});
})()
