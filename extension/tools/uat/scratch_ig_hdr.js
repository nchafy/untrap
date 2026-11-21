(() => {
  const C = s => { try { const e = document.querySelectorAll(s); let v = 0; for (const x of e) if (x.getClientRects().length) v++; return e.length + "/" + v; } catch (err) { return "ERR"; } };
  const arts = [...document.querySelectorAll("main article")];
  const o = {url: location.href, nodes: document.querySelectorAll("*").length, arts: arts.length};
  o.perArticle = arts.map(a => {
    const first = a.querySelector("a[href]");
    const t = a.querySelector("time[datetime]");
    const imgs = [...a.querySelectorAll("img")].map(i => (i.getAttribute("alt") || "").slice(0, 45));
    // the row that contains the timestamp and sits above the media
    const row = t ? (() => { let e = t; for (let i = 0; i < 6 && e; i++) { if (e.querySelectorAll("a[href]").length >= 1 && e.getBoundingClientRect().height > 20) return e; e = e.parentElement; } return null; })() : null;
    return {firstHref: first ? first.getAttribute("href").split("?")[0] : null,
            firstRole: first ? first.getAttribute("role") : null,
            imgAlts: imgs.slice(0, 3),
            rowTag: row ? row.tagName.toLowerCase() : null,
            rowAttrs: row ? [...row.attributes].map(x => x.name) : null,
            rowH: row ? Math.round(row.getBoundingClientRect().height) : null,
            rowText: row ? (row.textContent || "").trim().slice(0, 50) : null,
            rowDepth: row ? (() => { let d = 0, e = row; while (e && e !== a) { d++; e = e.parentElement; } return d; })() : null};
  });
  o.sel = {
    author_first_a: C("main article a[href]:first-of-type"),
    author_time_parent_a: C("main article a[href]:has(time[datetime])"),
    time_anchor: C("main article time[datetime]"),
    header_el: C("main article header"),
    roleLink_in_art: C("main article a[role='link']"),
    avatar_img_alt: C("main article img[alt*='profile picture']"),
    avatar_canvas: C("main article canvas"),
    headerrow_by_time: C("main article div:has(> div > a[href] > span) "),
  };
  return JSON.stringify(o);
})()
