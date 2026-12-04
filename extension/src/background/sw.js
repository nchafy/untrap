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


/* ---------------- the story composer ---------------- */

/* Instagram serves a story composer only to a narrow viewport asked for by a
 * phone. Measured (tools/uat/story_ua_only.py, story_header_only.py): at 1512
 * wide with a phone's User-Agent there are no media inputs and no "Your story"
 * tile; at 430 wide there are three inputs and the tile, with
 * `navigator.userAgent` left as the desktop string and only the request header
 * changed. Width and the header, nothing else.
 *
 * 430 is an iPhone 14 Pro Max's CSS width — a real phone rather than a number
 * picked to clear a threshold, and the widest that was measured to work, so the
 * composer gets as much room as it can have.
 *
 * The inputs accept `image/avif,image/jpeg,image/png` and nothing else:
 * stories posted this way are photos. Video is not offered by that composer.
 */
const STORY_WINDOW = { width: 430, height: 900 };
const STORY_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) " +
  "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 " +
  "Mobile/15E148 Safari/604.1";
const STORY_URL = "https://www.instagram.com/";
/* Session rule ids are ours to pick and must not collide with each other. One
 * per tab, offset so a tab id of 1 cannot land on a rule id of 0, which
 * `declarativeNetRequest` rejects. */
const STORY_RULE_BASE = 9000;
const storyRuleFor = (tabId) => STORY_RULE_BASE + tabId;
//: Which tabs we have put a rule on, so a close can take its own rule away and
//: nothing else. A tab id is reused by Chrome once it is gone.
const storyTabs = new Set();

async function dropStoryRule(tabId) {
  if (!storyTabs.has(tabId)) return;
  storyTabs.delete(tabId);
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [storyRuleFor(tabId)],
    });
  } catch (err) {
    //: Named, not swallowed. A rule left behind would keep asking as a phone
    //: for whatever that tab id is reused for next.
    console.warn("[UnTrap for All] could not remove the story rule", err);
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  dropStoryRule(tabId).catch(() => {});
});

/**
 * A window at Instagram, asked for as a phone, for as long as it is open.
 *
 * The rule is added BEFORE the navigation: a window created straight at
 * Instagram would send the desktop header for its own first request, which is
 * the one that decides which app is served.
 *
 * The rule is bound to the tab AND to Instagram's own hosts. Bound to the tab
 * alone, a reader who typed another address into that window would send a
 * phone's User-Agent to a site that never asked for one.
 */
async function openStoryComposer() {
  const win = await chrome.windows.create({
    url: "about:blank",
    type: "popup",
    width: STORY_WINDOW.width,
    height: STORY_WINDOW.height,
    focused: true,
  });
  const tab = win && win.tabs && win.tabs[0];
  if (!tab || tab.id == null) throw new Error("the composer window had no tab");

  await chrome.declarativeNetRequest.updateSessionRules({
    //: Remove first: a tab id is reused, so a rule from a previous window with
    //: this id would otherwise be left in place beside the new one.
    removeRuleIds: [storyRuleFor(tab.id)],
    addRules: [
      {
        id: storyRuleFor(tab.id),
        priority: 1,
        action: {
          type: "modifyHeaders",
          requestHeaders: [
            { header: "user-agent", operation: "set", value: STORY_UA },
          ],
        },
        condition: {
          tabIds: [tab.id],
          requestDomains: ["instagram.com", "cdninstagram.com"],
          /* The document and what it fetches. `main_frame` alone changes which
           * app is served but leaves its own calls announcing a desktop, and
           * the composer is built from those. */
          resourceTypes: ["main_frame", "sub_frame", "xmlhttprequest", "script"],
        },
      },
    ],
  });
  storyTabs.add(tab.id);

  try {
    await chrome.tabs.update(tab.id, { url: STORY_URL });
  } catch (err) {
    //: The rule outlives a failed navigation otherwise, and this tab is of no
    //: use to anyone.
    await dropStoryRule(tab.id);
    throw err;
  }
  return { tabId: tab.id, windowId: win.id };
}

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

  /* Asked for by the tile in the stories row. The window is opened here
   * rather than by the content script because only this side can put a
   * User-Agent rule on a tab, and because a content script cannot open a
   * window of a chosen size. */
  if (msg?.type === "open-story-composer") {
    (async () => {
      try {
        respond({ ok: true, ...(await openStoryComposer()) });
      } catch (err) {
        console.warn("[UnTrap for All] could not open the story composer", err);
        respond({ ok: false, error: String((err && err.message) || err) });
      }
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

