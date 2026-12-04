#!/usr/bin/env python3
"""Launch the validation profile with the extension actually installed.

`tools/launch-profile.sh` opens the profile but cannot load the extension:
Google Chrome refuses the flag outright, printing

    --load-extension is not allowed in Google Chrome, ignoring

so a sweep run through that script measures selectors against live markup
without any of the extension's runtime present. Neither
`--disable-extensions-except` nor
`--disable-features=DisableLoadExtensionCommandLineSwitch` changes that.

What does work is the Extensions domain of the DevTools protocol — but only
over `--remote-debugging-pipe`. Called on a browser target reached over
`--remote-debugging-port`, `Extensions.loadUnpacked` returns an extension id
and installs nothing at all, which is worse than failing: the id makes it look
like it worked. Writing the entry into the profile's Secure Preferences by hand
does not work either; Chrome validates the MAC and drops it on the next start.

So this launches with both transports, installs over the pipe, and then stays
alive. Chrome exits when the debugging pipe closes, so the installing process
has to outlive the install and keep reading fd 4 — an undrained pipe blocks the
browser's own event writes.

    python3 -I tools/launch-with-extension.py      # runs in the foreground
    python3 -I tools/cdp.py sweep                  # from another shell

The extension is unpacked, so its id is derived from the path and is stable
between runs. It is written to `.uta-ext-id` beside the profile for other tools
to read.

The debugging port is bound to loopback by Chrome. Anything on this machine
that can reach it can drive this browser and use its sessions, so the profile
should hold only the accounts needed for validation, and this should be run
only while validating.
"""
import json
import os
import pathlib
import subprocess
import sys
import time
import urllib.request

CHROME = os.environ.get(
    "CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
)
PROFILE = os.environ.get("UTA_PROFILE", os.path.expanduser("~/.uta-chrome-profile"))
PORT = int(os.environ.get("CDP_PORT", "9222"))
#: Which folder to load. Defaults to this package, and `UTA_EXT` points it at a
#: copy — a copy under another path gets another extension id, and therefore a
#: FRESH service worker registration. That is the only way measured to get the
#: worker to run an edited script: its `importScripts` snapshot is pinned in the
#: profile, and neither a relaunch nor `registration.update()` refreshes it
#: (tools/uat/README.md).
EXT = os.environ.get("UTA_EXT") or str(pathlib.Path(__file__).resolve().parent.parent)
ID_FILE = os.path.join(PROFILE, ".uta-ext-id")


class Pipe:
    """CDP over fd 3/4: NUL-delimited JSON, one message per frame."""

    def __init__(self, write_fd, read_fd):
        self.w, self.r = write_fd, read_fd
        self.buf = b""
        self.n = 0

    def call(self, method, params=None, timeout=60):
        self.n += 1
        os.write(self.w, json.dumps({"id": self.n, "method": method, "params": params or {}}).encode() + b"\0")
        deadline = time.time() + timeout
        while time.time() < deadline:
            while b"\0" in self.buf:
                raw, _, self.buf = self.buf.partition(b"\0")
                msg = json.loads(raw)
                if msg.get("id") == self.n:
                    if "error" in msg:
                        raise RuntimeError(f"{method}: {msg['error']}")
                    return msg.get("result", {})
            chunk = os.read(self.r, 65536)
            if not chunk:
                raise RuntimeError("the browser closed the debugging pipe")
            self.buf += chunk
        raise TimeoutError(f"{method} did not answer in {timeout}s")

    def drain(self, proc):
        """Keep reading until the browser goes away."""
        while proc.poll() is None:
            if not os.read(self.r, 65536):
                return


def port_open():
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/version", timeout=2).read()
        return True
    except Exception:
        return False


def main():
    if not os.access(CHROME, os.X_OK):
        print(f"Chrome not found at {CHROME}", file=sys.stderr)
        return 1
    if port_open():
        print(
            f"something is already listening on 127.0.0.1:{PORT}. Close it first — "
            "an already-running browser cannot be given the extension.",
            file=sys.stderr,
        )
        return 2

    os.makedirs(PROFILE, exist_ok=True)
    to_chrome_r, to_chrome_w = os.pipe()
    from_chrome_r, from_chrome_w = os.pipe()

    # The fds have to arrive as exactly 3 and 4. A shell does the dup, because
    # subprocess's own fd shuffling makes preexec_fn unreliable for this and the
    # failure mode is a silent "Remote debugging pipe file descriptors are not
    # open" in the browser log.
    shim = f'exec 3<&{to_chrome_r} 4>&{from_chrome_w}; exec "$@"'
    log = open(os.path.join(PROFILE, "chrome.log"), "ab")
    proc = subprocess.Popen(
        ["/bin/sh", "-c", shim, "sh",
         CHROME,
         f"--user-data-dir={PROFILE}",
         f"--remote-debugging-port={PORT}",
         f"--remote-allow-origins=http://127.0.0.1:{PORT}",
         "--remote-debugging-pipe",
         "--no-first-run",
         "--no-default-browser-check",
         "about:blank"],
        pass_fds=(to_chrome_r, from_chrome_w),
        stdout=log, stderr=log, close_fds=True,
    )
    os.close(to_chrome_r)
    os.close(from_chrome_w)

    for _ in range(40):
        if port_open():
            break
        time.sleep(0.5)
    else:
        print(f"the port never opened; see {PROFILE}/chrome.log", file=sys.stderr)
        proc.terminate()
        return 1

    pipe = Pipe(to_chrome_w, from_chrome_r)
    print("browser:  ", pipe.call("Browser.getVersion").get("product"))
    print("profile:  ", PROFILE)
    print("extension:", EXT)
    ext_id = pipe.call("Extensions.loadUnpacked", {"path": EXT})["id"]
    with open(ID_FILE, "w") as f:
        f.write(ext_id)
    print("id:        %s  (written to %s)" % (ext_id, ID_FILE))
    print(f"ready on 127.0.0.1:{PORT}. Leave this running; closing it closes the browser.")

    try:
        pipe.drain(proc)
    except KeyboardInterrupt:
        pass
    except Exception as err:
        print("the debugging pipe stopped:", err, file=sys.stderr)
    print("browser exited")
    return 0


if __name__ == "__main__":
    sys.exit(main())
