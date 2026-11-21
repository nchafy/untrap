#!/usr/bin/env bash
# Launch a dedicated Chrome profile with the extension loaded and DevTools open.
#
# A separate profile is what makes this work at all: Chrome 136+ refuses remote
# debugging on the default profile, and the alternative — copying the real
# profile's cookie and login database — is not a reasonable thing to do for a
# debugging loop.
#
# The profile persists, so sites stay signed in between runs. It is independent
# of the normal browser, which can keep running alongside.
#
# The extension does not load here. Google Chrome refuses the flag outright —
# "--load-extension is not allowed in Google Chrome, ignoring" — and neither
# --disable-extensions-except nor
# --disable-features=DisableLoadExtensionCommandLineSwitch changes that; both
# are kept below in case a future build honours them. Verified by the absence
# of the content script's "uta-style" element on a page where a cap was due.
#
# What this means: a sweep run through THIS script measures whether a rule's
# selectors match the live markup. It does NOT exercise the extension's
# runtime. Do not read a clean sweep as "the installed extension was observed
# working".
#
# To get the runtime, use tools/launch-with-extension.py instead. It installs
# the unpacked extension over the DevTools Extensions domain, which needs
# --remote-debugging-pipe; over --remote-debugging-port the same call returns an
# extension id and installs nothing.
#
# The debugging port is bound to loopback by Chrome. Anything on this machine
# that can reach it can drive this browser and use its sessions, so the profile
# should hold only the accounts needed for validation.
set -euo pipefail

CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
PROFILE="${UTA_PROFILE:-$HOME/.uta-chrome-profile}"
PORT="${CDP_PORT:-9222}"
EXT="$(cd "$(dirname "$0")/.." && pwd)"

if [ ! -x "$CHROME" ]; then
  echo "Chrome not found at $CHROME" >&2
  exit 1
fi

if curl -s --max-time 2 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then
  echo "already listening on 127.0.0.1:$PORT"
  exit 0
fi

mkdir -p "$PROFILE"
echo "profile:   $PROFILE"
echo "extension: $EXT"

nohup "$CHROME" \
  --user-data-dir="$PROFILE" \
  --remote-debugging-port="$PORT" \
  --remote-allow-origins="http://127.0.0.1:$PORT" \
  --disable-features=DisableLoadExtensionCommandLineSwitch \
  --disable-extensions-except="$EXT" \
  --load-extension="$EXT" \
  --no-first-run \
  --no-default-browser-check \
  about:blank \
  >"$PROFILE/chrome.log" 2>&1 &

for _ in $(seq 1 30); do
  if curl -s --max-time 2 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then
    echo "ready on 127.0.0.1:$PORT"
    # Confirm the listener is loopback and not a wildcard bind.
    lsof -nP -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | tail -n +2 || true
    exit 0
  fi
  sleep 1
done

echo "the port never opened; see $PROFILE/chrome.log" >&2
tail -5 "$PROFILE/chrome.log" >&2 || true
exit 1
