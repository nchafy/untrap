"""Round 5: is the row's order the payload's order, or Instagram's whim?

r4_muted_failopen.py reports "order preserved: False" while every unmuted
account is present and the unseen set agrees exactly. That comparison holds
only if two calls to /api/v1/feed/reels_tray/ in one session return the same
order: the harness fetches the payload ITSELF, so a tray whose order varies
per call makes the mismatch the endpoint's and not the row's.

Measured by calling the endpoint twice from the page and comparing.

Usage: python3 -I tools/uat/r5_order.py   (from extension/)
"""

import json
import sys
import pathlib
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

JS = r"""
(async () => {
  const get = async () => {
    const r = await fetch("/api/v1/feed/reels_tray/", {
      credentials: "include",
      headers: { "X-IG-App-ID": "936619743392459" },
    });
    const j = await r.json();
    return (j.tray || []).map((e) => e.user && e.user.username);
  };
  const a = await get();
  await new Promise((r) => setTimeout(r, 1200));
  const b = await get();
  const row = [...document.querySelectorAll("[data-uta-story-name]")]
    .map((e) => e.textContent);
  const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
  return {
    callA: a, callB: b, row: row,
    twoCallsAgreeOnOrder: same(a, b),
    sameSet: JSON.stringify([...a].sort()) === JSON.stringify([...b].sort()),
    rowIsSubsequenceOfA: (() => {
      let i = 0;
      for (const u of a) if (u === row[i]) i++;
      return i === row.length;
    })(),
  };
})()
"""


def main():
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto("https://www.instagram.com/?variant=following", settle=True)
        time.sleep(16)
        g = t.ev(JS)
    finally:
        t.close()
    print("two calls agree on order:", g["twoCallsAgreeOnOrder"])
    print("two calls carry the same set:", g["sameSet"])
    print("the row is a subsequence of call A:", g["rowIsSubsequenceOfA"])
    print("call A:", g["callA"])
    print("call B:", g["callB"])
    print("row   :", g["row"])
    pathlib.Path("/tmp/r5_order.json").write_text(json.dumps(g, indent=1))


main()
