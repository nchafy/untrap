#!/usr/bin/env python3
"""Drive a running Chrome over the DevTools protocol and run the page probe.

Why this exists: LinkedIn and Instagram serve login walls to an offline capture,
so the only place their real markup exists is a signed-in browser. This reaches
that markup directly, which removes the copy-and-paste loop entirely.

Chrome must have been started with --remote-debugging-port=9222. That port gives
any local process full control of the browser, including its sessions, so it
should be open only while a sweep is running.

Usage:
  python3 -I tools/cdp.py targets
  python3 -I tools/cdp.py sweep [--app youtube] [--out report.txt] [--attempts 3] [--discover]
  python3 -I tools/cdp.py loadmore [--app youtube] [--attempts 4] [--window 8000]

A minimal WebSocket client is implemented here because no library is installed.
Only what CDP needs: a client handshake, masked text frames out, unmasked frames
in with continuation and the 16- and 64-bit length forms.
"""
import base64
import glob
import json
import os
import pathlib
import socket
import struct
import sys
import time
import random
import re
import urllib.parse
import urllib.request

PORT = int(os.environ.get("CDP_PORT", "9222"))
HOST = "127.0.0.1"
ROOT = pathlib.Path(__file__).resolve().parent.parent
SETTLE_SECONDS = 2.0      # floor pause after readyState completes
SETTLE_INTERVAL = 1.0     # between element-count samples
SETTLE_CHECKS = 2         # consecutive unchanged samples required
SETTLE_CAP = float(os.environ.get("CDP_SETTLE_CAP", "25"))  # then report it unsettled
LOAD_TIMEOUT = 25.0
VIEWPORT = (1600, 1200)
FOCUS_ATTEMPTS = 10          # reads of hasFocus before the measurement is refused
FOCUS_RETRY_SECONDS = 0.3


class WS:
    """Just enough WebSocket for CDP."""

    def __init__(self, url: str):
        assert url.startswith("ws://"), url
        rest = url[len("ws://"):]
        hostport, _, path = rest.partition("/")
        host, _, port = hostport.partition(":")
        self.sock = socket.create_connection((host, int(port or 80)), timeout=30)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (
            f"GET /{path} HTTP/1.1\r\n"
            f"Host: {hostport}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode())
        self.buf = b""
        while b"\r\n\r\n" not in self.buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError("the connection closed during the handshake")
            self.buf += chunk
        head, _, self.buf = self.buf.partition(b"\r\n\r\n")
        if b"101" not in head.split(b"\r\n")[0]:
            raise RuntimeError(f"handshake refused: {head.splitlines()[0]!r}")

    def _recv_exact(self, n: int) -> bytes:
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise RuntimeError("the connection closed while reading")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def send(self, text: str) -> None:
        payload = text.encode()
        header = bytearray([0x81])  # FIN + text
        length = len(payload)
        if length < 126:
            header.append(0x80 | length)
        elif length < (1 << 16):
            header.append(0x80 | 126)
            header += struct.pack(">H", length)
        else:
            header.append(0x80 | 127)
            header += struct.pack(">Q", length)
        mask = os.urandom(4)
        header += mask
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(bytes(header) + masked)

    def recv(self) -> str:
        chunks = []
        while True:
            b0, b1 = self._recv_exact(2)
            fin = b0 & 0x80
            opcode = b0 & 0x0F
            length = b1 & 0x7F
            if length == 126:
                (length,) = struct.unpack(">H", self._recv_exact(2))
            elif length == 127:
                (length,) = struct.unpack(">Q", self._recv_exact(8))
            data = self._recv_exact(length)
            if opcode == 0x8:
                raise RuntimeError("the browser closed the connection")
            if opcode == 0x9:  # ping
                self.sock.sendall(b"\x8a\x80" + os.urandom(4))
                continue
            chunks.append(data)
            if fin:
                return b"".join(chunks).decode(errors="replace")

    def close(self) -> None:
        try:
            self.sock.close()
        except Exception:
            pass


class Target:
    def __init__(self, ws_url: str):
        self.ws = WS(ws_url)
        self.next_id = 0

    def call(self, method: str, params=None, timeout: float = 30.0):
        self.next_id += 1
        mid = self.next_id
        self.ws.send(json.dumps({"id": mid, "method": method, "params": params or {}}))
        deadline = time.time() + timeout
        while time.time() < deadline:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == mid:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error'].get('message')}")
                return msg.get("result", {})
        raise TimeoutError(f"{method} did not answer in {timeout}s")

    def evaluate(self, expression: str, timeout: float = 30.0):
        res = self.call(
            "Runtime.evaluate",
            {"expression": expression, "returnByValue": True, "awaitPromise": True},
            timeout,
        )
        if res.get("exceptionDetails"):
            raise RuntimeError(res["exceptionDetails"].get("text", "evaluation failed"))
        return res.get("result", {}).get("value")

    def close(self):
        self.ws.close()


def http_json(path: str, method: str = "GET"):
    req = urllib.request.Request(f"http://{HOST}:{PORT}{path}", method=method)
    with urllib.request.urlopen(req, timeout=10) as r:
        body = r.read()
    return json.loads(body) if body else {}


def page_target():
    """Reuse an open page, or create one through the protocol.

    The HTTP shortcuts are unreliable on current Chrome: /json/new needs PUT and
    is disabled in some builds, and a freshly launched profile can report no
    pages at all. Target.createTarget on the browser endpoint always works.
    """
    pages = [
        t for t in http_json("/json/list")
        if t.get("type") == "page" and t.get("webSocketDebuggerUrl")
    ]
    if pages:
        return pages[0], False

    browser_ws = http_json("/json/version").get("webSocketDebuggerUrl")
    if not browser_ws:
        raise RuntimeError("the browser endpoint exposes no WebSocket url")
    browser = Target(browser_ws)
    try:
        res = browser.call(
            "Target.createTarget", {"url": "about:blank", "background": True})
    finally:
        browser.close()
    target_id = res["targetId"]
    for _ in range(20):
        for t in http_json("/json/list"):
            if t.get("id") == target_id and t.get("webSocketDebuggerUrl"):
                return t, True
        time.sleep(0.5)
    raise RuntimeError("the new target never appeared in the target list")


def require_browser():
    try:
        return http_json("/json/version")
    except Exception as err:
        print(
            f"No DevTools endpoint on {HOST}:{PORT} ({err}).\n"
            "Chrome must be started with --remote-debugging-port=9222, and the "
            "flag cannot be added to an already-running instance.",
            file=sys.stderr,
        )
        sys.exit(2)


def packs():
    out = []
    for f in sorted(glob.glob(str(ROOT / "rules" / "*.json"))):
        out.append(json.loads(pathlib.Path(f).read_text()))
    return out


def probe_source() -> str:
    """The probe plus the engine it shares its matching rules with.

    The probe deliberately holds no second copy of a matching rule, so the
    engine has to be present in the page for it to run.
    """
    return (
        (ROOT / "src" / "shared" / "engine.js").read_text()
        + "\n"
        + (ROOT / "src" / "shared" / "probe.js").read_text()
    )


def cmd_targets():
    require_browser()
    for t in http_json("/json/list"):
        if t.get("type") != "page":
            continue
        print(f"{t['id']}  {t.get('url','')[:110]}")


def set_viewport(tgt: "Target"):
    """Pin a desktop viewport so a sweep measures one layout.

    Reddit collapses its left navigation below roughly 1200px, which removed
    surfaces a desktop reader does see and made them read as dead selectors.
    """
    try:
        tgt.call("Emulation.setDeviceMetricsOverride", {
            "width": VIEWPORT[0], "height": VIEWPORT[1],
            "deviceScaleFactor": 1, "mobile": False,
        })
    except Exception as err:
        print(f"  could not pin the viewport: {err}", file=sys.stderr)


def emulate_focus(tgt: "Target"):
    """Make the renderer treat this page as focused and visible.

    A page in a background tab reports `hasFocus() == false` and
    `visibilityState == "hidden"`, and renders far less of itself: YouTube's
    home settled at 2,456 nodes that way against 5,485 when focused, and the
    short render reported five working controls as broken. Raising the window
    instead (`Page.bringToFront`, `Target.activateTarget`) fixes the render but
    steals the desktop's focus on every navigation.

    Measured on Chrome 157.0.8103.79: this one call turns both `hasFocus()` and
    `visibilityState` around with no window raise. `Page.setWebLifecycleState`
    with state "active" moves neither and is not worth sending.

    The command returning ok is not the claim worth checking, so the page is
    asked what it thinks: a command accepted on a target that is mid-swap can
    still leave the document reporting hidden. This raises rather than warning,
    because a silently unfocused page still produces numbers and they read as
    working controls gone dead.

    Retried rather than read once: `Page.navigate` returns on commit, not on
    load, so the first read can land on the outgoing document.
    """
    err = None
    for _ in range(FOCUS_ATTEMPTS):
        try:
            tgt.call("Emulation.setFocusEmulationEnabled", {"enabled": True})
            if tgt.evaluate(
                'document.hasFocus() && document.visibilityState === "visible"'
            ) is True:
                return
        except Exception as e:
            err = e
        time.sleep(FOCUS_RETRY_SECONDS)
    raise RuntimeError(
        f"could not emulate focus after {FOCUS_ATTEMPTS} attempts"
        + (f" ({err})" if err else " (the page still reports itself unfocused)")
        + "; refusing to measure, because an unfocused page renders short and "
        "reports live controls as broken"
    )


def navigate_focused(tgt: "Target", url: str, timeout: float = 30.0):
    """Navigate, then confirm the page that arrived is focused and visible.

    Measured on Chrome 157.0.8103.79: the emulation does survive a cross-origin
    hop on one target (youtube to reddit, set once, still focused and visible),
    as does the device-metrics override. So this is not re-sent because the hop
    drops it. It is re-sent because a measurement must not start on a page that
    has not been asked whether the emulation is actually in effect.
    """
    res = tgt.call("Page.navigate", {"url": url}, timeout=timeout)
    emulate_focus(tgt)
    return res


def wait_settled(tgt: "Target"):
    """Block until the DOM stops growing, and say whether it did.

    `readyState == "complete"` plus a fixed pause is not enough on these sites:
    a run that measured YouTube search at 2,364 elements and a run that measured
    the same page at 11,074 both looked successful, and the short one reported
    six working controls as broken. Element count settling is the signal that
    the page finished building, and an unsettled page is reported rather than
    quietly measured.

    Returns (element_count, settled).
    """
    last, stable = -1, 0
    deadline = time.time() + SETTLE_CAP
    while time.time() < deadline:
        n = tgt.evaluate("document.querySelectorAll('*').length", timeout=10) or 0
        # Within 1% (floor 5 nodes) counts as unchanged: these pages jitter.
        if last > 0 and abs(n - last) <= max(5, last * 0.01):
            stable += 1
            if stable >= SETTLE_CHECKS:
                return n, True
        else:
            stable = 0
        last = n
        time.sleep(SETTLE_INTERVAL)
    return last, False


def sweep_one(tgt: "Target", pack: dict, url: str, enabled=None):
    """Navigate the open target to a url and run the probe there.

    One connection is reused for every page: Chrome permits a single DevTools
    client per target, so reconnecting per url makes every handshake after the
    first fail with a 500.
    """
    navigate_focused(tgt, url)
    deadline = time.time() + LOAD_TIMEOUT
    while time.time() < deadline:
        if tgt.evaluate("document.readyState", timeout=10) == "complete":
            break
        time.sleep(0.5)
    time.sleep(SETTLE_SECONDS)
    # Most of these surfaces are below the fold and are built on approach, so
    # measuring only the first viewport would miss them.
    try:
        tgt.evaluate(
            "window.scrollTo(0, document.body.scrollHeight * 0.6)", timeout=10
        )
        # Deliberately not scrolled back: YouTube's search results are
        # virtualised, and returning to the top discards what was just built —
        # 2,603 nodes measured after a round trip against 11,074 without one.
        time.sleep(1.5)
    except Exception:
        pass
    count, settled = wait_settled(tgt)
    expr = (
        probe_source()
        + "\n;(() => { const p = "
        + json.dumps(pack)
        + "; return JSON.stringify(globalThis.UTAProbe(p, location.pathname, "
        + json.dumps(enabled or {})
        + ")); })()"
    )
    raw = tgt.evaluate(expr, timeout=40)
    final_url = tgt.evaluate("location.href", timeout=10)
    result = json.loads(raw)
    result["settled"] = settled
    result["settledCount"] = count
    return final_url, result


def cmd_eval(url: str, js_path: str, out_path=None):
    """Run a script against one live page and print what it returns.

    Exists so a control can be anchored from measured markup instead of a
    remembered class name. The script must return a JSON-serialisable value.
    """
    require_browser()
    target, created_here = page_target()
    tgt = Target(target["webSocketDebuggerUrl"])
    tgt.call("Page.enable")
    tgt.call("Runtime.enable")
    set_viewport(tgt)
    try:
        navigate_focused(tgt, url)
        deadline = time.time() + LOAD_TIMEOUT
        while time.time() < deadline:
            if tgt.evaluate("document.readyState", timeout=10) == "complete":
                break
            time.sleep(0.5)
        time.sleep(SETTLE_SECONDS)
        wait_settled(tgt)
        # The engine goes in first, so a measurement script can call the same
        # functions the runtime does rather than restating their logic.
        body = (
            (ROOT / "src" / "shared" / "engine.js").read_text()
            + "\n"
            + pathlib.Path(js_path).read_text()
        )
        # Awaited, so a script that has to wait for the page (open a menu, then
        # look) can return a promise instead of a stringified promise.
        raw = tgt.evaluate(
            "(async () => JSON.stringify(await (async () => {" + body + "\n})()))()",
            timeout=60,
        )
    finally:
        tgt.close()
        if created_here:
            try:
                http_json(f"/json/close/{target['id']}")
            except Exception:
                pass
    if raw is None:
        print(
            f"{js_path} returned no value — end the script with a `return`.",
            file=sys.stderr,
        )
        sys.exit(1)
    text = json.dumps(json.loads(raw), indent=2)
    if out_path:
        pathlib.Path(out_path).write_text(text)
        print(f"wrote {out_path} ({len(text)} bytes)")
    else:
        print(text)


def discover_urls(tgt, pack, limit_per_seed=None):
    """Find real pages of each surface, instead of only a hand-written list.

    A fixed `validateUrls` can only ever report on the pages someone thought to
    write down, which is how an uncapped subscriptions feed survived every
    sweep. Each pack names seeds and a link selector; the pages they yield
    differ every run, so a defect that needs a particular video, post or
    channel to show up eventually does.
    """
    found = []
    for seed in pack.get("discover", []) or []:
        want = limit_per_seed if limit_per_seed is not None else seed.get("count", 2)
        try:
            navigate_focused(tgt, seed["from"])
            deadline = time.time() + LOAD_TIMEOUT
            while time.time() < deadline:
                if tgt.evaluate("document.readyState", timeout=10) == "complete":
                    break
                time.sleep(0.5)
            time.sleep(SETTLE_SECONDS)
            raw = tgt.evaluate(
                "JSON.stringify([...document.querySelectorAll("
                + json.dumps(seed["pick"])
                + ")].map(a => a.href).filter(Boolean))",
                timeout=25,
            )
            hrefs = json.loads(raw or "[]")
        except Exception as err:
            print(f"    discovery from {seed['from']} failed: {err}", file=sys.stderr)
            continue
        # Deduped by path, so several links to one page count once, and shuffled
        # so repeated runs do not keep landing on the same first few.
        seen, pool = set(), []
        for h in hrefs:
            key = urllib.parse.urlparse(h).path
            if key and key not in seen:
                seen.add(key)
                pool.append(h)
        random.shuffle(pool)
        found.extend(pool[:want])
    return found


def cmd_loadmore(only_app=None, attempts=4, window_ms=8000, nudge_ms=400, out_path=None,
                 discover=False):
    """Press Load more repeatedly on every paginated surface and report the rate.

    A sweep says whether a selector matches. It cannot say whether the button
    fetches, and an intermittent fetch is invisible to a single pass — which is
    how "recommended videos and comments sometimes never load" survived a clean
    sweep. Each surface is pressed `attempts` times on a fresh page load.
    """
    require_browser()
    target, created_here = page_target()
    ws_url = target["webSocketDebuggerUrl"]
    state = {"tgt": None}

    def connect():
        t = Target(ws_url)
        t.call("Page.enable")
        t.call("Runtime.enable")
        set_viewport(t)
        state["tgt"] = t
        return t

    def reconnect(err):
        """These trials hold the connection for minutes; it does get dropped.

        Without this, one broken pipe during the first page cost every surface
        after it — and the report said "every attempt errored" for behaviour
        that was never exercised.
        """
        print(f"    reconnecting after: {err}", file=sys.stderr)
        try:
            state["tgt"].close()
        except Exception:
            pass
        connect()

    tgt = connect()
    trial_src = (ROOT / "tools" / "loadmore-trial.js").read_text()
    lines = [
        "UnTrap for All — Load more trials",
        time.strftime("%Y-%m-%dT%H:%M:%S"),
        f"{attempts} press(es) per surface, {window_ms}ms window, {nudge_ms}ms nudge",
        "",
    ]
    failures = []
    unmeasured = []
    nogrowth = []

    try:
        for pack in packs():
            if only_app and pack["app"] != only_app:
                continue
            paginated = [
                c for c in pack["controls"]
                if isinstance(c.get("pagination"), dict)
                and c["pagination"].get("loader")
                and c["pagination"].get("item")
            ]
            if not paginated:
                continue
            urls = list(pack.get("validateUrls", []))
            if discover:
                extra = discover_urls(state["tgt"], pack)
                new = [u for u in extra if u not in urls]
                urls += new
                lines.append(f"### {pack['label']}: {len(new)} discovered page(s) this run")
                lines += [f"###   {u}" for u in new]
                lines.append("")
            for url in urls:
                path = urllib.parse.urlparse(url).path or "/"
                for c in paginated:
                    pats = c.get("paths") or []
                    if pats and not any(re.search(p, path) for p in pats):
                        continue
                    pg = c["pagination"]
                    cfg = {
                        "item": pg["item"],
                        "loader": ",".join(pg["loader"]),
                        "windowMs": window_ms,
                        "nudgeMs": nudge_ms,
                        "prescroll": 5,
                    }
                    results = []
                    for attempt in range(attempts):
                        print(f"  {pack['app']}/{c['id']} {attempt + 1}/{attempts}",
                              file=sys.stderr)
                        def one_trial():
                            t = state["tgt"]
                            navigate_focused(t, url)
                            deadline = time.time() + LOAD_TIMEOUT
                            while time.time() < deadline:
                                if t.evaluate("document.readyState", timeout=10) == "complete":
                                    break
                                time.sleep(0.5)
                            # Two calls: the trial file is a single expression,
                            # and an assignment statement cannot live inside the
                            # `await (...)` that awaits it.
                            t.evaluate(
                                "globalThis.UTA_TRIAL = " + json.dumps(cfg) + ", true",
                                timeout=15,
                            )
                            raw = t.evaluate(
                                "(async () => JSON.stringify(await ("
                                + trial_src
                                + ")))()",
                                timeout=window_ms / 1000 + 45,
                            )
                            return json.loads(raw) if raw else {"error": "no value"}

                        try:
                            results.append(one_trial())
                        except Exception as err:
                            try:
                                reconnect(err)
                                results.append(one_trial())
                            except Exception as err2:
                                results.append({"error": str(err2)[:90]})

                    usable = [r for r in results if "gained" in r]
                    won = [r for r in usable if r["gained"] > 0 or r.get("appended")]
                    skipped = [r for r in results if r.get("skipped")]
                    lines.append(f"=== {pack['label']} {c['id']}")
                    lines.append(f"    {url}")
                    if not usable:
                        why = skipped[0]["skipped"] if skipped else "every attempt errored"
                        lines.append(f"    NOT MEASURED — {why}")
                        # The reason has to be in the report. Swallowing it is how
                        # a broken harness looks like a quiet one.
                        for i, r in enumerate(results, 1):
                            lines.append(
                                f"      attempt {i}: {r.get('skipped') or r.get('error')}"
                            )
                        # Unmeasured is not a pass. Counting only flaky surfaces
                        # let a run where nothing worked print "every surface
                        # fetched on every attempt".
                        unmeasured.append((pack["label"], c["id"], why, url))
                        lines.append("")
                        continue
                    rate = f"{len(won)}/{len(usable)}"
                    if len(won) == len(usable):
                        verdict = "OK   "
                    elif len(won) == 0:
                        # Never grew on any attempt. That is what a surface with
                        # nothing left to fetch looks like too, so it is reported
                        # as no-growth rather than asserted to be broken.
                        verdict = "NO-GROWTH"
                    else:
                        verdict = "FLAKY"
                    lines.append(f"    {verdict} fetched {rate}")
                    for i, r in enumerate(results, 1):
                        if "gained" in r:
                            lines.append(
                                f"      attempt {i}: before={r['before']} "
                                f"gained={r['gained']}"
                                + (" appended" if r.get("appended") else "")
                                + f" in {r['ms']}ms after {r['nudges']} nudge(s)"
                            )
                        else:
                            lines.append(f"      attempt {i}: {r.get('skipped') or r.get('error')}")
                    if 0 < len(won) < len(usable):
                        failures.append((pack["label"], c["id"], rate, url))
                    elif len(won) == 0:
                        nogrowth.append((pack["label"], c["id"], rate, url))
                    lines.append("")
    finally:
        try:
            state["tgt"].close()
        except Exception:
            pass
        if created_here:
            try:
                http_json(f"/json/close/{target['id']}")
            except Exception:
                pass

    head = []
    if failures:
        head += ["", "DID NOT FETCH EVERY TIME:"]
        for label, cid, rate, url in failures:
            head.append(f"  {cid}  {rate}  {label} {url}")
    if nogrowth:
        head += ["", "NEVER GREW — broken, or nothing left to fetch:"]
        for label, cid, rate, url in nogrowth:
            head.append(f"  {cid}  {rate}  {label} {url}")
    if unmeasured:
        head += ["", "NOT MEASURED — no conclusion either way:"]
        for label, cid, why, url in unmeasured:
            head.append(f"  {cid}  {why}  {label} {url}")
    if not head:
        head = ["", "every surface fetched on every attempt"]
    lines = lines[:3] + head + lines[3:]

    report = "\n".join(lines)
    dest = pathlib.Path(out_path) if out_path else ROOT / "test" / "captures" / "loadmore-trials.txt"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(report)
    print(f"\nwrote {dest} ({len(lines)} lines)")
    return 1 if (failures or unmeasured or nogrowth) else 0


def _is_dropped(err):
    """Did the DevTools client go away, as opposed to the measurement failing?

    Matching on the words "closed" and "handshake" alone missed the two drops
    this reconnect was written for: `ConnectionResetError` stringifies as
    "[Errno 54] Connection reset by peer" and `BrokenPipeError` as "[Errno 32]
    Broken pipe", so both were re-raised and every page after the drop recorded
    "could not measure" against a dead socket. The type is the reliable signal;
    the strings stay for the RuntimeErrors raised by hand in WS.
    """
    if isinstance(err, (ConnectionResetError, BrokenPipeError, ConnectionAbortedError)):
        return True
    text = str(err)
    return any(s in text for s in (
        "closed", "handshake", "Broken pipe", "Connection reset", "Errno 54", "Errno 32"))


def cmd_sweep(only_app=None, out_path=None, attempts=1, discover=False):
    require_browser()
    target, created_here = page_target()
    ws_url = target["webSocketDebuggerUrl"]
    tab_id = target["id"]

    attempts = max(1, int(attempts))
    flaky = []
    lines = ["UnTrap for All — browser sweep", time.strftime("%Y-%m-%dT%H:%M:%S"),
             f"{attempts} attempt(s) per page", ""]

    state = {"tgt": None}

    def connect():
        t = Target(ws_url)
        t.call("Page.enable")
        t.call("Runtime.enable")
        set_viewport(t)
        state["tgt"] = t
        return t

    def measure(pack, url):
        """Measure one page, reconnecting once if the client was dropped.

        A renderer swap — www.reddit.com to old.reddit.com, for instance — can
        close the DevTools client mid-sweep. Without a reconnect that single
        drop silently costs every page after it.
        """
        try:
            return sweep_one(state["tgt"], pack, url)
        except (RuntimeError, OSError) as err:
            if not _is_dropped(err):
                raise
            print(f"    reconnecting after: {err}", file=sys.stderr)
            try:
                state["tgt"].close()
            except Exception:
                pass
            connect()
            return sweep_one(state["tgt"], pack, url)

    tgt = connect()
    try:
        for pack in packs():
            if only_app and pack["app"] != only_app:
                continue
            urls = list(pack.get("validateUrls", []))
            if discover:
                extra = discover_urls(state["tgt"], pack)
                new = [u for u in extra if u not in urls]
                urls += new
                lines.append(f"### {pack['label']}: {len(new)} discovered page(s) this run")
                lines += [f"###   {u}" for u in new]
                lines.append("")
            for url in urls:
                print(f"  {pack['app']}: {url}", file=sys.stderr)
                lines.append(f"=== {pack['label']} {url}")

                # One page, measured `attempts` times. A control that matches on
                # one load and not the next is the failure mode a single pass
                # cannot see, and these pages differ run to run: a shelf is
                # served or not, comments arrive or do not, a nav badge lands
                # late. Each attempt is a fresh navigation.
                runs = []
                for attempt in range(attempts):
                    try:
                        final_url, r = measure(pack, url)
                    except Exception as err:
                        lines.append(f"  attempt {attempt + 1}: could not measure: {err}")
                        continue
                    runs.append((final_url, r))

                if not runs:
                    lines.append("  every attempt failed to measure")
                    lines.append("")
                    continue

                final_url, first = runs[0]
                counts = [str(r["elements"]) for _, r in runs]
                lines.append(f"landed on {final_url}")
                lines.append(
                    f"{len(runs)} attempt(s), {first['elements']} elements"
                    + (f" (per attempt: {', '.join(counts)})" if len(runs) > 1 else "")
                )
                lines.append(
                    "all controls off in this profile — these rows say whether a "
                    "selector matches, not what is switched on"
                )
                unsettled = sum(1 for _, r in runs if not r.get("settled", True))
                if unsettled:
                    lines.append(
                        f"  WARNING {unsettled} of {len(runs)} attempt(s) were still "
                        "building when measured — treat their rows as unmeasured"
                    )
                lines.append("")

                # Composition and samples from the first attempt: they describe the
                # page, and repeating them per attempt would bury the rows.
                for attr, vals in (first.get("samples") or {}).items():
                    lines.append(f"{attr} values ({len(vals)}):")
                    lines += [f"  {v}" for v in vals]
                    lines.append("")
                lines.append("page composition:")
                for k, v in (first.get("env") or {}).items():
                    lines.append(f"  {str(v).rjust(5)}  {k}")
                lines.append("")

                # Aggregate per control, in the first attempt's order.
                order = [row["id"] for row in first["rows"]]
                seen = {}
                for _, r in runs:
                    for row in r["rows"]:
                        seen.setdefault(row["id"], []).append(row)
                for cid in order:
                    rows = seen.get(cid, [])
                    if not rows:
                        continue
                    states = [str(x["state"]).lower() for x in rows]
                    hits = [x.get("hits") for x in rows]
                    # off-screen means the control does not apply to the page
                    # that attempt landed on, so it is not a verdict about the
                    # rule. Counting it as disagreement reported a control as
                    # unstable when one attempt simply redirected elsewhere.
                    # "suppressed" is the same kind of non-verdict: another
                    # control the sweep turned on took this one over, so the
                    # rule was never measured on that attempt.
                    judged = [x for x in states if x not in ("off-screen", "suppressed")]
                    distinct = sorted(set(judged)) or sorted(set(states))
                    n = len(judged) or len(states)
                    if len(distinct) == 1:
                        label = distinct[0].upper().ljust(13)
                        verdict = f"{label} {cid} {states.count(distinct[0])}/{n}"
                    else:
                        # The point of repeating: name it as unstable rather than
                        # reporting whichever attempt ran last.
                        worked = judged.count("works")
                        verdict = (
                            f"{'FLAKY'.ljust(13)} {cid} works {worked}/{n} "
                            f"[{', '.join(states)}]"
                        )
                        flaky.append((pack["label"], url, cid, worked, n, states))
                    last = rows[-1]
                    share = f" share={last['share']*100:.1f}%" if last.get("share") else ""
                    note = f"  [{last['note']}]" if last.get("note") else ""
                    spread = ""
                    if len({str(h) for h in hits}) > 1:
                        spread = f"  hits per attempt: {', '.join(str(h) for h in hits)}"
                    lines.append(f"{verdict} hits={last.get('hits', '-')}{share}{note}{spread}")
                lines.append("")
    finally:
        try:
            state["tgt"].close()
        except Exception:
            pass
        # Only close a tab this sweep opened; leave the browser as it was found.
        if created_here:
            try:
                http_json(f"/json/close/{tab_id}")
            except Exception:
                pass

    # Flaky first: a reader scanning for "what is broken" must not have to
    # diff attempts by eye.
    if flaky:
        head = ["", "UNSTABLE ACROSS ATTEMPTS — these did not give the same answer twice:"]
        for label, url, cid, worked, n, states in flaky:
            head.append(f"  {cid}  works {worked}/{n}  {label} {url}")
            head.append(f"      {', '.join(states)}")
        lines = lines[:3] + head + lines[3:]
    else:
        lines = lines[:3] + ["", f"every control gave the same answer on all {attempts} attempt(s)"] + lines[3:]

    report = "\n".join(lines)
    target = pathlib.Path(out_path) if out_path else ROOT / "test" / "captures" / "browser-sweep.txt"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(report)
    print(f"\nwrote {target} ({len(lines)} lines)")


if __name__ == "__main__":
    args = sys.argv[1:]
    if not args or args[0] not in {"targets", "sweep", "eval", "loadmore"}:
        print(__doc__)
        sys.exit(2)
    if args[0] == "targets":
        cmd_targets()
    elif args[0] == "loadmore":
        app = args[args.index("--app") + 1] if "--app" in args else None
        n = int(args[args.index("--attempts") + 1]) if "--attempts" in args else 4
        win = int(args[args.index("--window") + 1]) if "--window" in args else 8000
        out = args[args.index("--out") + 1] if "--out" in args else None
        sys.exit(cmd_loadmore(app, n, window_ms=win, out_path=out,
                              discover="--discover" in args))
    elif args[0] == "eval":
        if "--url" not in args or "--js" not in args:
            print("eval needs --url URL --js FILE [--out PATH]", file=sys.stderr)
            sys.exit(2)
        cmd_eval(
            args[args.index("--url") + 1],
            args[args.index("--js") + 1],
            args[args.index("--out") + 1] if "--out" in args else None,
        )
    else:
        app = None
        out = None
        attempts = 1
        if "--attempts" in args:
            attempts = int(args[args.index("--attempts") + 1])
        if "--app" in args:
            app = args[args.index("--app") + 1]
        if "--out" in args:
            out = args[args.index("--out") + 1]
        cmd_sweep(app, out, attempts, discover="--discover" in args)
