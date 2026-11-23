#!/usr/bin/env python3
"""Does one press of Load more raise `pages` on `/`, with and without viewParams?

On `/` the two builds must behave identically: `viewKey("/", "", ["variant"])`
returns `"/"`, which is the key the old code used. A difference here is a
regression, not a measurement artefact — so it is measured rather than argued,
alternating the arms so Instagram's own variation does not land on one of them.

    python3 -I tools/uat/loadmore_ab.py [reps]
"""
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
EXT = HERE.parent.parent
sys.path.insert(0, str(HERE))

REPS = int(sys.argv[1]) if len(sys.argv) > 1 else 2
PACK = EXT / "rules/instagram.json"
MARKER = '  "viewParams": ["variant"],\n'
ORIGINAL = PACK.read_text(encoding="utf-8")
if ORIGINAL.count(MARKER) != 1:
    sys.exit("viewParams marker not found exactly once")


def build():
    subprocess.run(["bash", "tools/build-rules.sh"], cwd=EXT,
                   capture_output=True, text=True, check=True)


def write(arm):
    PACK.write_text(ORIGINAL if arm == "fixed"
                    else ORIGINAL.replace(MARKER, "", 1), encoding="utf-8")
    build()


def relaunch():
    subprocess.run(["pkill", "-f", "launch-with-extension"], capture_output=True)
    time.sleep(2)
    log = open(HERE / "loadmore_ab.launch.log", "w")
    subprocess.Popen([sys.executable, "-I", "tools/launch-with-extension.py"],
                     cwd=EXT, stdout=log, stderr=subprocess.STDOUT,
                     start_new_session=True)
    started = time.time()
    for _ in range(90):
        time.sleep(1)
        try:
            import uta
            t = uta.Tab("about:blank")
            t.close()
            return started
        except Exception:
            continue
    sys.exit("the browser never came up")


def wake(uta, tries=4):
    ext_id = Path.home().joinpath(".uta-chrome-profile/.uta-ext-id").read_text().strip()
    for _ in range(tries):
        try:
            return uta.SW()
        except Exception:
            p = uta.Tab(f"chrome-extension://{ext_id}/src/options/options.html")
            p.activate()
            time.sleep(2.5)
            p.close()
            time.sleep(1)
    sys.exit("the service worker never started")


STATE = r"""
(() => {
  let p = {};
  try { p = JSON.parse(document.documentElement.getAttribute('data-uta-pager-state') || '{}'); } catch {}
  const f = p.no_infinite_feed || null;
  return { pages: f && f.pages, limit: f && f.limit, given: f && f.given,
           items: f && f.items, visible: f && f.visible,
           exhausted: f && f.exhausted,
           articles: document.querySelectorAll('main article').length };
})()
"""

BTN = r"""
(() => {
  const b = document.querySelector('[data-uta-pager]');
  if (!b) return null;
  b.scrollIntoView({ block: 'center' });
  const r = b.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
           text: (b.textContent || '').trim().slice(0, 24) };
})()
"""

results = {"fixed": [], "broken": []}
try:
    for rep in range(REPS):
        for arm in ("fixed", "broken"):
            write(arm)
            started = relaunch()
            late = [f for f in ["rules/bundle.js", "src/content/apply.js"]
                    if os.path.getmtime(EXT / f) > started]
            if late:
                sys.exit(f"STALE BUILD: {late}")
            import uta
            sw = wake(uta)
            s = sw.defaults()
            s["enabled"]["instagram"]["no_infinite_feed"] = True
            sw.set_settings(s)
            sw.close()

            t = uta.Tab("https://www.instagram.com/")
            t.activate()
            t.goto("https://www.instagram.com/", settle=True)
            time.sleep(5)
            before = t.ev(STATE)
            b = t.ev(BTN)
            took = None
            if b and before["articles"]:
                time.sleep(0.8)
                t.click_at(b["x"], b["y"])
                time.sleep(6.0)
                after = t.ev(STATE)
                took = after["pages"] > (before["pages"] or 0)
            else:
                after = before
            t.close()
            results[arm].append(took)
            print(f"  rep{rep + 1} {arm:<7} button={bool(b)} "
                  f"pages {before['pages']}->{after['pages']} "
                  f"given {before['given']}->{after['given']} "
                  f"articles {before['articles']}->{after['articles']} "
                  f"exhausted={after['exhausted']}  RAISED={took}")
finally:
    PACK.write_text(ORIGINAL, encoding="utf-8")
    build()

print("\n  ---- summary ----")
for arm in ("fixed", "broken"):
    got = results[arm]
    print(f"  {arm:<7} raised pages: {sum(1 for x in got if x)}/{len(got)}  {got}")
