(() => {
  "use strict";
  const E = globalThis.UTAEngine;
  const S = globalThis.UTAStore;
  const $ = (id) => document.getElementById(id);

  const TIERS = [["light", "Light"], ["standard", "Standard"], ["strict", "Strict"], ["none", "Clear"]];

  let packs = [];
  let settings = null;
  let app = "youtube";

  const pack = () => packs.find((p) => p.app === app);

  function render() {
    $("presets").innerHTML = TIERS.map(
      ([k, l]) => `<button type="button" data-tier="${k}">${l}</button>`
    ).join("");

    const p = pack();
    if (!p) {
      $("controls").innerHTML = "";
      return;
    }
    const on = settings.enabled[app] || {};
    /* Label and nothing else: a toggle that needs explaining is badly named.
     *
     * One exception, and it is the options page's reason too. A control that
     * makes a request says so beside its own switch, in both UIs, because this
     * popup is a place the reader can switch it on — and a reader who chose
     * this extension for "no network calls" has to meet the exception where
     * they decide, not in a changelog. */
    const requests = (c) =>
      c.requests ? `<span class="net">${c.requests}</span>` : "";
    /* No checkbox for a control that ships on: there is no setting behind one,
     * and a checkbox a click cannot change is worse than none. The switch that
     * turns it off is named instead, in the UI the reader is already in. */
    const toggle = (c) =>
      E.isToggleable(c)
        ? `<input type="checkbox" data-id="${c.id}" ${on[c.id] ? "checked" : ""}>`
        : `<span class="always">on</span>`;
    const always = (c) => {
      if (E.isToggleable(c)) return "";
      const off = p.controls
        .filter((o) => (o.suppresses || []).includes(c.id))
        .map((o) => o.label);
      return `<span class="net">Always on.${
        off.length ? ` Turn it off with “${off.join("”, “")}”.` : ""
      }</span>`;
    };
    /* One row per SWITCH, the same list the options page draws.
     *
     * The two disagreed while this drew a row per control: 17 rows there
     * against 23 here for YouTube, and nothing told a reader which was real.
     * Both read `E.uiRows` now. */
    const row = (toggleHtml, ops, label, notes) => `<li><label>
          ${toggleHtml}
          ${ops}
          <span class="nm">${label}</span>
          ${notes}
        </label></li>`;
    const opBadge = (op) => `<span class="op" data-op="${op}">${op}</span>`;

    $("controls").innerHTML = E.uiRows(p)
      .map((r) => {
        if (r.kind === "control") {
          const c = r.control;
          return row(toggle(c), opBadge(c.op), c.label, always(c) + requests(c));
        }
        const g = r.group;
        /* On when ANY member is on, so the popup can never say off while
         * something is applying to the page behind it. */
        const isOn = E.groupOn(g, on);
        //: Spaced, or two badges read as one word: LIMITDISABLE.
        const ops = [...new Set(r.controls.map((c) => c.op))]
          .map(opBadge)
          .join(" ");
        //: A member's request disclosure and off-switch note are kept. Folding
        //: a control into a group is not a reason to stop saying it.
        const notes = r.controls.map((c) => requests(c)).join("") +
          r.controls.filter((c) => !E.isToggleable(c)).map(always).join("");
        return row(
          `<input type="checkbox" data-group="${g.id}" ${isOn ? "checked" : ""}>`,
          ops,
          g.label,
          notes
        );
      })
      .join("");
  }

  $("tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    app = b.dataset.app;
    document.querySelectorAll("#tabs button").forEach((x) =>
      x.setAttribute("aria-selected", String(x === b))
    );
    render();
  });

  $("presets").addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b || !pack()) return;
    settings.enabled[app] = E.presetState(pack(), b.dataset.tier);
    render();
    await S.saveSettings(settings);
  });

  $("controls").addEventListener("change", async (e) => {
    settings.enabled[app] = settings.enabled[app] || {};
    const groupId = e.target.dataset.group;
    if (groupId) {
      const group = E.groupsFor(pack()).find((g) => g.id === groupId);
      if (!group) return;
      //: Every member the same way, which is what one switch means.
      settings.enabled[app] = E.setGroup(group, settings.enabled[app],
                                         e.target.checked);
      await S.saveSettings(settings);
      /* Redrawn because the switch may not now read the way it was pressed: a
       * group reads on when ANY member is on, and a suppressed member can
       * leave it saying something else. */
      render();
      return;
    }
    const id = e.target.dataset.id;
    if (!id) return;
    settings.enabled[app][id] = e.target.checked;
    await S.saveSettings(settings);
  });

  $("full").addEventListener("click", (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
    window.close();
  });

  (async () => {
    try {
      $("buildVersion").textContent = `v${chrome.runtime.getManifest().version}`;
    } catch {}
    [packs, settings] = await Promise.all([S.loadPacks(), S.loadSettings()]);
    // Open on the app you are looking at, if it is one of ours.
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const host = new URL(tab.url).hostname;
      const found = E.appForHost(packs, host);
      if (found) {
        app = found.app;
        document.querySelectorAll("#tabs button").forEach((x) =>
          x.setAttribute("aria-selected", String(x.dataset.app === app))
        );
      }
    } catch {}
    render();
  })();
})();
