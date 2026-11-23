"""A second CDP client on one page target, used to record and to block.

`cdp.Target.call` discards every event while it waits for its reply, so the
connection `uta.Tab` drives on cannot also be the one that records
`Network.requestWillBeSent`. This attaches a flat session from its own browser
socket and pumps frames on a thread, so a navigation driven through the Tab is
measured rather than guessed at.

Every command here carries the session id. The recorder this replaced did not:
`Network.enable` with no `sessionId` reaches the BROWSER target, which has no
Network domain, and raises
`RuntimeError: Network.enable: 'Network.enable' wasn't found` on construction —
so it could not be built, recorded nothing, and no request claim can ever have
come out of it. It is deleted rather than kept; a tool that looks like evidence
and is not is worse than no tool. This is the only recorder in this directory.
"""

import json
import threading
import time


class Net:
    def __init__(self, browser, target_id, block=None, fail_reason="Failed"):
        """block: a url substring to fail at the network layer, or None."""
        self.b = browser
        self.sess = self.b.call(
            "Target.attachToTarget",
            {"targetId": target_id, "flatten": True})["sessionId"]
        self._lock = threading.Lock()
        self._next = 10_000
        self.block = block
        self.fail_reason = fail_reason
        self.events = []
        self.blocked = []
        self.stopped = False
        # Replies are read synchronously here, before the pump owns the socket.
        self._call("Network.enable", {})
        if block:
            self._call("Fetch.enable",
                       {"patterns": [{"urlPattern": "*" + block + "*"}]})
        self.th = threading.Thread(target=self._pump, daemon=True)
        self.th.start()

    # -- plumbing -----------------------------------------------------------
    def _call(self, method, params, timeout=20.0):
        """Send with the session id and read the reply, pump not yet running."""
        with self._lock:
            self._next += 1
            mid = self._next
            self.b.ws.send(json.dumps({"id": mid, "method": method,
                                       "params": params or {},
                                       "sessionId": self.sess}))
        deadline = time.time() + timeout
        while time.time() < deadline:
            msg = json.loads(self.b.ws.recv())
            if msg.get("id") == mid:
                if "error" in msg:
                    raise RuntimeError("%s: %s"
                                       % (method, msg["error"].get("message")))
                return msg.get("result", {})
            if msg.get("method"):
                self.events.append({"m": msg["method"],
                                    "p": msg.get("params") or {},
                                    "at": time.time()})
        raise TimeoutError("%s did not answer" % method)

    def _raw(self, method, params):
        """Send on the shared socket; the reply is absorbed by the pump."""
        with self._lock:
            self._next += 1
            mid = self._next
            self.b.ws.send(json.dumps({"id": mid, "method": method,
                                       "params": params or {},
                                       "sessionId": self.sess}))
        return mid

    def _pump(self):
        while not self.stopped:
            try:
                msg = json.loads(self.b.ws.recv())
            except Exception:
                return
            m = msg.get("method")
            if not m:
                continue
            p = msg.get("params") or {}
            if m == "Fetch.requestPaused":
                url = (p.get("request") or {}).get("url", "")
                self.blocked.append({"url": url, "at": time.time()})
                self._raw("Fetch.failRequest",
                          {"requestId": p["requestId"],
                           "errorReason": self.fail_reason})
                continue
            if m.startswith("Network."):
                self.events.append({"m": m, "p": p, "at": time.time()})

    def close(self):
        self.stopped = True
        try:
            self.b.close()
        except Exception:
            pass

    # -- reading ------------------------------------------------------------
    def requests(self, ext_id):
        """Every request this page issued, with who issued it and how it ended."""
        sent, status, failed = {}, {}, {}
        for e in list(self.events):
            p = e["p"]
            rid = p.get("requestId")
            if e["m"] == "Network.requestWillBeSent":
                req = p.get("request") or {}
                ini = p.get("initiator") or {}
                frames = []
                stack = ini.get("stack")
                while stack:
                    frames += [f.get("url", "")
                               for f in (stack.get("callFrames") or [])]
                    stack = stack.get("parent")
                urls = frames + ([ini.get("url")] if ini.get("url") else [])
                sent[rid] = {
                    "url": req.get("url", ""),
                    "method": req.get("method", ""),
                    "type": p.get("type", ""),
                    "initiator": ini.get("type", ""),
                    "from_ext": any(ext_id in (u or "") for u in urls),
                    "at": e["at"],
                }
            elif e["m"] == "Network.responseReceived":
                status[rid] = (p.get("response") or {}).get("status")
            elif e["m"] == "Network.loadingFailed":
                failed[rid] = p.get("errorText") or "failed"
        out = []
        for rid, r in sent.items():
            r = dict(r)
            r["status"] = status.get(rid)
            r["error"] = failed.get(rid)
            out.append(r)
        out.sort(key=lambda r: r["at"])
        return out
