/**
 * Selector capture. Paste this whole file into the DevTools console on the page
 * where a control is not working, then paste the output back.
 *
 * Why this exists: the rule packs ship selectors for surfaces whose element names
 * these sites change regularly. Guessing a replacement is a round trip each time;
 * this prints the actual element names in one.
 *
 * It only reads the DOM. It changes nothing and sends nothing anywhere.
 */
(() => {
  const chain = (el, depth = 6) => {
    const out = [];
    let node = el;
    while (node && node.nodeType === 1 && out.length < depth && node !== document.body) {
      const id = node.id ? `#${node.id}` : "";
      const cls = [...node.classList].slice(0, 2).map((c) => `.${c}`).join("");
      out.push(node.tagName.toLowerCase() + id + cls);
      node = node.parentElement;
    }
    return out.join("  <  ");
  };

  const sample = (label, nodes, limit = 3) => {
    const list = [...new Set(nodes)].filter(Boolean).slice(0, limit);
    console.log(`\n### ${label} — ${list.length ? list.length + " found" : "NOTHING FOUND"}`);
    list.forEach((n) => console.log("  " + chain(n)));
  };

  const byText = (re, within = document.body) =>
    [...within.querySelectorAll("*")]
      .filter((el) => el.children.length === 0 && re.test((el.textContent || "").trim()))
      .map((el) => el);

  console.log("=== UnTrap for All — selector capture ===");
  console.log("page:", location.href);
  console.log("ua:", navigator.userAgent);

  // Counts
  sample("VIEW COUNT (text like '1.2M views')", byText(/^\d[\d.,]*[KMB]?\s+views?$/i));
  sample("UPLOAD DATE / relative time", byText(/^\d+\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i));
  sample("LIKE COUNT (a number beside the like button)", byText(/^\d[\d.,]*[KMB]?$/).filter((el) => {
    const t = el.closest("[class*='like'], like-button-view-model, segmented-like-dislike-button-view-model");
    return !!t;
  }));
  sample("SUBSCRIBER COUNT", byText(/subscriber/i));

  // Shorts and Playables, anchored on their links
  sample("SHORTS tiles (anything linking to /shorts/)", [...document.querySelectorAll("a[href^='/shorts/']")].map((a) => a.closest("*")?.parentElement));
  sample("SHORTS tile wrappers", [...document.querySelectorAll("a[href^='/shorts/']")].map((a) => {
    let n = a;
    for (let i = 0; i < 5 && n.parentElement; i++) {
      n = n.parentElement;
      if (n.tagName.includes("-")) return n; // first custom element above the link
    }
    return n;
  }));
  sample("PLAYABLES", [...document.querySelectorAll("a[href^='/playables']")].map((a) => {
    let n = a;
    for (let i = 0; i < 6 && n.parentElement; i++) {
      n = n.parentElement;
      if (n.tagName.includes("-")) return n;
    }
    return n;
  }));

  // Feed structure
  sample("FEED ROW / ITEM wrappers", [
    ...document.querySelectorAll("ytd-rich-grid-row, ytd-rich-item-renderer, ytd-video-renderer, shreddit-post, .scaffold-finite-scroll, article"),
  ]);
  sample("INFINITE-SCROLL SENTINEL (the loader at the end)", [
    ...document.querySelectorAll("ytd-continuation-item-renderer, [class*='continuation'], [class*='spinner'], shreddit-infinite-scroll, .scaffold-finite-scroll__load-button"),
  ]);

  // Search suggestions: focus the box first, type a letter, then re-run for best results
  const box = document.querySelector("input[name='search_query'], input[role='combobox'], input[type='search']");
  sample("SEARCH BOX", [box]);
  sample("SEARCH SUGGESTION DROPDOWN", [
    ...document.querySelectorAll("#suggestion-container, [class*='uggestion'], [role='listbox'], ytd-searchbox-spt"),
  ]);
  console.log(
    "\nFor the suggestion dropdown: click the search box, type two letters so the list appears, then run this again."
  );
  console.log("\n=== end — copy everything above ===");
})();
