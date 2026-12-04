"""Round 4: prove the extension the browser is running is the tree on disk.

Two independent proofs, because either alone has lied here before:
  - mtime: every source file must predate the launcher's start, or the
    pipe-installed copy in the browser is stale (chrome.runtime.reload drops a
    pipe-installed extension, so a later edit is simply not there).
  - SHA-256: the bytes fetched from chrome-extension://<id>/<path> must equal
    the bytes on disk.
Hash alone cannot catch a file that was edited and then reverted, and mtime
alone cannot catch a launcher pointed at a different tree.

Usage: python3 -I tools/uat/r4_build_proof.py <launcher-pid>
"""
import datetime
import hashlib
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import uta  # noqa: E402

#: The extension this script lives in, so a proof is about the build
#: beside it rather than about whichever checkout was current when it
#: was written.
ROOT = str(Path(__file__).resolve().parents[2])
EXT = open(os.path.expanduser("~/.uta-chrome-profile/.uta-ext-id")).read().strip()

FILES = [
    "manifest.json",
    "rules/bundle.js",
    "src/shared/engine.js",
    "src/content/apply.js",
    "src/shared/probe.js",
    "src/background/sw.js",
    "src/options/options.js",
    "src/options/options.css",
    "src/popup/popup.js",
    "src/popup/popup.html",
    "src/shared/store.js",
]


def launcher_start(pid):
    out = subprocess.run(
        ["ps", "-p", str(pid), "-o", "lstart="], capture_output=True, text=True
    ).stdout.strip()
    if not out:
        raise SystemExit("launcher pid %s is not running -- nothing to prove" % pid)
    return datetime.datetime.strptime(out, "%a %b %d %H:%M:%S %Y").timestamp()


def main():
    pid = sys.argv[1]
    start = launcher_start(pid)
    print("ext id        ", EXT)
    print("launcher start", datetime.datetime.fromtimestamp(start).strftime("%H:%M:%S"))
    print("tree          ", ROOT)
    print()

    t = uta.Tab("chrome-extension://%s/src/options/options.html" % EXT)
    t.activate()
    # The tab is created AT the extension url rather than navigated to it: a
    # hop from about:blank to chrome-extension:// is ERR_BLOCKED_BY_CLIENT. The
    # creation returns before the document exists, and fetching a file from a
    # page that has not loaded raises "TypeError: Failed to fetch", which reads
    # exactly like a missing file.
    if not t.wait_ready():
        t.close()
        raise SystemExit("the options page never finished loading -- nothing was compared")
    bad_hash, newer = [], []
    for f in FILES:
        p = os.path.join(ROOT, f)
        m = os.path.getmtime(p)
        disk = hashlib.sha256(open(p, "rb").read()).hexdigest()
        js = (
            "(async()=>{const r=await fetch('chrome-extension://%s/%s');"
            "const b=await r.arrayBuffer();"
            "const h=await crypto.subtle.digest('SHA-256',b);"
            "return Array.from(new Uint8Array(h)).map(x=>x.toString(16)"
            ".padStart(2,'0')).join('');})()" % (EXT, f)
        )
        got = t.ev(js)
        ok = got == disk
        if not ok:
            bad_hash.append(f)
        if m > start:
            newer.append((f, datetime.datetime.fromtimestamp(m).strftime("%H:%M:%S")))
        print(
            "%-9s mtime %s  %7.0fs before launcher  %s"
            % (
                "MATCH" if ok else "MISMATCH",
                datetime.datetime.fromtimestamp(m).strftime("%H:%M:%S"),
                start - m,
                f,
            )
        )
    print()
    print("files whose bytes differ from the browser's copy:", bad_hash or "none")
    print("files modified AFTER the launcher started:", newer or "none")
    print("VERDICT:", "build on disk == build in browser"
          if not bad_hash and not newer else "STALE BROWSER -- do not measure")
    t.close()


main()
