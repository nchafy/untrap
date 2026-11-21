(() => {
  const a = document.querySelectorAll("main article")[1] || document.querySelector("main article");
  if (!a) return JSON.stringify({err: "no article"});
  const desc = (e) => ({
    tag: e.tagName.toLowerCase(),
    role: e.getAttribute("role"),
    aria: e.getAttribute("aria-label"),
    href: e.getAttribute("href"),
    dir: e.getAttribute("dir"),
    type: e.getAttribute("type"),
    ce: e.getAttribute("contenteditable"),
    ph: e.getAttribute("placeholder") || e.getAttribute("aria-placeholder"),
    dvc: e.getAttribute("data-visualcompletion"),
    dataAttrs: [...e.attributes].map(x => x.name).filter(n => n.startsWith("data-")),
    text: (e.textContent || "").trim().slice(0, 40),
  });
  const walk = [];
  const rec = (e, d) => {
    if (d > 9) return;
    walk.push({d, ...desc(e)});
    for (const c of e.children) rec(c, d + 1);
  };
  rec(a, 0);
  return JSON.stringify({
    url: location.href,
    nodes: document.querySelectorAll("*").length,
    links: [...a.querySelectorAll("a[href]")].map(x => x.getAttribute("href")),
    roles: [...new Set([...a.querySelectorAll("[role]")].map(x => x.getAttribute("role")))],
    arias: [...new Set([...a.querySelectorAll("[aria-label]")].map(x => x.getAttribute("aria-label")))],
    dataAttrs: [...new Set([].concat(...[...a.querySelectorAll("*")].map(x => [...x.attributes].map(y => y.name).filter(n => n.startsWith("data-")))))],
    tags: [...new Set([...a.querySelectorAll("*")].map(x => x.tagName.toLowerCase()))],
    // page-wide, outside main
    pageDataAttrs: [...new Set([].concat(...[...document.querySelectorAll("*")].map(x => [...x.attributes].map(y => y.name).filter(n => n.startsWith("data-")))))],
    pageRoles: [...new Set([...document.querySelectorAll("[role]")].map(x => x.getAttribute("role")))],
    pageArias: [...new Set([...document.querySelectorAll("[aria-label]")].map(x => x.getAttribute("aria-label")))].slice(0, 80),
    walk: walk.slice(0, 70),
  });
})()
