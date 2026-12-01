/**
 * Settings storage. Local only — nothing here goes to a network.
 *
 * Shape:
 *   enabled: { "<app>": { "<controlId>": true } }
 *   gate:    { delay: false, delaySeconds: 5, confirm: false, phrase: "", askEveryVisit: false }
 *   display: { blurPx: 6, degradeOpacity: 0.55 }
 *   time:    { "YYYY-MM-DD": { "<app>": seconds } }
 */

const APPS = ["youtube", "reddit", "linkedin", "instagram"];

const DEFAULTS = {
  // Every control off until chosen. Presets are offered, never pre-applied.
  enabled: { youtube: {}, reddit: {}, linkedin: {}, instagram: {} },
  // Both gates off by default: a gate at the door is not a decision a default should make.
  gate: { delay: false, delaySeconds: 5, confirm: false, phrase: "", askEveryVisit: false, graceMinutes: 60 },
  // Per app: one number cannot serve a three-across video grid and a
  // single-column photo feed. A value of 1 chosen for Instagram emptied
  // YouTube's home feed.
  display: {
    /* How the cap absorbs its own reflow. Read from the engine rather than
     * restated, so the shipped default and the fallback for an absent value
     * cannot drift apart. Why it is what it is, with the numbers, is at
     * CAP_STEADY_DEFAULT in src/shared/engine.js. */
    capSteady: (globalThis.UTAEngine && globalThis.UTAEngine.CAP_STEADY_DEFAULT) || "anchor",
    blurPx: 6,
    degradeOpacity: 0.55,
    feedPages: 10,
    feedPosts: { youtube: 12, reddit: 10, linkedin: 8, instagram: 10 },
  },
  time: {},
};

function deepDefaults(stored) {
  const out = JSON.parse(JSON.stringify(DEFAULTS));
  if (!stored) return out;
  for (const app of APPS) {
    if (stored.enabled && stored.enabled[app]) out.enabled[app] = { ...stored.enabled[app] };
  }
  if (stored.gate) out.gate = { ...out.gate, ...stored.gate };
  if (stored.display) {
    out.display = { ...out.display, ...stored.display };
    // A stored scalar predates the per-app shape; apply it to every app.
    if (typeof stored.display.feedPosts === "number") {
      const n = Math.max(1, stored.display.feedPosts);
      out.display.feedPosts = Object.fromEntries(APPS.map((a) => [a, n]));
    } else if (stored.display.feedPosts) {
      out.display.feedPosts = { ...DEFAULTS.display.feedPosts, ...stored.display.feedPosts };
    }
  }
  if (stored.time) out.time = stored.time;
  return out;
}

async function loadSettings() {
  const got = await chrome.storage.local.get("settings");
  return deepDefaults(got.settings);
}

async function saveSettings(settings) {
  await chrome.storage.local.set({ settings });
}

/**
 * Rule packs. rules/*.json is the source of truth; rules/bundle.js is generated
 * from it and shipped as a script because a content script cannot fetch its own
 * extension files on a site whose CSP omits chrome-extension: from connect-src.
 * The fetch path remains for extension pages, which are not page-CSP bound.
 */
async function loadPacks() {
  if (Array.isArray(globalThis.UTA_PACKS) && globalThis.UTA_PACKS.length) {
    return globalThis.UTA_PACKS;
  }
  const packs = [];
  for (const app of APPS) {
    try {
      const res = await fetch(chrome.runtime.getURL(`rules/${app}.json`));
      packs.push(await res.json());
    } catch (err) {
      // Fail open: a missing or broken pack means that app is simply untouched.
      console.warn(`[UnTrap for All] could not load rules for ${app}`, err);
    }
  }
  return packs;
}

const UTAStore = { APPS, DEFAULTS, loadSettings, saveSettings, loadPacks, deepDefaults };
if (typeof globalThis !== "undefined") globalThis.UTAStore = UTAStore;
