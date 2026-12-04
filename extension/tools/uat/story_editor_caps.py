#!/usr/bin/env python3
"""What can the reader actually DO in the story editor the extension opens?

Reported 2026-12-04: the photo cannot be moved, and no second photo can be
added. Three candidate causes, and they need telling apart before anything is
built:

  touch        dragging a photo is a touch gesture, and a desktop popup reports
               `navigator.maxTouchPoints === 0`; the editor may not wire a
               mouse at all
  the input    the input the flow uses may simply not take more than one file
  the editor   Instagram's mobile WEB editor may offer less than its app does,
               in which case nothing here can add it

Reported: every control the editor exposes, every file input and whether it
takes multiples, the touch capability, and whether a pointer drag on the canvas
changes anything.

The window is opened through the extension, so this is the state the reader is
actually in. Nothing is posted.

Usage: python3 -I tools/uat/story_editor_caps.py
"""
import base64
import json
import sys
import time
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

EXT_ID = Path.home().joinpath(".uta-chrome-profile/.uta-ext-id")


def png(width=1080, height=1920, rgb=(43, 108, 176)):
    def chunk(tag, data):
        return (len(data).to_bytes(4, "big") + tag + data +
                (zlib.crc32(tag + data) & 0xFFFFFFFF).to_bytes(4, "big"))
    ihdr = (width.to_bytes(4, "big") + height.to_bytes(4, "big") +
            bytes([8, 2, 0, 0, 0]))
    row = b"\x00" + bytes(rgb) * width
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) +
            chunk(b"IDAT", zlib.compress(row * height, 6)) + chunk(b"IEND", b""))


CAPS = r"""
(() => {
  const name = (el) =>
    (el.getAttribute("aria-label") || (el.innerText || "").trim()).slice(0, 36);
  const controls = [...document.querySelectorAll(
    'button,[role="button"],[role="menuitem"],[role="tab"],a[href],input,label'
  )].map((el) => ({
    tag: el.tagName.toLowerCase(),
    name: name(el),
    type: el.getAttribute("type") || null,
  })).filter((c) => c.name || c.type === "file");

  const inputs = [...document.querySelectorAll("input")].map((i) => ({
    type: i.type,
    accept: i.getAttribute("accept") || "",
    multiple: !!i.multiple,
    hidden: i.offsetParent === null,
  }));

  //: The surface the photo is drawn on, so a drag can be aimed at it.
  const canvases = [...document.querySelectorAll("canvas")].map((c) => {
    const r = c.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height),
             x: Math.round(r.left + r.width / 2),
             y: Math.round(r.top + r.height / 2) };
  }).filter((c) => c.w > 100);

  return JSON.stringify({
    at: location.pathname,
    //: Can the page believe a finger exists at all?
    maxTouchPoints: navigator.maxTouchPoints,
    hasOnTouchStart: "ontouchstart" in window,
    pointerCoarse: matchMedia("(pointer: coarse)").matches,
    anyHover: matchMedia("(any-hover: hover)").matches,
    orientation: (screen.orientation || {}).type || null,
    controls,
    inputs,
    canvases,
    text: (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 200),
  });
})()
"""


def wake(tries=6):
    ext = EXT_ID.read_text().strip()
    for _ in range(tries):
        try:
            return uta.SW(), ext
        except Exception:
            try:
                p = uta.Tab(f"chrome-extension://{ext}/src/options/options.html")
                p.activate()
                time.sleep(3)
                p.close()
            except Exception:
                pass
            time.sleep(2)
    sys.exit("the service worker never started")


def main():
    sw, ext = wake()
    if sw.ev("typeof openStoryComposer") != "function":
        sw.close()
        sys.exit("  STALE WORKER: load a copy with UTA_EXT=<copy>.")
    ver = sw.ev("chrome.runtime.getManifest().version")
    print(f"  extension {ext} at {ver}")

    b64 = base64.b64encode(png()).decode()
    opened = json.loads(sw.ev(
        "openStoryComposer(" + json.dumps(
            {"name": "story.png", "type": "image/png", "b64": b64}) + ")"
        ".then((r) => JSON.stringify({ ok: true, ...r }))"
        ".catch((e) => JSON.stringify({ ok: false, error: String(e) }))",
        timeout=60))
    if not opened.get("ok"):
        sw.close()
        return [f"the composer did not open: {opened.get('error')}"]
    tab = opened["tabId"]
    time.sleep(22)

    def read(js):
        return json.loads(sw.ev(
            "chrome.scripting.executeScript({ target: { tabId: " + str(tab) +
            " }, world: 'MAIN', func: " + js.strip()[1:-3] + " })"
            ".then((r) => (r && r[0] && r[0].result) ||"
            " JSON.stringify({ error: 'no result' }))"
            ".catch((e) => JSON.stringify({ error: String(e) }))", timeout=60))

    caps = read(CAPS)
    if caps.get("error"):
        sw.ev(f"chrome.tabs.remove({tab})")
        sw.close()
        return [f"could not read the editor: {caps['error']}"]

    print(f"\n  at {caps['at']!r}, orientation {caps['orientation']!r}")
    print(f"  touch: maxTouchPoints={caps['maxTouchPoints']} "
          f"ontouchstart={caps['hasOnTouchStart']} "
          f"pointer:coarse={caps['pointerCoarse']} any-hover={caps['anyHover']}")
    print(f"\n  controls the editor offers ({len(caps['controls'])}):")
    for c in caps["controls"]:
        print(f"      <{c['tag']}{'' if not c['type'] else ' type=' + c['type']}> "
              f"{c['name']!r}")
    print(f"\n  inputs ({len(caps['inputs'])}):")
    for i in caps["inputs"]:
        print(f"      type={i['type']} accept={i['accept'][:44]!r} "
              f"multiple={i['multiple']} hidden={i['hidden']}")
    print(f"\n  canvases: {caps['canvases']}")
    print(f"  text: {caps['text'][:140]!r}")

    #: Does a pointer drag move anything? Compared by the canvas's own pixels,
    #: because a transform on a wrapper would not show in geometry.
    if caps["canvases"]:
        c = caps["canvases"][0]
        before = read("""
        (() => {
          const cv = document.querySelector("canvas");
          try { return JSON.stringify({ data: cv.toDataURL().slice(0, 64) }); }
          catch (e) { return JSON.stringify({ data: null, why: String(e.name) }); }
        })()""")
        sw.ev(f"""chrome.debugger === undefined ? null : null""")
        #: Drag with real input events, through the page's own listeners.
        read("""
        (() => {
          const cv = document.querySelector("canvas");
          const r = cv.getBoundingClientRect();
          const x = r.left + r.width / 2, y = r.top + r.height / 2;
          const opts = (cx, cy) => ({ bubbles: true, cancelable: true,
            clientX: cx, clientY: cy, pointerId: 1, isPrimary: true,
            pointerType: "mouse", button: 0, buttons: 1 });
          cv.dispatchEvent(new PointerEvent("pointerdown", opts(x, y)));
          cv.dispatchEvent(new MouseEvent("mousedown", opts(x, y)));
          for (let i = 1; i <= 10; i++) {
            const nx = x, ny = y - i * 12;
            cv.dispatchEvent(new PointerEvent("pointermove", opts(nx, ny)));
            cv.dispatchEvent(new MouseEvent("mousemove", opts(nx, ny)));
          }
          cv.dispatchEvent(new PointerEvent("pointerup", opts(x, y - 120)));
          cv.dispatchEvent(new MouseEvent("mouseup", opts(x, y - 120)));
          return JSON.stringify({ dragged: true });
        })()""")
        time.sleep(3)
        after = read("""
        (() => {
          const cv = document.querySelector("canvas");
          try { return JSON.stringify({ data: cv.toDataURL().slice(0, 64) }); }
          catch (e) { return JSON.stringify({ data: null, why: String(e.name) }); }
        })()""")
        print(f"\n  a pointer drag of 120px up the canvas:")
        if before.get("data") and after.get("data"):
            print(f"    canvas pixels changed: {before['data'] != after['data']}")
        else:
            print(f"    could not read the canvas "
                  f"({before.get('why') or after.get('why')}) — tainted by the "
                  f"photo's own origin, so pixels cannot settle this")

    sw.ev(f"chrome.tabs.remove({tab})")
    sw.close()

    bad = []
    movable = [c for c in caps["controls"]
               if any(w in c["name"].lower()
                      for w in ("add", "sticker", "text", "draw", "crop",
                                "music", "layout"))]
    multi = [i for i in caps["inputs"] if i["multiple"]]
    print("\n  ---- what the editor offers ----")
    print(f"  editing affordances: {[c['name'] for c in movable] or 'none'}")
    print(f"  any input taking several files: {bool(multi)}")
    if caps["maxTouchPoints"] == 0:
        print("  the page believes there is NO touch device "
              "(maxTouchPoints=0), which is the first thing to try if dragging "
              "is meant to work")
    return bad


if __name__ == "__main__":
    out = main()
    if out:
        for b in out:
            print(f"  BAD: {b}")
    sys.exit(1 if out else 0)
