#!/usr/bin/env python3
"""Run test/apply.test.html with real, trusted input.

Why a driver rather than `--dump-dom`: the gesture mark now ignores untrusted
events, and a page cannot forge one. `isTrusted` is LegacyUnforgeable, measured
here on Chrome 157.0.8103.79 — `Object.defineProperty` throws "Cannot redefine
property: isTrusted", a subclass getter is shadowed by the instance's own
property, and `HTMLElement.click()` reports `isTrusted: false`. So a suite that
can only dispatch synthetic events can no longer press anything, and every
gesture check in it would pass for the wrong reason.

Chrome's own input injection is the only source of a trusted press. This opens
the page over the DevTools protocol and services the press requests the page
writes to `document.documentElement.dataset.utaPress`:

  key   — focus the element in the page, then Input.dispatchKeyEvent. No
          geometry, so nothing can be covered or scrolled out of reach.
  mouse — Input.dispatchMouseEvent at the element's centre, which is what the
          repair needs: it asks whether the press landed on the media, and only
          a real pointer carries coordinates.

Harness honesty: a page that never reports, a selector that resolves to
nothing, a mouse press that lands on the wrong element, and a run that services
no press at all are all failures here. A driver that silently serviced nothing
would report a green suite that pressed nothing.

Usage: python3 -I test/drive-apply.py [page.html]
"""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
CHROME = os.environ.get(
    "CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
#: The page reports within this; it rebuilds the behaviour layer several times,
#: each rebuild has to settle, and one case waits out the viewer's 8 s media
#: timeout.
PAGE_TIMEOUT = 180.0
POLL = 0.01
#: Modifier key: it marks a gesture like any other keydown, and no control in
#: the suite reads it. Space and the arrows are swallowed by the swipe guard.
GESTURE_KEY = {"key": "Shift", "code": "ShiftLeft", "windowsVirtualKeyCode": 16,
               "nativeVirtualKeyCode": 16}


def launch(page_url, profile):
    args = [CHROME, "--headless=new", "--disable-gpu", "--no-first-run",
            "--no-default-browser-check", "--remote-debugging-port=0",
            f"--user-data-dir={profile}", "--window-size=1200,900",
            page_url]
    proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    port_file = pathlib.Path(profile) / "DevToolsActivePort"
    end = time.time() + 30
    while time.time() < end:
        if proc.poll() is not None:
            raise RuntimeError(f"Chrome exited with {proc.returncode} before opening a port")
        if port_file.exists():
            text = port_file.read_text().splitlines()
            if text and text[0].strip().isdigit():
                return proc, int(text[0].strip())
        time.sleep(0.05)
    raise RuntimeError(f"Chrome never wrote {port_file}")


def page_target(cdp, needle):
    end = time.time() + 30
    while time.time() < end:
        for t in cdp.http_json("/json/list"):
            if t.get("type") == "page" and needle in t.get("url", "") and t.get("webSocketDebuggerUrl"):
                return cdp.Target(t["webSocketDebuggerUrl"])
        time.sleep(0.1)
    raise RuntimeError(f"no page target carrying {needle!r}")


FOCUS_JS = """
((sel) => {
  const el = document.querySelector(sel);
  if (!el) return null;
  if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.focus();
  return { focused: document.activeElement === el, tag: el.tagName };
})(%s)
"""

POINT_JS = """
((sel) => {
  const el = document.querySelector(sel);
  if (!el) return null;
  el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect();
  if (!(r.width > 0) || !(r.height > 0)) return { box: false, tag: el.tagName };
  const x = Math.round(r.left + r.width / 2);
  const y = Math.round(r.top + r.height / 2);
  const hit = document.elementFromPoint(x, y);
  return { box: true, x, y, tag: el.tagName,
           onTarget: !!hit && (hit === el || el.contains(hit) || hit.contains(el)),
           hit: hit ? hit.tagName + (hit.id ? "#" + hit.id : "") : null };
})(%s)
"""


def serve(tab, request):
    """Dispatch one trusted press. Returns None, or a reason it could not."""
    sel = json.dumps(request["selector"])
    if request.get("kind") == "mouse":
        spot = tab.evaluate(POINT_JS % sel)
        if not spot:
            return f"no element matched {request['selector']}"
        if not spot.get("box"):
            return f"{spot.get('tag')} has no box, so no press can land on it"
        if not spot.get("onTarget"):
            return (f"a press at {spot['x']},{spot['y']} would land on "
                    f"{spot.get('hit')}, not on the element that asked")
        for kind in ("mousePressed", "mouseReleased"):
            tab.call("Input.dispatchMouseEvent",
                     {"type": kind, "x": spot["x"], "y": spot["y"], "button": "left",
                      "buttons": 1, "clickCount": 1, "pointerType": "mouse"})
        return None
    got = tab.evaluate(FOCUS_JS % sel)
    if not got:
        return f"no element matched {request['selector']}"
    if not got.get("focused"):
        return f"{got.get('tag')} refused focus, so a key press cannot target it"
    for kind in ("rawKeyDown", "keyUp"):
        tab.call("Input.dispatchKeyEvent", dict(GESTURE_KEY, type=kind))
    return None


def main():
    page = sys.argv[1] if len(sys.argv) > 1 else "test/apply.test.html"
    path = (ROOT / page).resolve()
    if not path.exists():
        print(f"  FAILED: no such page {path}", file=sys.stderr)
        return 1
    profile = tempfile.mkdtemp(prefix="uta-drive-")
    proc = None
    try:
        proc, port = launch(path.as_uri(), profile)
        os.environ["CDP_PORT"] = str(port)
        sys.path.insert(0, str(ROOT / "tools"))
        import cdp  # after CDP_PORT, which it reads at import

        tab = page_target(cdp, path.name)
        tab.call("Runtime.enable")
        cdp.emulate_focus(tab)
        served = 0
        last = None
        progress = None
        started = time.time()
        end = time.time() + PAGE_TIMEOUT
        while time.time() < end:
            state = tab.evaluate("""
              (() => {
                const d = document.documentElement.dataset;
                const out = document.getElementById("out");
                return { press: d.utaPress || null, done: d.utaPressDone || null,
                         progress: d.utaProgress || null, beat: d.utaBeat || null,
                         text: out ? out.textContent : "" };
              })()
            """)
            if state is None:
                time.sleep(POLL)
                continue
            if state["text"].startswith("RESULT"):
                for line in state["text"].strip().split("\n"):
                    print("  " + line)
                print(f"  {served} trusted presses served")
                if served == 0:
                    print("  FAILED: the page asked for no trusted press, so every "
                          "gesture check in it proved nothing", file=sys.stderr)
                    return 1
                return 0 if " PASS " in state["text"] else 1
            request = json.loads(state["press"]) if state["press"] else None
            if state.get("progress") and state["progress"] != progress:
                progress = state["progress"]
                if os.environ.get("UTA_TRACE"):
                    print("    %6.1fs %s" % (time.time() - started, progress),
                          file=sys.stderr)
            if request and request["id"] != last and state["done"] != request["id"]:
                why = serve(tab, request)
                if why:
                    print(f"  FAILED: press {request['id']} ({request.get('kind')}) "
                          f"could not be dispatched — {why}", file=sys.stderr)
                    return 1
                last = request["id"]
                served += 1
                tab.evaluate("document.documentElement.dataset.utaPressDone = %s"
                             % json.dumps(request["id"]))
            time.sleep(POLL)
        beats = (state or {}).get("beat")
        print(f"  FAILED: {path.name} never reported a result within {PAGE_TIMEOUT:.0f}s "
              f"({served} presses served; last check was {progress!r}; "
              f"the page's own timer ticked {beats} times, so it was "
              f"{'running and waiting' if beats and int(beats) > 50 else 'not running'})",
              file=sys.stderr)
        return 1
    finally:
        if proc:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
        shutil.rmtree(profile, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
