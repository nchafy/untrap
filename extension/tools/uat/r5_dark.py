"""Round 5: the row on a dark feed, against Instagram's own tray on a dark feed.

The row ships one hardcoded palette and there is no `prefers-color-scheme`
anywhere in src/. The question an adversarial pass raised is whether the names
and the seen ring are still Instagram's own values when the reader's theme is
dark. Measured with `Emulation.setEmulatedMedia`, which is what Instagram's own
stylesheet reads.

Reported: the feed's background, and the username colour per state in each
tray, plus the WCAG 2.x contrast of each name against the background it is
painted on.

Usage: python3 -I tools/uat/r5_dark.py   (from extension/)
"""

import json
import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

JS = r"""
((itemSel, nameSel) => {
  const items = [...document.querySelectorAll(itemSel)];
  if (!items.length) return { error: "no items" };
  const nameOf = (item) => nameSel.startsWith("[")
    ? item.querySelector(nameSel)
    : [...item.querySelectorAll(nameSel)]
        .filter((e) => e.children.length === 0 && e.textContent.trim()).pop();
  const state = (e) => {
    const l = e.getAttribute("aria-label") || "";
    return l.endsWith(", not seen") ? "unseen"
         : l.endsWith(", seen") ? "seen" : "unknown";
  };
  const out = {};
  for (const e of items) {
    const n = nameOf(e);
    if (!n) continue;
    (out[state(e)] = out[state(e)] || new Set()).add(getComputedStyle(n).color);
  }
  const bgOf = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (c && c !== "rgba(0, 0, 0, 0)" && c !== "transparent") return c;
    }
    return getComputedStyle(document.body).backgroundColor;
  };
  const res = {};
  for (const k of Object.keys(out)) res[k] = [...out[k]];
  return {
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
    darkMatches: matchMedia("(prefers-color-scheme: dark)").matches,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    rowBg: bgOf(items[0]),
    names: res,
  };
})(%s, %s)
"""


def lum(rgb):
    def ch(v):
        v /= 255.0
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = (ch(x) for x in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def parse(c):
    nums = [float(x) for x in c.replace("rgba", "").replace("rgb", "")
            .strip("() ").split(",")[:3]]
    return tuple(int(n) for n in nums)


def contrast(a, b):
    la, lb = lum(parse(a)), lum(parse(b))
    hi, lo = max(la, lb), min(la, lb)
    return round((hi + 0.05) / (lo + 0.05), 2)


def measure(url, sels, settle, dark):
    t = uta.Tab("about:blank")
    try:
        t.t.call("Emulation.setEmulatedMedia", {"features": [
            {"name": "prefers-color-scheme", "value": "dark" if dark else "light"}]})
        t.activate()
        t.goto(url, settle=True)
        time.sleep(settle)
        return t.ev(JS % tuple(json.dumps(s) for s in sels))
    finally:
        t.close()


def main():
    sw = uta.SW()
    sw.set_settings(sw.defaults())
    sw.close()
    out = {}
    for dark in (False, True):
        tag = "dark" if dark else "light"
        n = measure("https://www.instagram.com/",
                    ["div[aria-label^='Story by ']", "div,span"], 14, dark)
        o = measure("https://www.instagram.com/?variant=following",
                    ["[data-uta-story]", "[data-uta-story-name]"], 16, dark)
        out[tag] = {"native": n, "ours": o}
        print()
        print("==", tag)
        for who, g in (("native", n), ("ours", o)):
            if g.get("error"):
                print("  %s: %s" % (who, g["error"]))
                continue
            print("  %-7s darkMatches=%-5s bodyBg=%-22s rowBg=%s"
                  % (who, g["darkMatches"], g["bodyBg"], g["rowBg"]))
            for st, cols in sorted(g["names"].items()):
                for c in cols:
                    print("      %-7s %-22s contrast vs rowBg %s"
                          % (st, c, contrast(c, g["rowBg"])))
    pathlib.Path("/tmp/r5_dark.json").write_text(json.dumps(out, indent=1))
    print()
    print("written /tmp/r5_dark.json")


main()
