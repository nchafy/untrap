/* Injected into the page under test. Returns one measurement of the whole page
 * plus, per control, the state of the thing that control is supposed to change.
 *
 * Visibility is read from the rendered box, not from the stylesheet: the
 * extension injects `display:none` through two paths (a <style> element and
 * insertCSS at USER origin) and only the box tells you whether either landed.
 */
(function (specs) {
  const vis = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return false;
    return el.getClientRects().length > 0;
  };

  function countSel(selectors) {
    let total = 0, visible = 0;
    for (const s of selectors || []) {
      let els;
      try { els = document.querySelectorAll(s); } catch { continue; }
      for (const el of els) { total++; if (vis(el)) visible++; }
    }
    return { total, visible };
  }

  function countFiltered(selectors, want) {
    let total = 0, filtered = 0;
    for (const s of selectors || []) {
      let els;
      try { els = document.querySelectorAll(s); } catch { continue; }
      for (const el of els) {
        total++;
        const f = getComputedStyle(el).filter || "";
        if (want.every((w) => f.includes(w))) filtered++;
      }
    }
    return { total, filtered };
  }

  function mark(attr) {
    try { return document.querySelectorAll("[" + attr + "]").length; } catch { return -1; }
  }

  // Page-level guards. A control that empties the page is a failure even when
  // its own selector behaved. Element count rather than a per-element
  // visibility walk: the walk cost several seconds on a 5000-node feed and was
  // measured three times per control.
  let bodyVisible = 0;
  try { bodyVisible = document.body.querySelectorAll("*").length; } catch {}

  const out = {
    url: location.href,
    path: location.pathname,
    scrollY: window.scrollY,
    textLen: (document.body && document.body.innerText || "").length,
    bodyVisible,
    styleLen: (document.getElementById("uta-style") || {}).textContent
      ? document.getElementById("uta-style").textContent.length : 0,
    marks: {
      text: mark("data-uta-text-hidden"),
      region: mark("data-uta-region-hidden"),
      capped: mark("data-uta-capped"),
      pager: mark("data-uta-pager"),
      frozen: mark("data-uta-frozen"),
      relaxed: mark("data-uta-relaxed"),
    },
    controls: {},
  };

  for (const spec of specs) {
    const r = { id: spec.id, op: spec.op, kinds: spec.kinds };
    if (spec.selectors && spec.selectors.length) {
      r.sel = countSel(spec.selectors);
      if (spec.op === "DEGRADE") r.filt = countFiltered(spec.selectors, spec.want || []);
    }
    if (spec.kinds.includes("textHide")) {
      // How many containers currently carry this control's own mark.
      let n = 0;
      try { n = document.querySelectorAll('[data-uta-text-hidden="' + spec.id + '"]').length; } catch {}
      r.textMarked = n;
      // How many candidate containers exist at all, so a zero can be told apart
      // from "this surface is not on this page".
      let cand = 0;
      const all = [];
      for (const w of spec.within || []) {
        try {
          const els = document.querySelectorAll(w);
          cand += els.length;
          for (const el of els) all.push(el);
        } catch {}
      }
      r.textCandidates = cand;
      /* A candidate container is not a target. YouTube's guide renders a
       * varying number of sections and only one of them is headed "Explore";
       * on a load that rendered two sections and no Explore there is nothing
       * for this control to hide, which is a different thing from the control
       * failing to hide it. Counting containers whose text carries the phrase
       * separates the two, and without it a run reported a working control as
       * broken. */
      let bearing = 0;
      const phrases = (spec.phrases || []).map((x) => String(x).toLowerCase());
      const pats = [];
      for (const p of spec.patterns || []) {
        try { pats.push(new RegExp(p, "i")); } catch {}
      }
      // A pattern addresses a short element, not the whole container — the
      // same ceiling the engine uses, so "686M followers" is found and a
      // caption that merely contains a number is not.
      const shortHit = (el) => {
        let nodes;
        try { nodes = el.querySelectorAll("span, div, p, h1, h2, h3, h4, a, strong, b, button"); }
        catch { return false; }
        for (const n of [el, ...nodes]) {
          const t = (n.textContent || "").trim();
          if (!t || t.length > 48) continue;
          if (pats.some((re) => re.test(t))) return true;
        }
        return false;
      };
      for (const el of all) {
        const txt = ((el.innerText || el.textContent || "")).toLowerCase();
        if (phrases.some((ph) => txt.includes(ph)) || (pats.length && shortHit(el))) bearing++;
      }
      r.textBearing = (phrases.length || pats.length) ? bearing : -1;
    }
    if (spec.kinds.includes("ancestorHide")) {
      let n = 0;
      try { n = document.querySelectorAll('[data-uta-region-hidden="' + spec.id + '"]').length; } catch {}
      r.regionMarked = n;
    }
    if (spec.kinds.includes("pagination")) {
      let pager = 0, capped = 0, items = 0;
      try { pager = document.querySelectorAll('[data-uta-pager="' + spec.id + '"]').length; } catch {}
      try { capped = document.querySelectorAll('[data-uta-capped="' + spec.id + '"]').length; } catch {}
      for (const s of spec.items || []) {
        try { items += document.querySelectorAll(s).length; } catch {}
      }
      r.pager = pager; r.capped = capped; r.items = items;
    }
    if (spec.kinds.includes("blockScroll")) {
      r.frozen = out.marks.frozen;
    }
    out.controls[spec.id] = r;
  }
  return out;
})(SPECS_JSON);
