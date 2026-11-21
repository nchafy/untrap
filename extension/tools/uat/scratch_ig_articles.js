(() => {
  const arts = [...document.querySelectorAll("main article")];
  const rows = arts.map((a, i) => {
    const hdr = a.querySelector("header");
    const authorA = hdr && hdr.querySelector("a[href^='/']");
    const txt = (a.textContent || "");
    const btns = [...a.querySelectorAll("button,div[role='button'],span[role='button']")]
      .map(b => (b.textContent || "").trim()).filter(t => t && t.length < 24);
    // the label that sits above a suggested block, if any
    let labelAbove = null;
    let p = a;
    for (let up = 0; up < 6 && p; up++) {
      let s = p.previousElementSibling;
      while (s) {
        const t = (s.textContent || "").trim();
        if (t && t.length < 60) { labelAbove = t.slice(0, 50); break; }
        s = s.previousElementSibling;
      }
      if (labelAbove) break;
      p = p.parentElement;
    }
    return {
      i,
      author: authorA ? authorA.getAttribute("href") : null,
      hasFollowBtn: btns.some(t => /^follow$/i.test(t)),
      btns: btns.slice(0, 6),
      sponsored: /\bSponsored\b/.test(txt),
      suggestedWord: /Suggested for you/i.test(txt),
      permalink: (a.querySelector("a[href^='/p/'],a[href^='/reel/']") || {getAttribute: () => null}).getAttribute("href"),
      video: !!a.querySelector("video"),
      labelAbove,
      top: Math.round(a.getBoundingClientRect().top + window.scrollY),
    };
  });
  return JSON.stringify({
    url: location.href, nodes: document.querySelectorAll("*").length,
    articles: arts.length, scrollY: window.scrollY,
    docH: document.documentElement.scrollHeight, rows
  });
})()
