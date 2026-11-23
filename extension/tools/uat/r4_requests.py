"""Round 4, item 8: every request and host per load, with counts.

Reads the json the behaviour and hide arms already wrote, so the table is the
same measurement that produced the verdicts rather than a fresh one that could
disagree with it.

Usage: python3 -I tools/uat/r4_requests.py
"""

import json
import pathlib

B = json.loads(pathlib.Path("/tmp/r4_behaviour.json").read_text())
H = json.loads(pathlib.Path("/tmp/r4_hide.json").read_text())


def hosts_of(rec):
    return rec.get("requests", rec).get("hosts", {}) \
        if "requests" in rec else rec.get("hosts", {})


print("=== PER LOAD: total requests, reels_tray, and the hosts ===")
print("%-30s %-7s %-11s %-10s %s"
      % ("arm", "total", "reels_tray", "cdn imgs", "hosts (count)"))
rows = []
for rec in B:
    s = rec["requests"]
    rows.append((rec["arm"], s["total"], s["reels_tray"], s["cdn_images"],
                 s["hosts"], s.get("from_extension", []), s.get("fbcdn", [])))
for rec in H:
    rows.append(("[hide run] " + rec["arm"], rec["total"], rec["reels_tray"],
                 rec["cdn_images"], rec["hosts"], None, None))

for arm, total, tray, cdn, hosts, ext, fb in rows:
    hs = ", ".join("%s=%s" % (k, v) for k, v in
                   sorted(hosts.items(), key=lambda kv: -kv[1]))
    print("%-30s %-7s %-11s %-10s %s" % (arm[:30], total, tray, cdn, hs))

print()
print("=== REQUESTS ATTRIBUTED TO THE EXTENSION (off-extension urls only) ===")
for rec in B:
    ext = rec["requests"].get("from_extension", [])
    print("%-30s %s" % (rec["arm"][:30], len(ext)))
    for e in ext:
        print("      %-7s %-5s %s" % (e["type"], e["status"], e["url"]))

print()
print("=== fbcdn.net, by arm ===")
for rec in B:
    fb = rec["requests"].get("fbcdn", [])
    if fb:
        print("%-30s %s request(s); first host %s"
              % (rec["arm"][:30], len(fb), fb[0].split("/")[2]))
print("  (whether any of these came from the extension is answered by the")
print("   from_extension list above, which is what attribution requires)")

print()
print("=== DISTINCT HOSTS SEEN ACROSS EVERY ARM ===")
allh = {}
for _, _, _, _, hosts, _, _ in rows:
    for k, v in hosts.items():
        allh[k] = allh.get(k, 0) + v
for k, v in sorted(allh.items(), key=lambda kv: -kv[1]):
    print("  %-46s %s" % (k, v))
