/**
 * One trial of a Load-more press, run in the page.
 *
 * Why this exists separately from the sweep: the sweep asks whether a rule's
 * selectors match the markup. It cannot see whether pressing Load more actually
 * fetches, and that is where "it sometimes just never loads" lives. This drives
 * the same sequence `fetchOnePage` drives — seal the loader, release it, nudge
 * it into view, wait for growth — and reports whether anything arrived.
 *
 * Injected with UTA_TRIAL = { item, loader, windowMs, nudgeMs, prescroll }.
 * Returns one trial's numbers; the caller repeats it to get a rate.
 */
(async () => {
  const cfg = globalThis.UTA_TRIAL;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const scroller = document.scrollingElement || document.documentElement;
  const count = () => document.querySelectorAll(cfg.item).length;
  const loaders = () => [...document.querySelectorAll(cfg.loader)];

  // Let the app settle, then approach the surface the way a reader would: some
  // of these only render once scrolled to.
  await sleep(2500);
  for (let i = 0; i < (cfg.prescroll || 0); i++) {
    scroller.scrollTop = scroller.scrollHeight * 0.35 + i * 600;
    await sleep(1000);
  }

  const atStart = count();
  if (!loaders().length) {
    return { skipped: "no loader on this page", itemsAtStart: atStart };
  }

  // Seal, as the cap does once a page's worth exists.
  loaders().forEach((l) => l.style.setProperty("display", "none", "important"));
  await sleep(600);

  // Press Load more.
  const before = count();
  // A virtualised feed unmounts items above the viewport, so the total can fall
  // while the fetch is working — measured at -4 on Instagram. The last item's
  // identity is the honest signal, and it is the one the extension uses.
  const lastItem = () => {
    const all = document.querySelectorAll(cfg.item);
    return all.length ? all[all.length - 1] : null;
  };
  const wasLast = lastItem();
  const grew = () => count() > before || lastItem() !== wasLast;

  const keepTop = scroller.scrollTop;
  const t0 = Date.now();
  let nudges = 0;
  while (Date.now() - t0 < cfg.windowMs && !grew()) {
    const l = document.querySelector(cfg.loader);
    if (l) {
      l.style.removeProperty("display");
      try {
        l.scrollIntoView({ block: "center" });
        nudges++;
      } catch {}
    }
    await sleep(cfg.nudgeMs);
  }
  const gained = count() - before;
  scroller.scrollTop = keepTop;

  return {
    itemsAtStart: atStart,
    before,
    gained,
    appended: lastItem() !== wasLast,
    ms: Date.now() - t0,
    nudges,
  };
})()
