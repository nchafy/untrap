"""Round 4: the seen-ring comparison, the name box, and the spec's own angles.

The spec's seven unseen stops are reproduced by BOTH trays under one consistent
convention offset: the spec's sampler put 0deg at 3 o'clock (standard math
axes, x=cos, y=sin, and y grows downward on screen), while this one puts 0deg
at 12 o'clock and runs clockwise (CSS conic-gradient). So spec theta is this
file's theta - 90. The offset is applied once, to the NATIVE ring as well as to
ours, which is what makes it a convention and not a fudge: if it were a fudge
the native tray would not match the spec either.

Usage: python3 -I tools/uat/r4_compare2.py
"""

import json
import pathlib

D = json.loads(pathlib.Path("/tmp/r4_side2.json").read_text())
N, O = D["native"], D["ours"]

SPEC_UNSEEN = {0: (224, 1, 171), 90: (255, 160, 0), 135: (255, 203, 0),
               180: (255, 162, 0), 225: (255, 44, 67), 270: (223, 0, 170),
               315: (211, 0, 197)}
SPEC_SEEN = (219, 223, 228)
OFFSET = 90  # spec 0deg == this file's 90deg


def d3(a, b):
    return max(abs(x - y) for x, y in zip(a[:3], b[:3]))


print("=== SPEC's SEVEN UNSEEN STOPS, against both trays ===")
print("    (spec angle + %sdeg = sample angle in this file's convention)" % OFFSET)
nworst = oworst = 0
for sdeg, want in sorted(SPEC_UNSEEN.items()):
    k = str((sdeg + OFFSET) % 360)
    nat = N["unseenRing"][k][:3]
    our = O["unseenRing"][k][:3]
    nworst = max(nworst, d3(want, nat))
    oworst = max(oworst, d3(want, our))
    print("  spec %3sdeg %-16s native %-16s |d|=%-3s   ours %-16s |d|=%s"
          % (sdeg, want, tuple(nat), d3(want, nat), tuple(our), d3(want, our)))
print("  worst spec-vs-native %s/255   worst spec-vs-ours %s/255" % (nworst, oworst))
print("  spec's 45deg (the note says it is an antialiasing artefact, not a stop):")
k = str((45 + OFFSET) % 360)
print("    native %s  ours %s  alpha native %s ours %s"
      % (tuple(N["unseenRing"][k][:3]), tuple(O["unseenRing"][k][:3]),
         N["unseenRing"][k][3], O["unseenRing"][k][3]))

print()
print("=== SEEN RING, 24 angles ===")
print("  native label %r   ours label %r" % (N.get("seenLabel"), O.get("seenLabel")))
worst = worst_at = 0
nspec = ospec = 0
for deg in range(0, 360, 15):
    k = str(deg)
    nat, our = N["seenRing"][k][:3], O["seenRing"][k][:3]
    dd = d3(nat, our)
    if dd > worst:
        worst, worst_at = dd, deg
    nspec = max(nspec, d3(SPEC_SEEN, nat))
    ospec = max(ospec, d3(SPEC_SEEN, our))
    print("  %3sdeg native=%-16s ours=%-16s |native-ours|=%-3s |spec-ours|=%s"
          % (deg, tuple(nat), tuple(our), dd, d3(SPEC_SEEN, our)))
print("  worst native-vs-ours %s/255 at %sdeg" % (worst, worst_at))
print("  worst spec(%s)-vs-native %s/255 ; spec-vs-ours %s/255"
      % (SPEC_SEEN, nspec, ospec))
rng = lambda rows: (min(min(r[:3]) for r in rows), max(max(r[:3]) for r in rows))
print("  our seen ring is FLAT (no gradient): channel range over 24 angles =",
      rng([O["seenRing"][str(d)] for d in range(0, 360, 15)]),
      "  native:", rng([N["seenRing"][str(d)] for d in range(0, 360, 15)]))

print()
print("=== RING CONCENTRICITY WITH THE AVATAR (css px, ring centre - avatar centre) ===")
for k, g in (("native", N), ("ours", O)):
    offs = [r["ringOffset"] for r in g["rows"] if r["ringOffset"]]
    boxes = set(tuple(r["ringBox"]) for r in g["rows"] if r["ringBox"])
    print("  %-7s max |dx| %s  max |dy| %s   ring boxes %s"
          % (k, max(abs(o[0]) for o in offs), max(abs(o[1]) for o in offs), boxes))

print()
print("=== NAME BOX, every item ===")
for k, g in (("native", N), ("ours", O)):
    rows = g["rows"]
    ws = sorted(set(r["nameW"] for r in rows))
    print("  %-7s item count %-3s name widths %s" % (k, len(rows), ws))
    print("          ellipsised: %s of %s   %s"
          % (sum(1 for r in rows if r["ellipsised"]), len(rows),
             [r["text"] for r in rows if r["ellipsised"]]))
    longest = max(rows, key=lambda r: len(r["text"] or ""))
    print("          longest text %r  nameW %s  scrollW %s clientW %s ellipsised %s"
          % (longest["text"], longest["nameW"], longest["nameScrollW"],
             longest["nameClientW"], longest["ellipsised"]))
print("  native name box grows to its text (max-width 100%% of a 90px item);")
print("  ours is a fixed box. Widths above say where each one starts to clip.")

print()
print("=== EXTRA ATTRIBUTES ON OUR ITEM THAT NATIVE HAS NO EQUIVALENT OF ===")
print("  ours title=%r href=%r" % (O["rows"][0]["title"], O["rows"][0]["href"]))
print("  native title=%r href=%r" % (N["rows"][0]["title"], N["rows"][0]["href"]))
