"""Shared helpers for the browser UAT suites in this directory.

These drive a Chrome started by `tools/launch-with-extension.py`, which is the
only launcher that actually installs the extension. Running them against
`tools/launch-profile.sh` measures a browser with no extension in it.
"""
import sys, json, time, os, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
EXT_ROOT = os.path.dirname(os.path.dirname(HERE))   # .../extension
sys.path.insert(0, os.path.join(EXT_ROOT, "tools"))
import cdp

# Written by tools/launch-with-extension.py; the local copy is a fallback for a
# browser that was set up by hand.
PROFILE_ID_FILE = os.path.join(
    os.environ.get("UTA_PROFILE", os.path.expanduser("~/.uta-chrome-profile")), ".uta-ext-id")
EXT_ID_FILE = os.path.join(HERE, "ext_id.txt")

def browser():
    return cdp.Target(cdp.http_json("/json/version")["webSocketDebuggerUrl"])

def ext_id():
    for path in (PROFILE_ID_FILE, EXT_ID_FILE):
        if os.path.exists(path):
            got = open(path).read().strip()
            if got:
                return got
    raise RuntimeError(
        "no extension id on record. Start the browser with "
        "`python3 -I tools/launch-with-extension.py`, which writes it to %s" % PROFILE_ID_FILE)

def set_ext_id(i):
    open(EXT_ID_FILE, "w").write(i)

def load_ext():
    b = browser()
    try:
        r = b.call("Extensions.loadUnpacked", {"path": EXT_ROOT})
        set_ext_id(r["id"])
        return r["id"]
    finally:
        b.close()

def targets(kind=None):
    ts = cdp.http_json("/json/list")
    return [t for t in ts if kind is None or t.get("type") == kind]

def new_tab(url="about:blank"):
    b = browser()
    try:
        tid = b.call(
            "Target.createTarget", {"url": url, "background": True})["targetId"]
    finally:
        b.close()
    for _ in range(40):
        for t in cdp.http_json("/json/list"):
            if t.get("id") == tid and t.get("webSocketDebuggerUrl"):
                return tid, t["webSocketDebuggerUrl"]
        time.sleep(0.25)
    raise RuntimeError("target never appeared: " + url)

def close_tab(tid):
    b = browser()
    try:
        b.call("Target.closeTarget", {"targetId": tid})
    except Exception:
        pass
    finally:
        b.close()

class Tab:
    """A page target with navigation + settle helpers."""
    def __init__(self, url="about:blank", own=True):
        self.tid, ws = new_tab(url)
        self.t = cdp.Target(ws)
        self.own = own
        # Past the socket and the target, every step can throw, and a throw here
        # never binds the name — so the caller's `finally: t.close()` cannot run
        # and the tab would be orphaned in the profile for the rest of the run.
        # Leaked tabs are not inert: the time heartbeat asks for the active tab.
        try:
            self.t.call("Page.enable")
            self.t.call("Runtime.enable")
            self.logs = []
            self.t.call("Log.enable")
            # Five reps against a cached page are one measurement repeated. The
            # cache is disabled per tab so each rep fetches the surface again.
            try:
                self.t.call("Network.enable")
                self.t.call("Network.setCacheDisabled", {"cacheDisabled": True})
            except Exception:
                pass
            cdp.set_viewport(self.t)
            cdp.emulate_focus(self.t)
        except BaseException:
            self.close()
            raise

    def activate(self, os_focus=False):
        """Make this page render as the focused one.

        Focus is emulated in the renderer, so the desktop keeps whatever window
        it had. `Page.bringToFront` and `Target.activateTarget` raise the browser
        window on every call, which makes a long run unusable alongside any
        other work.

        `os_focus=True` additionally makes this tab the active one in its window.
        It does not confer OS window focus: measured on Chrome 157.0.8103.79,
        `chrome.windows.getLastFocused().focused` read False both before and
        after `Target.activateTarget`, which matches the note in alarmrate.py
        that focus cannot be held from automation here. So it is necessary but
        not sufficient for the time log, which gates accrual on that same flag
        in sw.js. A time measurement needs a human to focus the window.
        """
        cdp.emulate_focus(self.t)
        if os_focus:
            b = browser()
            try:
                b.call("Target.activateTarget", {"targetId": self.tid})
            finally:
                b.close()

    def navigate(self, url, timeout=30.0):
        """Navigate without goto's readyState wait, keeping focus emulated.

        The bare `Page.navigate` these checks used to send dropped the
        emulation whenever the hop swapped renderers, leaving the page that
        arrived to render short.
        """
        return cdp.navigate_focused(self.t, url, timeout=timeout)

    def goto(self, url, settle=True, timeout=60):
        r = cdp.navigate_focused(self.t, url, timeout=timeout)
        if r.get("errorText"):
            raise RuntimeError("navigate failed: %s -> %s" % (url, r["errorText"]))
        end = time.time() + timeout
        want = url.split("#")[0]
        while time.time() < end:
            try:
                cur = self.t.evaluate("location.href")
                st = self.t.evaluate("document.readyState")
                if cur and cur != "about:blank" and st == "complete":
                    break
            except Exception:
                pass
            time.sleep(0.4)
        else:
            raise RuntimeError("navigation to %s never completed (at %r)" % (url, self.safe_url()))
        if settle:
            self.settle()
        return self.safe_url()

    def safe_url(self):
        try: return self.t.evaluate("location.href")
        except Exception: return "?"

    def wait_ready(self, timeout=40):
        end = time.time() + timeout
        while time.time() < end:
            try:
                if self.t.evaluate("document.readyState") == "complete":
                    return True
            except Exception:
                pass
            time.sleep(0.4)
        return False

    def settle(self):
        try:
            return cdp.wait_settled(self.t)
        except Exception:
            time.sleep(2)
            return None

    def ev(self, js, timeout=30):
        """Evaluate, and say what threw.

        cdp.py raises with exceptionDetails["text"], which for a page exception is
        the bare word "Uncaught". Diagnosing a harness bug from that costs a
        round of guessing every time, so the exception description is carried out
        with it.
        """
        res = self.t.call("Runtime.evaluate",
                          {"expression": js, "returnByValue": True, "awaitPromise": True}, timeout)
        det = res.get("exceptionDetails")
        if det:
            exc = det.get("exception") or {}
            msg = exc.get("description") or exc.get("value") or det.get("text") or "evaluation failed"
            raise RuntimeError(str(msg).split("\n")[0][:300])
        return res.get("result", {}).get("value")

    def click_at(self, x, y):
        """A trusted click, which is the only kind that marks a user gesture.

        Runtime.evaluate's `userGesture` flag grants activation but dispatches no
        DOM event, and the content script marks a gesture from pointerdown /
        keydown / touchstart. Driving play() under that flag therefore tested
        nothing: it looked exactly like an unasked play.
        """
        for kind, extra in (("mousePressed", {"clickCount": 1}), ("mouseReleased", {"clickCount": 1})):
            p = {"type": kind, "x": x, "y": y, "button": "left", "buttons": 1, "pointerType": "mouse"}
            p.update(extra)
            self.t.call("Input.dispatchMouseEvent", p)

    def url(self):
        return self.ev("location.href")

    def drain_logs(self):
        out = []
        try:
            while True:
                msg = json.loads(self.t.ws.recv()) if False else None
                break
        except Exception:
            pass
        return out

    def close(self):
        try: self.t.close()
        except Exception: pass
        if self.own: close_tab(self.tid)

class ExtPage(Tab):
    """A tab on an extension page, which can read and write chrome.storage."""
    def __init__(self, path="src/options/options.html"):
        super().__init__(f"chrome-extension://{ext_id()}/{path}")
        self.wait_ready()

    def get_settings(self):
        return self.ev("(async()=>{const g=await chrome.storage.local.get('settings');return g.settings||null})()")

    def set_settings(self, s):
        return self.ev("(async()=>{await chrome.storage.local.set({settings:" + json.dumps(s) + "});return true})()")

    def clear_settings(self):
        return self.ev("(async()=>{await chrome.storage.local.remove('settings');return true})()")

def packs():
    out = {}
    for app in ["youtube", "reddit", "linkedin", "instagram"]:
        out[app] = json.load(open(os.path.join(EXT_ROOT, "rules", app + ".json")))
    return out

class SW:
    """A session on the extension's service worker.

    The socket does drop — an MV3 worker is torn down and restarted, and a long
    run loses the session with `ConnectionResetError`. Reconnecting beats
    crashing a suite half way through, so every call retries once on a dead
    socket.
    """
    def __init__(self):
        self._connect()

    def _connect(self):
        self.b = browser()
        infos = self.b.call("Target.getTargets")["targetInfos"]
        sw = [i for i in infos if i["type"] == "service_worker" and ext_id() in i["url"]]
        if not sw:
            raise RuntimeError("the extension service worker is not running")
        self.sess = self.b.call("Target.attachToTarget",
                                {"targetId": sw[0]["targetId"], "flatten": True})["sessionId"]

    def _call_once(self, method, params, timeout):
        self.b.next_id += 1
        mid = self.b.next_id
        self.b.ws.send(json.dumps({"id": mid, "method": method, "params": params or {}, "sessionId": self.sess}))
        end = time.time() + timeout
        while time.time() < end:
            m = json.loads(self.b.ws.recv())
            if m.get("id") == mid:
                if "error" in m:
                    raise RuntimeError("%s: %s" % (method, m["error"]))
                return m.get("result", {})
        raise TimeoutError(method)

    def call(self, method, params=None, timeout=30):
        try:
            return self._call_once(method, params, timeout)
        except (ConnectionResetError, BrokenPipeError, OSError, RuntimeError) as err:
            if isinstance(err, RuntimeError) and "closed the connection" not in str(err) \
                    and "connection" not in str(err).lower():
                raise
            try:
                self.b.close()
            except Exception:
                pass
            time.sleep(1.5)
            self._connect()
            return self._call_once(method, params, timeout)

    def ev(self, js, timeout=30):
        r = self.call("Runtime.evaluate", {"expression": js, "returnByValue": True, "awaitPromise": True}, timeout)
        if r.get("exceptionDetails"):
            raise RuntimeError(r["exceptionDetails"].get("text", "eval failed") + " | " + json.dumps(r["exceptionDetails"].get("exception", {}).get("description", ""))[:300])
        return r.get("result", {}).get("value")

    def get_settings(self):
        return json.loads(self.ev("(async()=>{const g=await chrome.storage.local.get('settings');return JSON.stringify(g.settings===undefined?null:g.settings)})()"))

    def set_settings(self, s):
        return self.ev("(async()=>{await chrome.storage.local.set({settings:%s});return true})()" % json.dumps(s))

    def reset_settings(self):
        return self.ev("(async()=>{await chrome.storage.local.remove('settings');await chrome.storage.session.clear();return true})()")

    def defaults(self):
        return json.loads(self.ev("JSON.stringify(UTAStore.deepDefaults(null))"))

    def close(self):
        try: self.b.close()
        except Exception: pass
