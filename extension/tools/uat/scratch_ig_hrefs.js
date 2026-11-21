(() => {
  const o = {url: location.href, nodes: document.querySelectorAll("*").length};
  const navish = [...document.querySelectorAll("a[href]")].map(a => a.getAttribute("href"));
  o.allHrefCounts = (() => { const c = {}; for (const h of navish) c[h] = (c[h] || 0) + 1; return c; })();
  // the left rail: the links that wrap the known svg labels
  o.railItems = [...document.querySelectorAll("svg[aria-label]")].map(s => {
    const a = s.closest("a[href]");
    return {label: s.getAttribute("aria-label"), href: a ? a.getAttribute("href") : null,
            role: a ? a.getAttribute("role") : null,
            inMain: !!s.closest("main")};
  }).filter(x => ["Home", "Explore", "Reels", "Messages", "Search", "Notifications", "New post", "Instagram", "Settings", "Also from Meta"].includes(x.label));
  o.exploreish = navish.filter(h => h && /explore|reels|direct|people/.test(h)).slice(0, 25);
  return JSON.stringify(o);
})()
