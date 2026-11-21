/**
 * Service worker: host-level redirects, the opening gate, and time logging.
 *
 * Host redirects (www.reddit.com -> old.reddit.com) cannot be done from a content
 * script without first loading the page we are trying to avoid, so they happen here
 * on the navigation event instead.
 */
importScripts("/rules/bundle.js", "/src/shared/engine.js", "/src/shared/store.js");

const E = globalThis.UTAEngine;
const S = globalThis.UTAStore;

const HEARTBEAT = "uta-heartbeat";
const HEARTBEAT_SECONDS = 15;

let packsCache = null;
async function packs() {
  if (!packsCache) packsCache = await S.loadPacks();
  return packsCache;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

/* ---------------- host redirects ---------------- */

chrome.webNavigation?.onBeforeNavigate.addListener(async (details) => {
  if (details.frameId !== 0) return;
  try {
    const url = new URL(details.url);
    const [all, settings] = await Promise.all([packs(), S.loadSettings()]);
    const pack = E.appForHost(all, url.hostname);
    if (!pack) return;

    const enabled = settings.enabled[pack.app] || {};
    for (const control of pack.controls) {
      if (!enabled[control.id] || !control.hostRedirect) continue;
      const { fromHosts, toHost } = control.hostRedirect;
      if (!fromHosts.includes(url.hostname)) continue;
      url.hostname = toHost;
      await chrome.tabs.update(details.tabId, { url: url.toString() });
      return;
    }
  } catch {
    // fail open: never block a navigation because of our own error
  }
});

/* ---------------- the opening gate ---------------- */

/**
 * Pass-through only. The gate may cost time or a keystroke; it never refuses entry,
 * so there is no block, no schedule and no cap here by design.
 */
async function gateFor(tabId, url) {
  const [all, settings] = await Promise.all([packs(), S.loadSettings()]);
  const pack = E.appForHost(all, url.hostname);
  if (!pack) return;

  const g = settings.gate;
  if (!g.delay && !g.confirm) return;

  // Always honour the pass window, even with askEveryVisit on. Passing the gate
  // navigates to the destination, which fires this listener again — without a
  // short window that is an infinite loop back to the gate.
  const key = `gatePass:${pack.app}`;
  const got = await chrome.storage.session.get(key);
  if (Date.now() < (got[key] || 0)) return;

  const target = chrome.runtime.getURL(
    `src/gate/gate.html?app=${encodeURIComponent(pack.app)}&to=${encodeURIComponent(url.toString())}`
  );
  await chrome.tabs.update(tabId, { url: target });
}

chrome.webNavigation?.onBeforeNavigate.addListener((details) => {
  if (details.frameId !== 0) return;
  try {
    const url = new URL(details.url);
    if (!/^https?:$/.test(url.protocol)) return;
    gateFor(details.tabId, url).catch(() => {});
  } catch {}
});

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  // Injected on behalf of a content script whose own <style> the page may refuse.
  if (msg?.type === "inject-css" && sender.tab?.id != null) {
    (async () => {
      const target = { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] };
      if (msg.previous) {
        try {
          /* `origin` must match the insert. removeCSS defaults to "AUTHOR",
           * so without it the call resolves and removes nothing: a control
           * switched off left the page still hidden until a reload, and each
           * toggle registered one more sheet. */
          await chrome.scripting.removeCSS({ target, css: msg.previous, origin: "USER" });
        } catch (err) {
          console.warn("[UnTrap for All] removeCSS failed", err);
        }
      }
      if (msg.css) {
        try {
          await chrome.scripting.insertCSS({ target, css: msg.css, origin: "USER" });
        } catch (err) {
          console.warn("[UnTrap for All] insertCSS failed", err);
        }
      }
      respond({ ok: true });
    })();
    return true;
  }

  if (msg?.type === "gate-passed" && msg.app) {
    (async () => {
      const settings = await S.loadSettings();
      // askEveryVisit still needs a few seconds of grace so the navigation that
      // follows passing the gate is not itself gated.
      const ms = settings.gate.askEveryVisit
        ? 15_000
        : (Number(settings.gate.graceMinutes) || 60) * 60_000;
      await chrome.storage.session.set({ [`gatePass:${msg.app}`]: Date.now() + ms });
      respond({ ok: true });
    })();
    return true;
  }
  return false;
});

/* ---------------- time logging ----------------
 * The gap every surveyed tool leaves open. Without a total across all four apps you
 * cannot see use moving from one to another, which is the clearest null result in
 * this literature. Local only, never sent anywhere, clearable from the options page.
 */

chrome.alarms?.create(HEARTBEAT, { periodInMinutes: HEARTBEAT_SECONDS / 60 });

chrome.alarms?.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== HEARTBEAT) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.url) return;
    const win = await chrome.windows.getLastFocused();
    if (!win.focused) return; // only count time the window actually had focus

    const url = new URL(tab.url);
    const pack = E.appForHost(await packs(), url.hostname);
    if (!pack) return;

    const settings = await S.loadSettings();
    const day = today();
    settings.time[day] = settings.time[day] || {};
    settings.time[day][pack.app] = (settings.time[day][pack.app] || 0) + HEARTBEAT_SECONDS;

    // Keep a month; this is a feedback loop, not an archive.
    const days = Object.keys(settings.time).sort();
    while (days.length > 31) delete settings.time[days.shift()];

    await S.saveSettings(settings);
  } catch {}
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.runtime.openOptionsPage?.();
});

