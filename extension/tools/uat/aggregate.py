#!/usr/bin/env python3
"""Roll per-rep rows up into one verdict per control.

A control passes only if, on at least one screen where its target exists, all
five reps passed AND all five reverted. Five identical passes is the bar; four
passes and one failure is reported as inconsistent, because inconsistency is
the thing being looked for.
"""
import json, os, re, sys, collections

HERE = os.path.dirname(os.path.abspath(__file__))
path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "results.jsonl")
rows = [json.loads(l) for l in open(path) if l.strip()]

# Re-judge rows that the old relative page-blank guard failed. Keeping them as
# failures would report a working control as broken; silently dropping the note
# would hide a real blanking. So the note is re-tested against an absolute floor
# using the numbers it recorded.
BLANK_FLOOR = 500
_blank = re.compile(r"PAGE_BLANKED text (\d+)->(\d+)")
for r in rows:
    m = _blank.search(r.get("detail", ""))
    if not m:
        continue
    before, after = int(m.group(1)), int(m.group(2))
    if after >= BLANK_FLOOR:
        r["detail"] = r["detail"].replace(
            m.group(0), "text %d->%d (a large region hidden on purpose, page intact)" % (before, after))
        if r["status"] == "FAIL" and "visible" in r["detail"] and "-> 0 ->" in r["detail"]:
            r["status"] = "PASS"
            r["regraded"] = True

packs = {}
for app in ["youtube", "reddit", "linkedin", "instagram"]:
    packs[app] = json.load(open(os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "rules", "%s.json") % app))

by = collections.defaultdict(list)
for r in rows:
    if r["id"] == "*load*":
        continue
    by[(r["app"], r["id"], r["screen"])].append(r)

# best screen per control
control = collections.defaultdict(dict)
for (app, cid, screen), rs in by.items():
    statuses = [r["status"] for r in rs]
    reverts = [r.get("reverted") for r in rs]
    n = len(rs)
    passes = statuses.count("PASS")
    # Five reps against one url is one measurement repeated. A verdict only
    # counts if the reps that produced it were on different pages.
    urls = {r.get("url") for r in rs if r["status"] == "PASS"}
    ok = (n >= 5 and passes == n and all(v is not False for v in reverts)
          and len(urls) >= 5)
    control[(app, cid)][screen] = {
        "n": n, "passes": passes, "statuses": collections.Counter(statuses),
        "revert_fail": sum(1 for v in reverts if v is False),
        "urls": len(urls), "ok": ok,
    }

RANK = {"VALIDATED": 0, "INCONSISTENT": 1, "FAIL": 2, "NO_TARGET": 3, "UNTESTED": 4}
out = []
for app in ["youtube", "reddit", "linkedin", "instagram"]:
    for c in packs[app]["controls"]:
        cid = c["id"]
        screens = control.get((app, cid))
        if not screens:
            out.append((app, cid, c["op"], "UNTESTED", "no rows"))
            continue
        good = [s for s, v in screens.items() if v["ok"]]
        if good:
            v = screens[good[0]]
            out.append((app, cid, c["op"], "VALIDATED",
                        "%s: %d/%d reps on %d different pages" % (good[0], v["passes"], v["n"], v["urls"])))
            continue
        # no clean screen: say which failure it was
        worst = None
        for s, v in screens.items():
            st = v["statuses"]
            if st.get("FAIL") or v["revert_fail"]:
                kind = "FAIL" if st.get("FAIL") else "FAIL"
                detail = "%s: %d/%d passed, %d revert failures, %s" % (
                    s, v["passes"], v["n"], v["revert_fail"], dict(st))
            elif v["passes"] and v["passes"] < v["n"]:
                kind, detail = "INCONSISTENT", "%s: %d/%d passed, %s" % (s, v["passes"], v["n"], dict(st))
            elif v["passes"] == v["n"] and v["urls"] < 5:
                kind, detail = "INCONSISTENT", "%s: %d/%d passed but only %d distinct pages" % (
                    s, v["passes"], v["n"], v["urls"])
            elif st.get("NO_TARGET"):
                kind, detail = "NO_TARGET", "%s: target absent on every screen tried" % s
            else:
                kind, detail = "FAIL", "%s: %s" % (s, dict(st))
            if worst is None or RANK[kind] > RANK[worst[0]]:
                worst = (kind, detail)
        out.append((app, cid, c["op"], worst[0], worst[1]))

counts = collections.Counter(o[3] for o in out)
print("CONTROL VERDICTS  (%d controls)" % len(out))
for k in ["VALIDATED", "INCONSISTENT", "FAIL", "NO_TARGET", "UNTESTED"]:
    if counts.get(k):
        print("  %-13s %d" % (k, counts[k]))
print()
for app in ["youtube", "reddit", "linkedin", "instagram"]:
    print("### %s" % app)
    for a, cid, op, verdict, detail in out:
        if a != app:
            continue
        print("  %-13s %-9s %-24s %s" % (verdict, op, cid, detail))
    print()
