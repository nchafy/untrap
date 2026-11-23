#!/usr/bin/env python3
"""What do the faces cost on the wire, per load of the Following feed?

The behaviour layer is torn down and rebuilt on every navigation settle — three
times on a real load — and each rebuild builds new <img> elements. If each
rebuild went to the network the row would cost three times what the README says.
Counted over CDP, with cache hits counted separately, and compared against the
same page with the tray hidden.

Usage: python3 -I tools/uat/face_cost.py   (from extension/)
"""
import json
import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

FEED = "https://www.instagram.com/?variant=following"
HIDE = "hide_stories_tray"


class Wire:
    """Every request the page makes, by kind, counted off the protocol."""

    def __init__(self, tab):
        self.ws = tab.t.ws
        self.n = 0
        self.sent = []
        self.cached = []
        self._send("Network.enable")

    def _send(self, method, params=None):
        self.n += 1
        self.ws.send(json.dumps({"id": self.n, "method": method, "params": params or {}}))

    def navigate(self, url):
        self._send("Page.navigate", {"url": url})

    def drain(self, seconds):
        end = time.time() + seconds
        self.ws.sock.settimeout(0.5)
        while time.time() < end:
            try:
                msg = json.loads(self.ws.recv())
            except Exception:
                continue
            if msg.get("method") == "Network.requestWillBeSent":
                self.sent.append((msg["params"]["requestId"],
                                  msg["params"]["request"]["url"]))
            elif msg.get("method") == "Network.requestServedFromCache":
                self.cached.append(msg["params"]["requestId"])
        self.ws.sock.settimeout(30)

    def report(self, needle):
        hit = [(rid, url) for rid, url in self.sent if needle in url]
        cached = [rid for rid, _ in hit if rid in self.cached]
        return {"requests": len(hit), "distinct": len({url for _, url in hit}),
                "from_cache": len(cached)}


def run(hidden):
    s = uta.SW()
    d = s.defaults()
    if hidden:
        d["enabled"]["instagram"][HIDE] = True
    s.set_settings(d)
    s.close()
    t = uta.Tab("about:blank")
    try:
        t.activate()
        w = Wire(t)
        w.navigate(FEED)
        w.drain(26)
        row = t.ev("""(()=>({
          rows: document.querySelectorAll('[data-uta-stories]').length,
          items: document.querySelectorAll('[data-uta-story]').length,
          imgs: document.querySelectorAll('[data-uta-stories] img').length,
          nodes: document.querySelectorAll('*').length}))()""")
        return {"tray": w.report("reels_tray"),
                "faces": w.report("cdninstagram.com"), "row": row}
    finally:
        t.close()


def main():
    for hidden in (False, True):
        got = run(hidden)
        print(("hide_stories_tray ON " if hidden else "defaults            ") +
              json.dumps(got))
    s = uta.SW()
    s.set_settings(s.defaults())
    ok = s.get_settings() == s.defaults()
    s.close()
    print(f"settings restored to defaults: {ok}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
