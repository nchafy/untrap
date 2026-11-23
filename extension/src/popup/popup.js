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
    $("controls").innerHTML = p.controls
      .map(
        (c) => `<li><label>
          ${toggle(c)}
          <span class="op" data-op="${c.op}">${c.op}</span>
          <span class="nm">${c.label}</span>
          ${always(c)}
          ${requests(c)}
        </label></li>`
      )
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
    const id = e.target.dataset.id;
    if (!id) return;
    settings.enabled[app] = settings.enabled[app] || {};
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
