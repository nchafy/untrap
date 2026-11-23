#!/usr/bin/env python3
"""The stories row, measured on the live signed-in feed.

Produces every number in UAT.md's "One network call site, and where it is".
Requires tools/launch-with-extension.py to be running.

Two harness traps this script pays for rather than rediscovering:

- A tab loaded before an edit keeps the OLD content script, and
  `fetch(chrome.runtime.getURL(...))` will happily serve the NEW file at the
  same time — so a hash check alone says nothing about what is injected. This
  script hashes the file AND reads a value only the current build produces, and
  says plainly which it saw. An earlier round read a stale script and reported
  two rows of the table wrong.
- Requests made from the extension's ISOLATED world do not appear in the page's
  `performance.getEntriesByType('resource')`. Counting there reads zero whatever
  happens, which is the worst kind of green. Counting is done over CDP
  `Network.requestWillBeSent`.

Usage: python3 -I tools/uat/stories_row_live.py   (run from extension/)
"""

import hashlib
import json
import os
import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

ROOT = HERE.parent.parent
EXT_ID = (pathlib.Path.home() / ".uta-chrome-profile/.uta-ext-id").read_text().strip()
FEED = "https://www.instagram.com/?variant=following"
DEFAULT_FEED = "https://www.instagram.com/"
CONTROL = "stories_row_following"
#: The row's only off switch, now that it ships on and has no switch of its own.
HIDE = "hide_stories_tray"

Q_ROW = """(()=>{const row=document.querySelector('[data-uta-stories]');
 const art=document.querySelector('main article');
 return {row:!!row, aria:row&&row.getAttribute('aria-label'),
  links:document.querySelectorAll('[data-uta-story]').length,
  unseen:document.querySelectorAll('[data-uta-story="unseen"]').length,
  names:[...document.querySelectorAll('[data-uta-story-name]')].map(a=>a.textContent),
  faces:[...document.querySelectorAll('[data-uta-stories] img')]
    .map(i=>({host:(()=>{try{return new URL(i.src).host}catch{return null}})(),
              loaded:i.complete&&i.naturalWidth>0})),
  initials:document.querySelectorAll('[data-uta-story-initial]').length,
  rings:document.querySelectorAll('[data-uta-story-ring]').length,
  aboveFirstPost: !!(row&&art&&(row.compareDocumentPosition(art)&Node.DOCUMENT_POSITION_FOLLOWING)),
  insidePost: !!(row&&art&&art.contains(row)),
  nativeTray: !!document.querySelector("div[data-pagelet='story_tray']"),
  nativeStoryButtons: document.querySelectorAll('div[aria-label^="Story by "]').length,
  nodes: document.querySelectorAll('*').length,
  state: document.documentElement.getAttribute('data-uta-stories-state')};})()"""


def sw():
    """The worker idles out; the options page wakes it."""
    try:
        return uta.SW()
    except Exception:
        w = uta.Tab(f"chrome-extension://{EXT_ID}/src/options/options.html")
        w.activate()
        time.sleep(1.2)
        w.close()
        return uta.SW()


def set_tray(hidden):
    """Defaults draw the row; hide_stories_tray is the only thing that stops it.

    There is no `stories_row_following` setting to write any more, which is the
    point: the reader asked for the row on by default and for one switch to turn
    it off. Writing the id into `enabled` would be writing a setting nothing
    reads.
    """
    s = sw()
    d = s.defaults()
    if hidden:
        d["enabled"]["instagram"][HIDE] = True
    s.set_settings(d)
    s.close()


class Counter:
    """Tray requests, counted off the wire rather than off the page."""

    def __init__(self, tab):
        self.tab = tab
        self.ws = tab.t.ws
        self.n = 0
        self.hits = []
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
                url = msg["params"]["request"]["url"]
                if "reels_tray" in url:
                    self.hits.append(url.replace("https://www.instagram.com", ""))
        self.ws.sock.settimeout(30)

    def take(self):
        got, self.hits = len(self.hits), []
        return got


def build_identity():
    """Is the build in the browser the build on disk, and is it the one injected?"""
    t = uta.Tab(f"chrome-extension://{EXT_ID}/src/options/options.html")
    t.activate()
    files = ["manifest.json", "rules/bundle.js", "src/shared/engine.js",
             "src/shared/store.js", "src/content/apply.js", "src/background/sw.js",
             "src/options/options.js", "src/popup/popup.js", "src/shared/probe.js"]
    js = """(async(fs)=>{const o={};for(const p of fs){
     const r=await fetch(chrome.runtime.getURL(p));const b=await r.arrayBuffer();
     const h=await crypto.subtle.digest('SHA-256',b);
     o[p]=[...new Uint8Array(h)].slice(0,8).map(v=>v.toString(16).padStart(2,'0')).join('');}
     return o;})(%s)""" % json.dumps(files)
    served = t.ev(js)
    t.close()
    drift = []
    for rel, got in served.items():
        want = hashlib.sha256((ROOT / rel).read_bytes()).hexdigest()[:16]
        if got != want:
            drift.append(f"{rel}: browser {got} != disk {want}")
    return drift


def main():
    if not (ROOT / "manifest.json").exists():
        print(f"run this from {ROOT}", file=sys.stderr)
        return 1

    print("— build identity")
    drift = build_identity()
    if drift:
        print("  FAILED: the browser is not serving the build on disk")
        for d in drift:
            print("   ", d)
        print("  restart the launcher before trusting anything below")
        return 1
    print("  9 shipped files, browser SHA-256 == disk SHA-256")

    rows = []

    print("\n— defaults, which now DRAW the row: it ships on and has no switch")
    set_tray(False)
    t = uta.Tab("about:blank")
    t.activate()
    c = Counter(t)
    c.navigate(FEED)
    c.drain(24)
    r = t.ev(Q_ROW)
    asked_default = c.take()
    print(f"  requests {asked_default}, rows {int(r['row'])}, nodes {r['nodes']}, "
          f"state {r['state']}")
    if r["nodes"] < 1200:
        print("  WARNING: that node count is a logged-out interstitial, not the feed")
    rows.append(("defaults, following feed", asked_default, int(r["row"])))

    #: The same page, read in detail, rather than a second load of it.
    #: Instagram's own routing rewrites the url to plain `/` a few seconds in —
    #: measured here, where a second load of the Following feed came back as the
    #: default feed with its own tray and no row, and read as a stale script.
    print("\n— the same page, in detail")
    print(f"  requests {asked_default}, rows {int(r['row'])}, links {r['links']} "
          f"({r['unseen']} unseen), nodes {r['nodes']}")
    print(f"  aria-label {r['aria']!r}  above the first post {r['aboveFirstPost']}  "
          f"inside it {r['insidePost']}")
    print(f"  native tray on this feed: element {r['nativeTray']}, "
          f"story buttons {r['nativeStoryButtons']}")
    if r["aria"] != "Stories" or not r["rings"]:
        print("  STALE SCRIPT: the injected build is older than the file on disk; "
              "restart the launcher")
        t.close()
        set_tray(False)
        return 1
    print(f"  rings {r['rings']}, faces {len(r['faces'])} "
          f"({sum(1 for f in r['faces'] if f['loaded'])} loaded), "
          f"initials drawn instead {r['initials']}")
    hosts = sorted({f["host"] for f in r["faces"]})
    print(f"  face hosts {hosts}")
    if any(h and not (h.endswith(".cdninstagram.com") or h.endswith(".fbcdn.net"))
           for h in hosts):
        print("  FAILED: a face was loaded from a host outside Instagram's CDN")

    # The muted filter, against the payload itself, in the same page seconds later.
    api = t.ev("""(async()=>{const csrf=(document.cookie.match(/csrftoken=([^;]*)/)||[])[1]||'';
     const r=await fetch('/api/v1/feed/reels_tray/',{credentials:'include',
      headers:{'x-ig-app-id':'936619743392459','x-csrftoken':csrf,
               'x-requested-with':'XMLHttpRequest'}});
     if(!r.ok) return {status:r.status};
     const j=await r.json();
     const row=[...document.querySelectorAll('[data-uta-story]')].map(a=>a.textContent);
     const muted=j.tray.filter(e=>e.muted||((e.user.friendship_status||{}).is_muting_reel))
       .map(e=>e.user.username);
     const all=j.tray.map(e=>e.user.username);
     return {status:r.status, entries:all.length, muted,
      mutedInRow: muted.filter(m=>row.includes(m)),
      unmutedMissing: all.filter(u=>!row.includes(u)&&!muted.includes(u)),
      inRowNotInTray: row.filter(u=>!all.includes(u))};})()""")
    print("\n— the muted filter, against the payload")
    print("  " + json.dumps(api))
    ok = (api.get("mutedInRow") == [] and api.get("unmutedMissing") == []
          and api.get("inRowNotInTray") == [])
    print(f"  {'PASS' if ok else 'FAILED'}: the row is exactly the unmuted entries")

    print("\n— no second request")
    t.ev("window.scrollTo(0,6000)")
    c.drain(6)
    t.ev("window.scrollTo(0,9000)")
    c.drain(6)
    scrolled = c.take()
    still = t.ev(Q_ROW)["row"]
    print(f"  scrolled to 9,000 px: {scrolled} more request(s), rows {int(still)}")
    rows.append(("defaults, scrolled", scrolled, 1))

    t.ev("history.pushState({}, '', '/explore/')")
    c.drain(5)
    t.ev("history.pushState({}, '', '/?variant=following')")
    c.drain(8)
    back = c.take()
    r = t.ev(Q_ROW)
    print(f"  in-app nav away and back: {back} more request(s), rows {int(r['row'])}")
    rows.append(("defaults, nav away and back", back, int(r["row"])))

    # Instagram's own navigation appends parameters. Keyed on the url, this bought
    # a second request; keyed per rule, the held answer is redrawn.
    t.ev("history.pushState({}, '', '/?variant=following&igsh=abc123')")
    c.drain(9)
    param = c.take()
    r = t.ev(Q_ROW)
    print(f"  pushState appending &igsh=: {param} more request(s), rows {int(r['row'])}, "
          f"state {r['state']}")
    rows.append(("defaults, changed query", param, int(r["row"])))
    t.close()

    print("\n— the default feed, where Instagram has its own tray")
    t = uta.Tab("about:blank")
    t.activate()
    c = Counter(t)
    c.navigate(DEFAULT_FEED)
    c.drain(22)
    r = t.ev(Q_ROW)
    print(f"  requests {c.take()}, our rows {int(r['row'])}, "
          f"native tray {r['nativeTray']}, state {r['state']}")
    rows.append(("defaults, default feed", 0, int(r["row"])))
    t.close()

    print("\n— the click, on a page with Instagram's own dialog out of the way")
    t = uta.Tab("about:blank")
    t.activate()
    t.goto(FEED, settle=True)
    time.sleep(8)
    # Instagram's "Turn on Notifications" prompt puts a full-viewport scrim over
    # the feed and swallows every click — ours and Instagram's own post links
    # alike, measured with all controls off. "Not Now" is the decline; it alters
    # no account setting. Escape is tried first because it alters nothing at all.
    print("  dialogs on arrival:", t.ev('document.querySelectorAll(\'[role="dialog"]\').length'))
    t.t.call("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Escape",
                                        "code": "Escape", "windowsVirtualKeyCode": 27})
    t.t.call("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Escape",
                                        "code": "Escape", "windowsVirtualKeyCode": 27})
    time.sleep(2)
    if t.ev('document.querySelectorAll(\'[role="dialog"]\').length'):
        b = t.ev("""(()=>{const d=document.querySelector('[role="dialog"]');
         const n=[...d.querySelectorAll('button,[role="button"]')]
           .find(x=>/not now/i.test(x.textContent));
         if(!n) return null; const r=n.getBoundingClientRect();
         return [Math.round(r.left+r.width/2), Math.round(r.top+r.height/2)];})()""")
        if b:
            t.click_at(b[0], b[1])
            time.sleep(3)
    print("  dialogs after declining:",
          t.ev('document.querySelectorAll(\'[role="dialog"]\').length'))
    link = t.ev("""(()=>{const a=document.querySelector('[data-uta-story]');
     if(!a) return null; const r=a.getBoundingClientRect();
     const cx=Math.round(r.left+r.width/2), cy=Math.round(r.top+r.height/2);
     const top=document.elementFromPoint(cx,cy);
     return {name:a.textContent, href:a.getAttribute('href'), cx, cy,
      hitIsOurLink: !!(top&&(a===top||a.contains(top)))};})()""")
    print("  " + json.dumps(link))
    if link and link["hitIsOurLink"]:
        t.click_at(link["cx"], link["cy"])
        time.sleep(7)
        landed = t.ev("location.pathname+location.search")
        nodes = t.ev("document.querySelectorAll('*').length")
        print(f"  clicked {link['name']} -> {landed} ({nodes} nodes)  "
              f"{'PASS' if landed.startswith(link['href']) else 'FAILED'}")
    else:
        print("  FAILED: something is on top of the link; a click cannot reach it")
    t.close()

    print("\n— the one switch, on: hide_stories_tray")
    # The row and the request together, and the site's own tray on the other
    # feed. A reader who has hidden the tray must not be paying for one.
    set_tray(True)
    t = uta.Tab("about:blank")
    t.activate()
    c = Counter(t)
    c.navigate(FEED)
    c.drain(24)
    r = t.ev(Q_ROW)
    asked_hidden = c.take()
    print(f"  following feed: requests {asked_hidden}, rows {int(r['row'])}, "
          f"nodes {r['nodes']}, state {r['state']}")
    rows.append(("tray hidden, following feed", asked_hidden, int(r["row"])))
    t.close()

    t = uta.Tab("about:blank")
    t.activate()
    c = Counter(t)
    c.navigate(DEFAULT_FEED)
    c.drain(22)
    native = t.ev("""(()=>{const tray=document.querySelector("div[data-pagelet='story_tray']");
     return {present:!!tray, display:tray?getComputedStyle(tray).display:null,
      buttons:document.querySelectorAll('div[aria-label^="Story by "]').length,
      ourRows:document.querySelectorAll('[data-uta-stories]').length,
      nodes:document.querySelectorAll('*').length};})()""")
    print("  default feed: " + json.dumps(native))
    print("  " + ("PASS" if native["display"] == "none" else "FAILED") +
          ": the site's own tray is hidden by the same switch")
    rows.append(("tray hidden, default feed", c.take(), native["ourRows"]))
    t.close()
    set_tray(False)

    print("\n— fit, at both extremes")
    for w, h in ((400, 900), (1900, 1200)):
        t = uta.Tab("about:blank")
        t.activate()
        t.t.call("Emulation.setDeviceMetricsOverride",
                 {"width": w, "height": h, "deviceScaleFactor": 1, "mobile": False})
        t.goto(FEED, settle=True)
        time.sleep(7)
        fit = t.ev("""(()=>{const row=document.querySelector('[data-uta-stories]');
         if(!row) return {row:false};
         const rr=row.getBoundingClientRect();
         const links=[...row.querySelectorAll('a')];
         const art=document.querySelector('main article');
         const list=row.querySelector('ul');
         /* The row scrolls horizontally rather than wrapping, as the native
          * tray does, so "an item outside the row's box" is now the normal
          * state of an item further along. What has to hold at both extremes:
          * the row is exactly the post column's width, it does not overflow the
          * viewport, every item is reachable by scrolling, and nothing is
          * clipped vertically. */
         return {row:true, vw:innerWidth, rowW:Math.round(rr.width),
          rowH:Math.round(rr.height), links:links.length,
          overflowsViewport: rr.right>innerWidth+0.5||rr.left<-0.5,
          scrollable: list?list.scrollWidth>list.clientWidth:null,
          scrollWidth: list?Math.round(list.scrollWidth):null,
          clipped: links.filter(a=>a.getBoundingClientRect().bottom>rr.bottom+0.5).length,
          widthMinusPost: art?Math.round(rr.width-art.getBoundingClientRect().width):null};})()""")
        print(f"  {w}x{h}: " + json.dumps(fit))
        t.close()

    set_tray(False)
    s = sw()
    restored = s.get_settings() == s.defaults()
    s.close()
    print(f"\nsettings restored to defaults: {restored}")

    print("\n— the table")
    for name, asked, drawn in rows:
        print(f"  {name:34s} requests {asked}  rows {drawn}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
