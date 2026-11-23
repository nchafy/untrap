"""Round 4: print the side-by-side as a difference table.

Reads /tmp/r4_side_by_side.json. Reports EVERY difference, including ones that
are only a difference of element name or of a property the spec does not name,
because "identical" is the reader's word and not mine.

Usage: python3 -I tools/uat/r4_compare.py
"""

import json
import pathlib

D = json.loads(pathlib.Path("/tmp/r4_side_by_side.json").read_text())
N, O = D["native"], D["ours"]
SPEC_UNSEEN = {int(k): v for k, v in D["spec"]["unseen"].items()}
SPEC_SEEN = tuple(D["spec"]["seen"])

diffs = []


def cmp(label, a, b, note=""):
    same = a == b
    if not same:
        diffs.append((label, a, b, note))
    print("%-5s %-34s native=%-46s ours=%s%s"
          % ("SAME" if same else "DIFF", label, a, b, ("   <- " + note) if note else ""))


print("=== CONTAINER ===")
for k in ("h", "display", "padding", "margin", "backgroundColor",
          "overflowX", "overflowY"):
    cmp("container." + k, N["container"][k], O["container"][k])
print("container width  native=%s ours=%s   <- knowing difference: the row is "
      "the width of the post column it sits in" % (N["container"]["w"], O["container"]["w"]))
print("items rendered   native=%s ours=%s" % (N["items"], O["items"]))

print()
print("=== SCROLLER (not in the spec; the native tray pages with an arrow) ===")
for k in ("tag", "overflowX", "overflowY", "scrollbarWidth", "scrollWidth",
          "clientWidth", "scrollHeight", "clientHeight", "offsetHeight", "h"):
    print("  %-16s native=%-12s ours=%s" % (k, N["scroller"][k], O["scroller"][k]))
print("  our scroller clientHeight == scrollHeight:",
      O["scroller"]["clientHeight"] == O["scroller"]["scrollHeight"],
      "(a space-taking scrollbar would make these differ)")

for state in ("unseen", "seen"):
    n, o = N.get(state), O.get(state)
    print()
    print("=== ITEM, %s ===" % state.upper())
    if not n or not o:
        print("  MISSING: native=%s ours=%s" % (bool(n), bool(o)))
        continue
    print("  label native=%r ours=%r" % (n["label"], o["label"]))
    lw = n["label"].split("Story by ")[-1]
    ow = o["label"].split("Story by ")[-1]
    cmp("label wording (%s)" % state, lw.split(", ")[-1], ow.split(", ")[-1])
    cmp("item element", n["tag"], o["tag"],
        "the spec's item is a div; ours is an <a>")
    for k in ("w", "h", "display", "flexDirection", "alignItems", "margin",
              "padding"):
        cmp("item." + k, n["item"][k], o["item"][k])
    cmp("item.justifyContent", n["item"]["justifyContent"],
        o["item"]["justifyContent"], "not in the spec")
    for k in ("w", "h", "objectFit", "borderRadius"):
        cmp("avatar." + k, n["img"][k], o["img"][k])
    for k in ("borderRadius", "overflow"):
        cmp("avatar.parent." + k, n["img"]["parent"][k], o["img"]["parent"][k])
    print("      avatar loaded native=%s ours=%s   host native=%s ours=%s"
          % (n["img"]["loaded"], o["img"]["loaded"], n["img"]["host"],
             o["img"]["host"]))
    for k in ("w", "h", "tag"):
        cmp("ring." + k, n["ring"][k], o["ring"][k],
            "the spec's ring is a canvas; ours is a masked gradient"
            if k == "tag" else "")
    # ring concentric with the avatar
    for k in ("fontSize", "lineHeight", "fontWeight", "color", "overflow",
              "textOverflow", "whiteSpace", "marginTop", "fontFamily"):
        cmp("name." + k, n["name"][k], o["name"][k])
    cmp("name.maxWidth", n["name"]["maxWidth"], o["name"]["maxWidth"],
        "spec says max-width 100%")
    cmp("name.textAlign", n["name"]["textAlign"], o["name"]["textAlign"],
        "not in the spec")
    print("      name box native=%sx%s ours=%sx%s"
          % (n["name"]["w"], n["name"]["h"], o["name"]["w"], o["name"]["h"]))

    print("  -- ring pixels, %s, 24 angles (R,G,B) --" % state)
    #: An unsampled window must not be printed as a number. Off-viewport clips
    #: come back white, and white-vs-white reads as the two rings agreeing.
    if n["ringPx"].get("error") or o["ringPx"].get("error"):
        print("    NOT SAMPLED  native: %s" % n["ringPx"].get("error"))
        print("    NOT SAMPLED  ours:   %s" % o["ringPx"].get("error"))
        print("    run tools/uat/r5_ring_seen.py for this state")
        continue
    nr, orr = n["ringPx"]["ring"], o["ringPx"]["ring"]
    worst = 0
    worst_at = None
    for deg in range(0, 360, 15):
        a = nr[str(deg)][:3]
        b = orr[str(deg)][:3]
        d = max(abs(x - y) for x, y in zip(a, b))
        if d > worst:
            worst, worst_at = d, deg
        spec = SPEC_UNSEEN.get(deg) if state == "unseen" else list(SPEC_SEEN)
        sd = (max(abs(x - y) for x, y in zip(spec, b)) if spec else None)
        print("    %3sdeg native=%-16s ours=%-16s |d|=%-4s spec=%-16s |spec-ours|=%s%s"
              % (deg, tuple(a), tuple(b), d, tuple(spec) if spec else "-",
                 sd if sd is not None else "-",
                 "   <- spec angle" if deg in SPEC_UNSEEN or state == "seen" else ""))
    print("    worst native-vs-ours channel difference: %s/255 at %sdeg"
          % (worst, worst_at))
    zero = sum(1 for deg in range(0, 360, 15)
               if max(abs(x - y) for x, y in
                      zip(nr[str(deg)][:3], orr[str(deg)][:3])) == 0)
    le5 = sum(1 for deg in range(0, 360, 15)
              if max(abs(x - y) for x, y in
                     zip(nr[str(deg)][:3], orr[str(deg)][:3])) <= 5)
    print("    exactly equal at %s/24 angles, within 5/255 at %s/24" % (zero, le5))

print()
print("=== DIFFERENCES FOUND (%s) ===" % len(diffs))
for label, a, b, note in diffs:
    print("  %-28s native=%-30s ours=%-30s %s" % (label, a, b, note))
