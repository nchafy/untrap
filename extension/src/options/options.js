(() => {
  "use strict";
  const E = globalThis.UTAEngine;
  const S = globalThis.UTAStore;
  const $ = (id) => document.getElementById(id);

  const TIERS = [
    ["light", "Light"],
    ["standard", "Standard"],
    ["strict", "Strict"],
    ["none", "Clear"],
  ];

  let packs = [];
  let settings = null;
  let currentApp = "youtube";

  const packFor = (app) => packs.find((p) => p.app === app);

  function flash() {
    const el = $("saved");
    el.classList.add("show");
    setTimeout(() => el.classList.remove("show"), 900);
  }

  async function persist() {
    await S.saveSettings(settings);
    flash();
  }

  /* ---------------- app panes ---------------- */

  function renderPresets() {
    $("presets").innerHTML = TIERS.map(
      ([k, l]) => `<button type="button" data-tier="${k}">${l}</button>`
    ).join("");
    $("presetHint").textContent = "";
  }

  function renderControls() {
    const pack = packFor(currentApp);
    if (!pack) {
      $("controls").innerHTML = "<li><label><span class='nm'>No rules loaded for this app.</span></label></li>";
      return;
    }
    const enabled = settings.enabled[currentApp] || {};
    /* A control that makes a request says so here, beside its own switch.
     * Every other control in these packs only ever removes or delays what the
     * site already sent, and a reader who chose this extension for that has to
     * meet the exception where they decide, not in a changelog. */
    const requests = (c) =>
      c.requests ? `<span class="note" data-net="1">${c.requests}</span>` : "";
    /* A control that ships on gets no checkbox, because there is no setting
     * behind one. It still gets a row, and that row has to name the switch
     * that turns it off — a reader who cannot find the off switch has been
     * refused something, which is the line this product holds. */
    const offSwitch = (c) =>
      pack.controls.filter((o) => (o.suppresses || []).includes(c.id)).map((o) => o.label);
    const toggle = (c) =>
      E.isToggleable(c)
        ? `<input type="checkbox" data-id="${c.id}" ${enabled[c.id] ? "checked" : ""}>`
        : `<span class="always">on</span>`;
    const always = (c) => {
      if (E.isToggleable(c)) return "";
      const off = offSwitch(c);
      return `<span class="note">Always on.${
        off.length ? ` Turn it off with “${off.join("”, “")}”.` : ""
      }</span>`;
    };
    /* One row per SWITCH. Several controls can be one decision to a reader —
     * four of YouTube's limit infinite scroll, on four surfaces, each with its
     * own measured page size — and the packs name those. The rules stay
     * separate, because each carries selectors and evidence measured for its
     * own surface. */
    const row = (toggleHtml, ops, label, notes) => `<li><label>
          ${toggleHtml}
          <span class="nm">${ops} ${label}</span>
          ${notes}
        </label></li>`;
    const opBadge = (op) => `<span class="op" data-op="${op}">${op}</span>`;

    $("controls").innerHTML = E.uiRows(pack)
      .map((r) => {
        if (r.kind === "control") {
          const c = r.control;
          return row(toggle(c), opBadge(c.op), c.label, always(c) + requests(c));
        }
        const g = r.group;
        /* Checked when ANY member is on. A reader upgrading from before the
         * group existed, or a preset that covered part of it, must never be
         * shown a switch reading off while something is applying to the page
         * in front of them. */
        const on = E.groupOn(g, enabled);
        /* Every operator behind the switch, each once, in the members' order.
         * A group can span kinds — hiding Shorts also redirects one you follow
         * from elsewhere — and the reader is told that rather than shown one
         * badge that covers half of it. */
        const ops = [...new Set(r.controls.map((c) => c.op))]
          .map(opBadge)
          //: Spaced, or two badges read as one word: LIMITDISABLE.
          .join(" ");
        /* The members' own notes, kept. A request a control makes has to be
         * disclosed where the reader decides, and folding it into a group is
         * not a reason to drop it. */
        const notes = r.controls.map((c) => requests(c)).join("") +
          r.controls.filter((c) => !E.isToggleable(c)).map(always).join("");
        return row(
          `<input type="checkbox" data-group="${g.id}" ${on ? "checked" : ""}>`,
          ops,
          g.label,
          notes
        );
      })
      .join("");
  }

  function showPane(app) {
    currentApp = app;
    document.querySelectorAll("#tabs button").forEach((b) =>
      b.setAttribute("aria-selected", String(b.dataset.app === app))
    );
    const isApp = !["opening", "time", "validate"].includes(app);
    $("appPane").hidden = !isApp;
    $("openingPane").hidden = app !== "opening";
    $("timePane").hidden = app !== "time";
    $("validatePane").hidden = app !== "validate";
    if (isApp) {
      renderPresets();
      renderControls();
    }
    if (app === "opening") renderOpening();
    if (app === "time") renderTime();
    if (app === "validate") runValidate();
  }

  /* ---------------- opening gate ---------------- */

  function renderOpening() {
    const g = settings.gate;
    $("gateDelay").checked = !!g.delay;
    $("gateDelaySeconds").value = g.delaySeconds;
    $("gateConfirm").checked = !!g.confirm;
    $("gatePhrase").value = g.phrase || "";
    $("gateAskEvery").checked = !!g.askEveryVisit;
    $("gateGrace").value = g.graceMinutes;
    $("blurPx").value = settings.display.blurPx;
    for (const app of S.APPS) $(`feedPosts-${app}`).value = settings.display.feedPosts[app];
    $("feedPages").value = settings.display.feedPages;
    $("capSteady").value = E.capSteady(settings.display);
    $("degradeOpacity").value = Math.round(settings.display.degradeOpacity * 100);
  }

  function wireOpening() {
    const bind = (id, fn) => $(id).addEventListener("change", () => { fn(); persist(); });
    bind("gateDelay", () => (settings.gate.delay = $("gateDelay").checked));
    bind("gateDelaySeconds", () => (settings.gate.delaySeconds = Math.max(1, Number($("gateDelaySeconds").value) || 5)));
    bind("gateConfirm", () => (settings.gate.confirm = $("gateConfirm").checked));
    bind("gatePhrase", () => (settings.gate.phrase = $("gatePhrase").value.trim()));
    bind("gateAskEvery", () => (settings.gate.askEveryVisit = $("gateAskEvery").checked));
    bind("gateGrace", () => (settings.gate.graceMinutes = Math.max(1, Number($("gateGrace").value) || 60)));
    bind("blurPx", () => (settings.display.blurPx = Number($("blurPx").value)));
    for (const app of S.APPS) {
      bind(`feedPosts-${app}`, () => {
        settings.display.feedPosts[app] = Math.max(1, Number($(`feedPosts-${app}`).value) || 10);
      });
    }
    bind("feedPages", () => (settings.display.feedPages = Math.max(1, Number($("feedPages").value) || 10)));
    bind("capSteady", () => (settings.display.capSteady = $("capSteady").value));
    bind("degradeOpacity", () => (settings.display.degradeOpacity = Number($("degradeOpacity").value) / 100));
  }

  /* ---------------- validate on the open tab ----------------
   * YouTube can be checked from the outside, but Reddit blocks automated requests
   * and LinkedIn and Instagram are behind a login wall. The only place their real
   * markup exists is a signed-in browser, so the check runs there.
   */

  let lastReport = "";

  const probe = globalThis.UTAProbe;

  /**
   * Write the report to a fixed path instead of asking you to paste it.
   *
   * ~/Downloads/untrap/report.txt, overwritten each run, so whoever is reading it
   * can always look in the same place. The clipboard copy stays as a fallback for
   * when the download permission is refused.
   */
  let candidates = [];
  let chosenTabId = null;

  /**
   * Find the tab to check.
   *
   * The options page is usually itself the active tab, and an earlier version then
   * fell back to "any supported tab" and took the first Chrome returned — which is
   * arbitrary order, so it reported the same site every time. Candidates are now
   * ordered by most recently used, and listed so you can switch.
   */
  async function findCandidates() {
    const supported = ["*://*.youtube.com/*", "*://*.reddit.com/*",
                       "*://*.linkedin.com/*", "*://*.instagram.com/*"];
    const tabs = await chrome.tabs.query({ url: supported });
    return tabs
      .map((t) => ({ ...t, _score: (t.active ? 1e15 : 0) + (t.lastAccessed || 0) }))
      .sort((a, b) => b._score - a._score);
  }

  function renderCandidates() {
    const box = $("validateTabs");
    if (candidates.length < 2) {
      box.innerHTML = "";
      return;
    }
    box.innerHTML = candidates
      .map((t) => {
        const host = (() => { try { return new URL(t.url).hostname.replace("www.", ""); } catch { return t.url; } })();
        return `<button type="button" data-tabid="${t.id}" aria-pressed="${t.id === chosenTabId}">${host}</button>`;
      })
      .join("");
  }

  async function runValidate(tabId) {
    const out = $("validateOut");
    out.innerHTML = "<li><label><span class='nm'>Checking…</span></label></li>";

    candidates = await findCandidates();
    if (!candidates.length) {
      $("validateWhere").textContent = "";
      $("validateTabs").innerHTML = "";
      out.innerHTML = "<li><label><span class='nm'>No supported site is open.</span></label></li>";
      return;
    }

    const tab = candidates.find((t) => t.id === tabId) || candidates[0];
    chosenTabId = tab.id;
    renderCandidates();

    const host = new URL(tab.url).hostname;
    const pack = packs.find((p) => p.matches.some((h) => host === h || host.endsWith("." + h)));
    if (!pack) {
      out.innerHTML = `<li><label><span class='nm'>${host} is not one of the four sites.</span></label></li>`;
      return;
    }

    let result;
    try {
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: probe,
        args: [pack, new URL(tab.url).pathname, settings.enabled[pack.app] || {}],
      });
      result = res.result;
    } catch (err) {
      out.innerHTML = `<li><label><span class='nm'>Could not read that tab: ${err.message}</span></label></li>`;
      return;
    }

    if (result && result.error) {
      out.innerHTML = `<li><label><span class='nm'>${result.error}</span></label></li>`;
      $("validateWhere").textContent = "";
      return;
    }

    const envLine = Object.entries(result.env || {})
      .map(([k, v]) => `${k}=${v}`)
      .join("  ");
    $("validateWhere").textContent =
      `${pack.label} — ${result.href} (${result.elements} elements)\n${envLine}`;
    $("validateWhere").style.whiteSpace = "pre-wrap";

    const verdict = { works: "matches", "no-match": "no match",
      "off-screen": "not on this screen", "no-selectors": "behaviour only",
      suppressed: "switched off" };
    const conflictHtml = (result.conflicts || []).length
      ? `<li><label><span class="nm"><b>Both of these are on and cancel each other:</b> ` +
        result.conflicts.map((c) => c.labels.join(" + ")).join("; ") +
        `</span></label></li>`
      : "";
    out.innerHTML = conflictHtml + result.rows
      .map((r) => {
        const detail = r.note
          ? r.note
          : r.state === "works" ? `${r.hits} matched, ${(r.share * 100).toFixed(1)}%` : "";
        return `<li><label><span class="nm">
          <span class="op" data-op="${r.op}">${r.op}</span> ${r.label}
          <span class="note">${r.on ? "<b>on</b> · " : ""}<b>${verdict[r.state]}</b>${detail ? " — " + detail : ""}${r.bad?.length ? " · unsupported selector: " + r.bad.join(", ") : ""}</span>
        </span></label></li>`;
      })
      .join("");

    lastReport = [
      `UnTrap for All — validation`,
      // The build belongs in every report: a stale build once sent a fixed bug
      // round the loop twice because the report could not be dated.
      `build ${chrome.runtime.getManifest().version}`,
      `${pack.label} ${result.href}`,
      `${result.elements} elements`,
      `${result.enabledCount ?? 0} control(s) switched on`,
      ...((result.conflicts || []).length
        ? ["", "CONFLICT — both on, so they cancel each other:",
           ...result.conflicts.map((c) => `  ${c.labels.join("  +  ")}`)]
        : []),
      "",
      ...Object.entries(result.samples || {}).flatMap(([attr, vals]) => [
        `${attr} values seen (${vals.length}):`,
        ...vals.map((v) => `  ${v}`),
        "",
      ]),
      "page composition:",
      ...Object.entries(result.env || {}).map(([k, v]) => `  ${String(v).padStart(5)}  ${k}`),
      "",
      ...result.rows.map((r) =>
        `${r.on ? "ON  " : "    "}${String(r.state).toUpperCase().padEnd(13)} ${r.id} hits=${r.hits ?? "-"}` +
        `${r.share ? " share=" + (r.share * 100).toFixed(1) + "%" : ""}` +
        `${r.note ? "  [" + r.note + "]" : ""}`
      ),
    ].join("\n");
  }

  /**
   * One click, every supported tab, plus the settings in force.
   *
   * Reports of what matches are not enough on their own: several faults turned out
   * to be a preset having enabled a control, which a match count cannot show.
   */
  async function copyAllDiagnostics() {
    const found = await findCandidates();
    const lines = [
      "UnTrap for All — diagnostics",
      new Date().toISOString(),
      "",
      "settings in force:",
      `  feedPosts  ${JSON.stringify(settings.display.feedPosts)}`,
      `  feedPages  ${settings.display.feedPages}`,
      `  blurPx     ${settings.display.blurPx}  opacity ${settings.display.degradeOpacity}`,
      `  gate       delay=${settings.gate.delay}/${settings.gate.delaySeconds}s ` +
        `confirm=${settings.gate.confirm} askEveryVisit=${settings.gate.askEveryVisit}`,
      "",
    ];

    /* Through E.isOn, not the stored map. A control that ships on has no entry
     * of its own, so reading the map alone reported "Instagram: 0 enabled" and
     * "(nothing enabled)" on a default install while the stories row was
     * drawing and had made its one request. The reader still needs to tell a
     * tick from a default, so the two are labelled apart rather than merged. */
    for (const pack of packs) {
      const stored = settings.enabled[pack.app] || {};
      const on = pack.controls
        .filter((c) => E.isOn(c, stored))
        .map((c) => `${c.id}${stored[c.id] ? "" : "  (on by default, no switch)"}`);
      lines.push(`${pack.label}: ${on.length} enabled`);
      for (const id of on) lines.push(`    on  ${id}`);
      if (!on.length) lines.push("    (nothing enabled)");
      lines.push("");
    }

    if (!found.length) {
      lines.push("no supported site open, so nothing was measured");
    }
    for (const tab of found) {
      const host = new URL(tab.url).hostname;
      const pack = packs.find((p) => p.matches.some((h) => host === h || host.endsWith("." + h)));
      if (!pack) continue;
      lines.push(`=== ${pack.label} ${tab.url}`);
      try {
        const [res] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: probe,
          args: [pack, new URL(tab.url).pathname, settings.enabled[pack.app] || {}],
        });
        const r = res.result;
        if (r && r.error) {
          lines.push(`could not measure: ${r.error}`, "");
          continue;
        }
        lines.push(`${r.elements} elements`,
                   `${r.enabledCount ?? 0} control(s) switched on`);
        if ((r.conflicts || []).length) {
          lines.push("CONFLICT — both on, so they cancel each other:");
          for (const c of r.conflicts) lines.push(`  ${c.labels.join("  +  ")}`);
        }
        lines.push("");
        for (const [attr, vals] of Object.entries(r.samples || {})) {
          lines.push(`${attr} values (${vals.length}):`, ...vals.map((v) => `  ${v}`), "");
        }
        lines.push("page composition:");
        for (const [k, v] of Object.entries(r.env || {})) lines.push(`  ${String(v).padStart(5)}  ${k}`);
        lines.push("");
        for (const row of r.rows) {
          lines.push(
            `${row.on ? "ON  " : "    "}${String(row.state).toUpperCase().padEnd(13)} ${row.id} hits=${row.hits ?? "-"}` +
              `${row.share ? " share=" + (row.share * 100).toFixed(1) + "%" : ""}` +
              `${row.note ? "  [" + row.note + "]" : ""}`
          );
        }
      } catch (err) {
        lines.push(`could not read this tab: ${err.message}`);
      }
      lines.push("");
    }

    const report = lines.join("\n");
    try {
      await navigator.clipboard.writeText(report);
      flash();
    } catch {}
    $("validateWhere").textContent =
      `Copied diagnostics for ${found.length} tab(s). Paste it straight back.`;
  }

  $("copyAll").addEventListener("click", () => { copyAllDiagnostics(); });

  /**
   * Drive the whole sweep without you opening anything.
   *
   * Each page is loaded in a background tab, probed, then closed. It runs in your
   * own signed-in session, which is the only place the authenticated markup
   * exists — offline capture only ever reached login walls for two of the four
   * sites. Pages are done one at a time rather than at once, to avoid a burst of
   * requests that looks like scraping.
   */
  const SETTLE_MS = 3000;
  const LOAD_TIMEOUT_MS = 20000;

  function waitForLoad(tabId) {
    return new Promise((resolve) => {
      const done = (ok) => {
        chrome.tabs.onUpdated.removeListener(listener);
        clearTimeout(timer);
        resolve(ok);
      };
      const listener = (id, info) => {
        if (id === tabId && info.status === "complete") done(true);
      };
      const timer = setTimeout(() => done(false), LOAD_TIMEOUT_MS);
      chrome.tabs.onUpdated.addListener(listener);
    });
  }

  async function probeUrl(pack, url) {
    let tab;
    try {
      tab = await chrome.tabs.create({ url, active: false });
    } catch (err) {
      return { url, error: `could not open the tab: ${err.message}` };
    }
    try {
      const loaded = await waitForLoad(tab.id);
      if (!loaded) return { url, error: "timed out loading" };
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      const live = await chrome.tabs.get(tab.id);
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: probe,
        // Without the enabled map every row reads off and enabledCount is 0,
        // which is the confusion the third argument exists to remove.
        args: [pack, new URL(live.url).pathname, settings.enabled[pack.app] || {}],
      });
      return { url: live.url, result: res.result };
    } catch (err) {
      return { url, error: err.message };
    } finally {
      try {
        await chrome.tabs.remove(tab.id);
      } catch {}
    }
  }

  async function runSweep() {
    const btn = $("runSweep");
    btn.disabled = true;
    const lines = [
      "UnTrap for All — automated sweep",
      `build ${chrome.runtime.getManifest().version}`,
      new Date().toISOString(),
      "",
      "settings in force:",
      `  feedPosts  ${JSON.stringify(settings.display.feedPosts)}`,
      `  feedPages  ${settings.display.feedPages}`,
      `  gate       delay=${settings.gate.delay}/${settings.gate.delaySeconds}s confirm=${settings.gate.confirm}`,
      "",
    ];
    /* Through E.isOn, for the reason the diagnostics above are: a control
      * that ships on has no entry in the stored map, so this printed
      * "Instagram: 0 enabled" under "settings in force" while the stories row
      * was drawing. It matters more here than anywhere else, because the sweep
      * opens the Following feed itself — `validateUrls` names it — so the row
      * runs and makes its request during the very run this header describes. */
    for (const pack of packs) {
      const stored = settings.enabled[pack.app] || {};
      const on = pack.controls
        .filter((c) => E.isOn(c, stored))
        .map((c) => `${c.id}${stored[c.id] ? "" : " (on by default)"}`);
      lines.push(`${pack.label}: ${on.length} enabled${on.length ? " — " + on.join(", ") : ""}`);
    }
    lines.push("");

    const jobs = packs.flatMap((pack) => (pack.validateUrls || []).map((url) => ({ pack, url })));
    let done = 0;
    for (const job of jobs) {
      $("validateWhere").textContent = `Checking ${++done} of ${jobs.length}: ${job.url}`;
      const outcome = await probeUrl(job.pack, job.url);
      lines.push(`=== ${job.pack.label} ${outcome.url}`);
      if (outcome.error) {
        lines.push(`  could not measure: ${outcome.error}`, "");
        continue;
      }
      const r = outcome.result;
      lines.push(`${r.elements} elements`, "");
      for (const [attr, vals] of Object.entries(r.samples || {})) {
        lines.push(`${attr} values (${vals.length}):`, ...vals.map((v) => `  ${v}`), "");
      }
      lines.push("page composition:");
      for (const [k, v] of Object.entries(r.env || {})) lines.push(`  ${String(v).padStart(5)}  ${k}`);
      lines.push("");
      for (const row of r.rows) {
        lines.push(
          `${String(row.state).toUpperCase().padEnd(13)} ${row.id} hits=${row.hits ?? "-"}` +
            `${row.share ? " share=" + (row.share * 100).toFixed(1) + "%" : ""}` +
            `${row.note ? "  [" + row.note + "]" : ""}`
        );
      }
      lines.push("");
    }

    const report = lines.join("\n");
    try {
      await navigator.clipboard.writeText(report);
      flash();
    } catch {}
    $("validateWhere").textContent =
      `Swept ${jobs.length} page(s) across ${packs.length} apps. Report copied — paste it back.`;
    btn.disabled = false;
  }

  $("runSweep").addEventListener("click", () => { runSweep(); });

  $("validateTabs").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) runValidate(Number(b.dataset.tabid));
  });

  $("runValidate").addEventListener("click", () => { runValidate(chosenTabId); });
  $("copyValidate").addEventListener("click", async () => {
    if (!lastReport) return;
    try { await navigator.clipboard.writeText(lastReport); flash(); } catch {}
  });

  /* ---------------- time ---------------- */

  function fmt(seconds) {
    const m = Math.round(seconds / 60);
    if (m < 60) return `${m} min`;
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
  }

  function renderTime() {
    const day = new Date().toISOString().slice(0, 10);
    const today = settings.time[day] || {};
    const max = Math.max(60, ...S.APPS.map((a) => today[a] || 0));
    $("bars").innerHTML = S.APPS.map((app) => {
      const secs = today[app] || 0;
      const label = packFor(app)?.label || app;
      return `<li><span>${label}</span>
        <span class="track"><span class="fill" style="width:${Math.round((secs / max) * 100)}%"></span></span>
        <span class="amt">${fmt(secs)}</span></li>`;
    }).join("");
    const total = S.APPS.reduce((n, a) => n + (today[a] || 0), 0);
    $("total").textContent = total
      ? `${fmt(total)} across all four today.`
      : "Nothing counted yet today.";
  }

  /* ---------------- events ---------------- */

  $("tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) showPane(b.dataset.app);
  });

  $("presets").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const pack = packFor(currentApp);
    if (!pack) return;
    settings.enabled[currentApp] = E.presetState(pack, b.dataset.tier);
    renderControls();
    persist();
  });

  $("controls").addEventListener("change", (e) => {
    settings.enabled[currentApp] = settings.enabled[currentApp] || {};
    const groupId = e.target.dataset.group;
    if (groupId) {
      const pack = packFor(currentApp);
      const group = E.groupsFor(pack).find((g) => g.id === groupId);
      if (!group) return;
      //: Every member the same way, which is what one switch means.
      settings.enabled[currentApp] = E.setGroup(
        group, settings.enabled[currentApp], e.target.checked
      );
      persist();
      /* Redrawn because the switch may not now read the way it was just
       * clicked: a group reads on when ANY member is on, and a suppressed
       * member can leave it saying something else. */
      renderControls();
      return;
    }
    const id = e.target.dataset.id;
    if (!id) return;
    settings.enabled[currentApp][id] = e.target.checked;
    persist();
  });

  $("clearTime").addEventListener("click", () => {
    settings.time = {};
    renderTime();
    persist();
  });

  (async () => {
    try {
      const v = chrome.runtime.getManifest().version;
      $("buildVersion").textContent = `Build ${v}`;
    } catch {}
    [packs, settings] = await Promise.all([S.loadPacks(), S.loadSettings()]);
    wireOpening();
    showPane("youtube");
  })();
})();
