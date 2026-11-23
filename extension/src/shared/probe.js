/**
 * The page probe: what each control would match on the page it is given.
 *
 * One definition, used by the Validate pane and by tools/cdp.py. It must stay
 * self-contained — the options page serialises it across to another tab, and the
 * CDP tool injects its source text — so it cannot reference the engine.
 */
/**
 * Runs inside the page, in the world the content script already loaded the
 * engine into. It calls the engine rather than restating its matching rules,
 * because a probe that reimplements them is a probe that can disagree with the
 * runtime it exists to check.
 *
 * It reports behavioural controls too. An earlier version only inspected
 * `selectors`, so every structural control read as "no selectors" and the tool
 * said nothing about the ones hardest to get right.
 *
 * `enabled` is the app's on/off map. Without it a reader cannot tell "this
 * selector matches" from "you have this switched on", which is how a report
 * full of `works` lines accompanied a complaint that the sidebar and comments
 * were missing: the two controls hiding them were on, and the report had no
 * way to say so.
 */
function probe(pack, pathname, enabled) {
  const on = enabled || {};
  const applies = (c) =>
    !c.paths || c.paths.length === 0 ||
    c.paths.some((p) => { try { return new RegExp(p).test(pathname); } catch { return false; } });
  /* The probe holds no second copy of a matching rule: every one it needs is
   * the engine's, so the engine must be loaded beside this file. */
  const E = globalThis.UTAEngine;
  if (!E || typeof E.textHideTargets !== "function") {
    // Silent zeros here would read as a page full of dead selectors.
    return {
      error:
        "the engine is not loaded in this tab, so nothing could be measured. " +
        "Reload the page after installing or reloading the extension.",
      elements: document.getElementsByTagName("*").length,
      rows: [],
      env: {},
    };
  }
  const total = document.getElementsByTagName("*").length || 1;
  const sub = (el) => 1 + el.getElementsByTagName("*").length;
  const name = (el) =>
    el ? el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") +
      (el.classList.length ? "." + [...el.classList].slice(0, 2).join(".") : "") : "none";

  // What the page is actually built from. Answers the questions behind most
  // failures faster than any single control's result.
  const env = {};
  const probeList = (pack.probes && pack.probes.length)
    ? pack.probes
    : ["main", "main article", "article", "main img", "nav", "aside"];
  for (const probeSel of probeList) {
    try {
      env[probeSel] = document.querySelectorAll(probeSel).length;
    } catch {
      env[probeSel] = -1;
    }
  }

  // Sample attribute values the page actually uses, so a dead class generation
  // can be replaced by name rather than by guesswork.
  const samples = {};
  for (const attr of pack.sampleAttributes || []) {
    const seen = new Set();
    for (const el of document.querySelectorAll(`[${attr}]`)) {
      const v = el.getAttribute(attr);
      if (!v) continue;
      seen.add(v.length > 60 ? v.slice(0, 60) + "…" : v);
      if (seen.size >= 60) break;
    }
    samples[attr] = [...seen].sort();
  }

  /* A control that hides a region and one that paginates it cannot both be on:
   * the second has nothing left to paginate. Declared in the packs as
   * `conflictsWith`; surfaced here because this report is where the question
   * "why is my sidebar gone" actually gets asked. */
  const conflicts = [];
  /* The on/off question is the engine's, not this file's. A control can be on
   * because the reader ticked it and because it ships on with no tick at all,
   * and a report that only read the stored map called the stories row off
   * while it was drawing. */
  const byId = Object.fromEntries(pack.controls.map((c) => [c.id, c]));
  const live = (id) => E.isOn(byId[id], on);
  //: Which controls another on control has taken over, so a suppressed one is
  //: reported as switched off by its switch rather than as a dead selector.
  const suppressed = E.suppressedIds(pack, on, pathname);
  /* A suppressed control is not running, so it cannot be cancelling anything.
    * One click of Strict turns on hide_feed and hide_stories_tray, and the
    * stories row is on by default — which reported "Both of these are on and
    * cancel each other: Hide the feed + A stories row on the Following feed"
    * directly above that control's own row reading "switched off", for a row
    * that is never built and makes no request. */
  const running = (id) => live(id) && !suppressed.has(id);
  for (const c of pack.controls) {
    if (!running(c.id) || !Array.isArray(c.conflictsWith)) continue;
    for (const other of c.conflictsWith) {
      if (!running(other)) continue;
      const pair = [c.id, other].sort().join(" + ");
      if (!conflicts.some((x) => x.pair === pair)) {
        const o = pack.controls.find((x) => x.id === other);
        conflicts.push({ pair, labels: [c.label, o ? o.label : other] });
      }
    }
  }

  const rows = [];
  for (const c of pack.controls) {
    const base = { id: c.id, label: c.label, op: c.op, on: live(c.id) };
    if (!applies(c)) {
      rows.push({ ...base, state: "off-screen" });
      continue;
    }
    if (suppressed.has(c.id)) {
      rows.push({
        ...base,
        state: "suppressed",
        note: `switched off by ${
          pack.controls.filter((o) => (o.suppresses || []).includes(c.id) && live(o.id))
            .map((o) => o.label).join(", ") || "another control"
        }`,
      });
      continue;
    }

    /* A control whose surface is not on this page must not read as a dead
     * selector. `requires` names the surface — the main feed, the comment
     * tree — never the control's own target, which would make the check a
     * rubber stamp: an absent verdict then only means "nothing to measure
     * here", and a present surface still has to match. */
    if (c.requires) {
      let present = 0;
      try { present = document.querySelectorAll(c.requires).length; } catch { present = -1; }
      if (present === 0) {
        rows.push({ ...base, state: "absent", note: `no ${c.requires} on this page` });
        continue;
      }
    }

    // Structural: climb from an anchor, or find a band above the first post.
    if (c.ancestorHide) {
      const a = c.ancestorHide;
      const scope = document.querySelector(a.root || "main") || document.body;
      let anchors = [];
      try { anchors = [...document.querySelectorAll(a.anchor || "\u0000")]; } catch {}
      let found = null;
      let how = "";
      let targetCount = 0;
      if (anchors.length) {
        /* The engine's climb, from every anchor, as the runtime does (src/content/apply.js hides a
         * target per anchor). An earlier copy of the climb lived here and
         * diverged twice: it stopped one level higher than the engine and did
         * not require `stopIfContains`, reporting a control that hides nothing
         * as working over 61% of the page. Then it climbed only from
         * `anchors[0]`, which reports a working control dead whenever that one
         * anchor's climb aborts — Instagram's stories tray has one anchor per
         * story. */
        const targets = [];
        for (const a0 of anchors) {
          const t = E.ancestorToHide(a0, a.stopIfContains, a.maxDepth, scope);
          if (t && !targets.includes(t)) targets.push(t);
        }
        found = targets[0] || null;
        how = targets.length
          ? `climbed from ${anchors.length} anchor(s) -> ${targets.length} target(s)`
          : a.stopIfContains
            ? `climb found no qualifying ancestor from ${anchors.length} anchor(s)`
            : "no stopIfContains declared, so the climb cannot start";
        targetCount = targets.length;
      } else if (a.region) {
        const stop = a.region.before || "article";
        const first = scope.querySelector(stop);
        if (first) {
          const hits = [];
          for (const el of scope.querySelectorAll("*")) {
            if (!(first.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING)) continue;
            let holds = false, n = 0;
            try {
              holds = el.matches(stop) || !!el.querySelector(stop);
              n = el.querySelectorAll(a.region.contains || "img, canvas").length;
            } catch { continue; }
            if (holds || n < (a.region.minCount ?? 3)) continue;
            hits.push(el);
          }
          found = hits.find((el) => !hits.some((o) => o !== el && o.contains(el))) || hits[0] || null;
          how = `region above ${stop}, ${hits.length} candidate(s)`;
        } else {
          how = `no ${stop} element on this page`;
        }
      } else {
        how = `no anchor matched: ${a.anchor}`;
      }
      rows.push({
        ...base,
        state: found ? "works" : "no-match",
        // The runtime hides one target per anchor, so report that count.
        hits: targetCount || (found ? 1 : 0),
        share: found ? sub(found) / total : 0,
        note: `${how}${found ? " -> " + name(found) : ""}`,
      });
      continue;
    }

    // Divider cut: report whether the heading was found, and if not, show the
    // short strings that are there — the real wording is what I need to see.
    if (c.labelCut) {
      const lc = c.labelCut;
      const scope = document.querySelector(lc.scope || "main") || document.body;
      const maxLabel = lc.maxLabelChars || 48;
      const phrases = (lc.contains || []).map((x) => String(x).toLowerCase());
      let label = null;
      const shorts = [];
      for (const node of scope.querySelectorAll("span, div, p, h1, h2, h3, h4, strong, b")) {
        const txt = (node.textContent || "").trim();
        if (!txt || txt.length > maxLabel) continue;
        if (shorts.length < 25 && !shorts.includes(txt)) shorts.push(txt);
        const low = txt.toLowerCase();
        if (!label && phrases.some((ph) => low === ph || low.startsWith(ph) || low.endsWith(ph))) {
          label = node;
        }
      }
      let cut = 0;
      if (label) {
        let items = [];
        try { items = [...scope.querySelectorAll(lc.item)]; } catch {}
        cut = items.filter(
          (el) =>
            el === label ||
            (!el.contains(label) &&
              (label.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
        ).length;
      }
      rows.push({
        ...base,
        state: label ? "works" : "no-match",
        hits: cut,
        share: 0,
        note: label
          ? `divider found, ${cut} item(s) cut after it`
          : `no divider matched. short strings present: ${shorts.slice(0, 25).join(" | ")}`,
      });
      continue;
    }

    /* The additive row. The question here is not "does a selector match" but
     * "was the request answered, and is the row on the page" — and those come
     * apart: a row absent because the tray was empty, because the response
     * changed shape, and because the behaviour never ran all look identical
     * from the DOM. The behaviour stamps its own decision for that reason. */
    if (c.storiesRow) {
      const nodes = document.querySelectorAll(`[data-uta-stories="${c.id}"]`);
      const names = nodes.length ? nodes[0].querySelectorAll("[data-uta-story]").length : 0;
      const unseen = nodes.length
        ? nodes[0].querySelectorAll('[data-uta-story="unseen"]').length
        : 0;
      let stamped = null;
      try {
        stamped = JSON.parse(
          document.documentElement.getAttribute("data-uta-stories-state") || "null"
        );
      } catch {}
      const st = stamped && stamped[c.id];
      /* Asked of the engine rather than read off the page. The behaviour no
       * longer stamps a row that is off this view — an attribute naming the
       * extension on a feed where it does nothing — so "off-feed" has to be
       * derived from the same rule the behaviour gates on, or a row that is
       * simply on the wrong feed reads as one whose behaviour never ran. */
      const offFeed = !E.queryMatches(location.search, c.storiesRow.query);
      const notes = [
        nodes.length ? `row present, ${names} name(s), ${unseen} unseen` : "no row",
        offFeed
          ? `off this view — needs ?${c.storiesRow.query}`
          : st
            ? `state ${st.state}${st.reason ? " — " + st.reason : ""}`
            : "the row behaviour never ran on this page",
        `would request ${c.storiesRow.endpoint}`,
      ];
      rows.push({
        ...base,
        state: nodes.length ? "works" : offFeed ? "off-screen" : st ? "absent" : "no-match",
        hits: names,
        share: 0,
        note: notes.join("; "),
      });
      continue;
    }

    if (c.pagination) {
      let n = 0;
      // outermost(), as the runtime caps on: `item` lists several generations
      // of a name, and counting raw matches double-counted (20 comments read as
      // 40), so the reported number was not the one the cap acts on.
      try {
        n = E.outermost(document.querySelectorAll(c.pagination.item)).length;
      } catch {}

      /* The item count alone cannot say why a surface is empty. Two states
       * separate "the extension sealed the loader" from "the site never sent
       * anything": whether the loader element exists, and whether it is
       * hidden. Reported here because this report is the only view into a
       * browser running the extension — it cannot be loaded under remote
       * debugging, so a blank comment section could not be reproduced from
       * outside. */
      const pg = [];
      const loaderSel = Array.isArray(c.pagination.loader)
        ? c.pagination.loader.join(",")
        : c.pagination.loader;
      if (loaderSel) {
        let found = [];
        try { found = [...document.querySelectorAll(loaderSel)]; } catch {}
        if (!found.length) {
          pg.push("loader absent");
        } else {
          const shown = found.filter(
            (el) => getComputedStyle(el).display !== "none"
          ).length;
          pg.push(`loader ${found.length}, ${shown} visible`);
          if (n === 0 && shown === 0) {
            // The combination that means nothing can ever arrive.
            pg.push("EMPTY AND SEALED — nothing can load");
          }
        }
      }
      if (c.pagination.anchor) {
        let anchors = 0;
        try { anchors = document.querySelectorAll(c.pagination.anchor).length; } catch {}
        pg.push(`anchor ${anchors}`);
      }
      const buttons = document.querySelectorAll(`[data-uta-pager="${c.id}"]`).length;
      pg.push(buttons ? `button present` : "no button");

      /* The paginator's own decision, which it stamps on the document. Without
       * it, "140 items and no button" could mean the cap reached its page
       * ceiling or that the behaviour never ran, and those have opposite
       * fixes. */
      let stamped = null;
      try {
        stamped = JSON.parse(
          document.documentElement.getAttribute("data-uta-pager-state") || "null"
        );
      } catch {}
      if (!stamped) {
        pg.push("paginator never ran on this page");
      } else if (stamped[c.id]) {
        const st = stamped[c.id];
        pg.push(
          `page ${st.pages}/${st.maxPages}, showing ${st.visible} of ${st.items} ` +
            `(cap ${st.limit})` +
            (st.exhausted ? " — EXHAUSTED, no more pages" : "") +
            (st.usesFeedSetting ? " [feed setting]" : "")
        );
        /* A keyed cap whose key has stopped matching reads exactly like a cap
         * on a feed too short to reach it: every post shown, nothing marked,
         * `visible` equal to `items`. The ranked tally is the only thing that
         * tells them apart, and the cap on Instagram's feed is the one that
         * bounds it — the loader seal was measured to bound nothing. */
        if (st.ranked !== undefined) {
          pg.push(`ranked ${st.ranked} post(s), ${st.unkeyed} unnamed`);
          if (st.items > 0 && st.ranked === 0) {
            pg.push("KEY NAMES NOTHING — the cap cannot hold");
          }
        }
      } else {
        pg.push("paginator ran but did not reach this rule");
      }
      rows.push({ ...base, state: n ? "works" : "no-match", hits: n, share: 0,
        note: `${n} item(s); ${pg.join("; ")}` });
      continue;
    }

    if (c.textHide) {
      // Each declared rule is measured, and the row reports the total. A
      // control can carry more than one scope.
      const rules = E.textHideRules(c);
      let containers = 0, labelled = 0;
      const parts = [];
      for (const rule of rules) {
        let n = 0, hit = 0;
        try {
          const els = [...document.querySelectorAll(rule.within)];
          n = els.length;
          hit = E.textHideTargets(els, rule).length;
        } catch {}
        containers += n;
        labelled += hit;
        parts.push(`${rule.within}: ${n} container(s), ${hit} matched`);
      }
      /* Containers alone prove nothing: a text rule is only shown to work when
       * something actually carries the label. Containers present but none
       * matched means the module is not in this render — reporting that as a
       * pass would hide a dead phrase. */
      const state = labelled > 0 ? "works" : containers > 0 ? "absent" : "no-match";
      rows.push({ ...base, state, hits: labelled, share: 0,
        note: parts.join("; ") });
      continue;
    }

    const sels = c.selectors || [];
    if (!sels.length) {
      rows.push({ ...base, state: "no-selectors" });
      continue;
    }
    let hits = 0, share = 0; const bad = [];
    for (const s of sels) {
      let found = [];
      try { found = [...document.querySelectorAll(s)]; } catch { bad.push(s); continue; }
      hits += found.length;
      for (const el of found) share = Math.max(share, sub(el));
    }
    rows.push({ ...base, hits, bad, share: share / total,
      state: hits === 0 ? "no-match" : "works" });
  }
  return {
    href: location.href,
    elements: total,
    rows,
    env,
    samples,
    conflicts,
    /* Through `live`, which is `E.isOn`, for the same reason the per-row
     * `on` field is: the raw map has no entry for a control that ships on, so
     * counting it said "0 control(s) switched on" and "(nothing enabled)" on a
     * default install while the stories row was drawing and had already made
     * its one cookie-bearing request. Measured: raw map 0, E.isOn 1
     * (tools/uat/r4_probe_count.py). */
    enabledCount: pack.controls.filter((c) => live(c.id)).length,
  };
}

if (typeof globalThis !== "undefined") globalThis.UTAProbe = probe;
