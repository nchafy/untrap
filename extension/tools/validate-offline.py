#!/usr/bin/env python3
"""Validate a rule pack's selectors against a real captured page.

SUPERSEDED by tools/cdp.py, which measures the signed-in sites directly. This
path reads files under test/captures that were saved on a given day: a capture
older than the site's markup reports a dead selector as live, which is the one
failure mode a harness must not have. `check` therefore prints the capture's age
and refuses to run against one older than MAX_CAPTURE_AGE_DAYS unless --stale is
passed.

Two steps, because neither alone is enough:

  capture  — fetch a live page with headless Chrome and save the post-JavaScript
             DOM. The site's own scripts are stripped before measuring: left in,
             they re-run on open and rewrite the DOM you are trying to measure.
  check    — reopen the saved page in Chrome and run every selector in the pack
             against it, so :has() is evaluated by a real engine rather than a
             parser that does not support it.

Usage:
  python3 -I tools/validate-offline.py capture <url> <name>
  python3 -I tools/validate-offline.py check <name> <app> <pathname>

Output per control: HIT with per-selector match counts and the share of the page
each covers, MISS, SKIP (path does not apply here), or NOSEL (behaviour-only).

The share shown is the largest single matched element's subtree as a fraction of
the page. A high figure is not automatically wrong — hiding a feed or a comment
section legitimately covers most of a page — but it is worth a look when the
control is meant to remove something small.
"""
import html as html_mod
import json
import pathlib
import re
import subprocess
import sys
import time

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
ROOT = pathlib.Path(__file__).resolve().parent.parent
CAPTURES = ROOT / "test" / "captures"


# One day. Measured: a 3-day-old LinkedIn feed capture reported uncount_status
# as a miss while the live page matched it, so these sites go stale faster than
# a week.
MAX_CAPTURE_AGE_DAYS = 1
# Below this a capture is a wall, not a page.
MIN_CAPTURE_TAGS = 400


def refuse_if_stale(path, allow_stale: bool) -> None:
    """Fail loudly rather than measure a page the site has since changed."""
    import os
    if not os.path.exists(path):
        print(f"no such capture: {path}", file=sys.stderr)
        sys.exit(2)
    age_days = (time.time() - os.path.getmtime(path)) / 86400
    print(f"capture {path} is {age_days:.1f} day(s) old")
    if age_days > MAX_CAPTURE_AGE_DAYS and not allow_stale:
        print(
            f"refusing: older than {MAX_CAPTURE_AGE_DAYS} days. Re-capture, use "
            "tools/cdp.py against the live site, or pass --stale to accept that "
            "a pass here may mean nothing.",
            file=sys.stderr,
        )
        sys.exit(3)


#: Anything shaped like a Google API key. Replaced rather than deleted, so a
#: capture keeps its byte structure and a selector that depends on surrounding
#: markup still matches.
API_KEY = re.compile(r"AIza[0-9A-Za-z_-]{35}")
API_KEY_STAND_IN = "REDACTED.google.api.key................"


def scrub_keys(html: str) -> str:
    """A capture with nobody's credentials in it."""
    return API_KEY.sub(API_KEY_STAND_IN, html)


def capture(url: str, name: str) -> pathlib.Path:
    CAPTURES.mkdir(parents=True, exist_ok=True)
    out = CAPTURES / f"{name}.html"
    res = subprocess.run(
        [CHROME, "--headless=new", "--disable-gpu", "--virtual-time-budget=12000",
         "--window-size=1400,1400", f"--user-agent={UA}", "--dump-dom", url],
        capture_output=True, text=True, timeout=240,
    )
    body = re.sub(r"<script\b[^>]*>.*?</script>", "", res.stdout, flags=re.S | re.I)
    elements = len(re.findall(r"<[a-zA-Z]", body))

    # Nothing is written unless the capture succeeded. Writing regardless gave
    # the file a current mtime, so the staleness gate waved an empty capture
    # through and every selector reported MISS with exit code 0 — the one
    # failure mode this harness must not have.
    if res.returncode != 0 or elements < MIN_CAPTURE_TAGS:
        why = (f"chrome exited {res.returncode}" if res.returncode != 0
               else f"only ~{elements} tags (floor {MIN_CAPTURE_TAGS}) — likely a "
                    "block, consent or login wall rather than real content")
        print(f"capture failed, nothing written: {why}", file=sys.stderr)
        if res.stderr.strip():
            print(res.stderr.strip()[:500], file=sys.stderr)
        sys.exit(4)

    #: Other people's API keys do not belong in this repository. A page's
    #: inline config carries several — YouTube ships INNERTUBE_API_KEY,
    #: VOZ_API_KEY, LINK_API_KEY and more to every visitor — and GitHub's
    #: secret scanning raises an alert for each one committed. Nothing here
    #: reads them: a capture exists to match selectors against.
    out.write_text(scrub_keys(res.stdout))
    print(f"{out}  {len(res.stdout)} bytes, ~{elements} tags")
    return out


def check(name: str, app: str, pathname: str, allow_stale: bool = False) -> str:
    page = CAPTURES / f"{name}.html"
    refuse_if_stale(page, allow_stale)
    pack = json.loads((ROOT / "rules" / f"{app}.json").read_text())
    raw = page.read_text(errors="replace")
    raw = re.sub(r"<script\b[^>]*>.*?</script>", "", raw, flags=re.S | re.I)
    raw = re.sub(r"<script\b[^>]*/?>", "", raw, flags=re.I)
    # A saved page can carry its own CSP in a <meta> tag. Left in, it blocks this
    # harness's inline reporter and the run looks like a tool failure rather than
    # what it is — usually a login wall. Strip it before measuring.
    raw = re.sub(r"<meta[^>]+http-equiv=[\"\']?content-security-policy[\"\']?[^>]*>",
                 "", raw, flags=re.I)

    reporter = """
<pre id="utares" style="all:initial;display:block;white-space:pre-wrap"></pre>
<script>
(() => {
  const PACK = __PACK__, PATHNAME = "__PATH__";
  const applies = (c) => !c.paths || !c.paths.length ||
    c.paths.some(p => { try { return new RegExp(p).test(PATHNAME); } catch { return false; } });
  const total = document.getElementsByTagName("*").length || 1;
  const out = ["TOTAL_ELEMENTS " + total];
  for (const c of PACK.controls) {
    if (!applies(c)) { out.push(`SKIP ${c.id}`); continue; }
    const sels = c.selectors || [];
    if (!sels.length) { out.push(`NOSEL ${c.id} (${c.op})`); continue; }
    let hits = 0; const lines = [];
    for (const s of sels) {
      let n = 0, share = 0, err = "";
      try {
        const found = document.querySelectorAll(s);
        n = found.length;
        // Largest single match: a selector hitting thirty small items is doing its
        // job, so the count alone says nothing about whether it is too broad.
        for (const el of found) share = Math.max(share, 1 + el.getElementsByTagName("*").length);
      } catch { err = " BADSEL"; }
      hits += n;
      const pct = (share / total * 100).toFixed(1);
      lines.push(`      ${String(n).padStart(4)}${err}  ${pct.padStart(5)}%  ${s}`);
    }
    out.push(`${hits ? "HIT " : "MISS"} ${c.id} (${c.op}) total=${hits}`);
    out.push(...lines);
  }
  document.getElementById("utares").textContent = out.join("\\n");
})();
</script>
"""
    # json.dumps for the path, and `<` escaped in both, so a pathname with a
    # quote or a rule string containing </script> cannot end the script early.
    safe = lambda text: text.replace("<", "\\u003c")
    reporter = (reporter
                .replace('"__PATH__"', safe(json.dumps(pathname)))
                .replace("__PACK__", safe(json.dumps(pack))))
    harness = CAPTURES / f"harness-{name}.html"
    harness.write_text(raw.replace("</body>", reporter + "</body>", 1)
                       if "</body>" in raw else raw + reporter)

    res = subprocess.run(
        [CHROME, "--headless=new", "--disable-gpu", "--virtual-time-budget=4000",
         "--dump-dom", f"file://{harness}"],
        capture_output=True, text=True, timeout=240,
    )
    m = re.search(r'<pre id="utares"[^>]*>(.*?)</pre>', res.stdout, re.S)
    if not m:
        # Returning a string here meant the caller printed it and exited 0, so a
        # login wall or a reporter that threw recorded as a pass.
        print("no result block: the reporter did not run. The capture is "
              "probably a wall, or the injected script failed to parse.",
              file=sys.stderr)
        sys.exit(1)
    return html_mod.unescape(m.group(1))


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(2)
    if sys.argv[1] == "capture":
        capture(sys.argv[2], sys.argv[3])
    elif sys.argv[1] == "check":
        print(check(sys.argv[2], sys.argv[3], sys.argv[4],
                    allow_stale="--stale" in sys.argv))
    else:
        print(__doc__)
        sys.exit(2)
