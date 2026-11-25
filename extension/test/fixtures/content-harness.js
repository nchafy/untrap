/**
 * Hand-written, unlike rules.generated.js beside it.
 *
 * A chrome and a store, so src/content/apply.js runs on a test page. The
 * behaviour layer is where both autoplay defects lived, and neither was visible
 * to a suite that only calls the engine: one was the order of two tests inside a
 * handler, the other the scope a variable was declared in.
 *
 * Load this before apply.js. `install` must be called while that script is still
 * loading, because apply.js reads the store as soon as it runs.
 */
globalThis.UTAHarness = (() => {
  const storageListeners = [];
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  //: This page's own path, as a regex, so a path-scoped control can declare the
  //: screen the test is actually on.
  const HERE = location.pathname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  function install(controls) {
    /* `viewParams` is load-bearing for the test, not decoration: without it
     * `E.viewKey` collapses to the pathname and every per-view store in
     * apply.js behaves exactly as the pathname-keyed code it replaced, so
     * nothing here could tell the two apart. */
    const pack = {
      app: "harness",
      label: "Harness",
      matches: [location.hostname],
      viewParams: ["variant"],
      controls,
    };
    let settings = { enabled: { harness: {} }, display: {}, gate: {}, time: {} };

    globalThis.chrome = {
      runtime: { id: "harness", sendMessage: () => Promise.resolve() },
      storage: { onChanged: { addListener: (fn) => storageListeners.push(fn) } },
    };
    globalThis.UTAStore = {
      loadPacks: async () => [clone(pack)],
      loadSettings: async () => clone(settings),
      deepDefaults: (s) => s,
    };

    /* Turn a set of controls on the way the options page does: through storage.
     *
     * `display` carries the same per-reader numbers and choices the options page
     * writes there, so a behaviour that reads one can be exercised. It is reset
     * on every call rather than merged: a test that forgets to pass it gets the
     * defaults, not whatever the previous arm left behind. */
    return async function enable(ids, settleMs = 200, display = {}) {
      settings = {
        enabled: { harness: Object.fromEntries(ids.map((id) => [id, true])) },
        display: { ...display },
        gate: {},
        time: {},
      };
      for (const fn of storageListeners) fn({ settings: { newValue: clone(settings) } }, "local");
      await sleep(settleMs);
    };
  }

  return { install, sleep, HERE };
})();
