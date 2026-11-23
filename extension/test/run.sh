#!/usr/bin/env bash
# Runs both suites. Requires node and Google Chrome.
#
# What this verifies: the operator engine, and that the compiled stylesheet does what
# each operator claims against elements built from the shipped selectors.
# What it cannot verify: whether those selectors still match the live sites.
set -euo pipefail
cd "$(dirname "$0")/.."

TMPDIR_UTA="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_UTA"' EXIT

CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"

#: Floors, so a suite that loses most of itself fails instead of reporting a
#: smaller green. An early `return` midway through a suite was measured to drop
#: the engine checks from 739 to 551 and the DOM checks from 103 to 14, with the
#: run still exiting 0. Raise these when the suites grow.
MIN_WIRING=224
MIN_ENGINE=1055
MIN_SW=17
MIN_DOM=188
MIN_APPLY=115
MIN_STORIES=83
MIN_REDIRECT=4
MIN_PROBE=34
MIN_PREDICATE=17

floor() {
  local label="$1" got="$2" want="$3"
  #: An unparsable count has to fail here. `[ "" -lt 160 ]` prints "integer
  #: expression expected" and returns 2, which `if` reads as false and `set -e`
  #: does not see inside a condition — so a suite whose RESULT line never
  #: appeared, or changed shape, sailed through its own floor.
  case "$got" in
    ''|*[!0-9]*)
      echo "  FAILED: $label reported no usable check count (got '${got}')" >&2
      echo "  the floor could not be applied, so this run proves nothing about it" >&2
      exit 1
      ;;
  esac
  if [ "$got" -lt "$want" ]; then
    echo "  FAILED: $label ran $got checks, fewer than the floor of $want" >&2
    echo "  a suite that shrinks has lost checks; this run proves less than it claims" >&2
    exit 1
  fi
}


echo "— syntax"
for f in src/shared/*.js src/content/*.js src/background/*.js src/options/*.js src/popup/*.js src/gate/*.js; do
  node --check "$f" >/dev/null
done
for f in manifest.json rules/*.json; do
  python3 -I -c "import json,sys;json.load(open(sys.argv[1]))" "$f"
done
echo "  all sources parse"

echo "— paths"
python3 -I test/paths.test.py

echo "— page ids"
python3 -I test/dom-ids.test.py

echo "— rule scope"
# Scope defects are not visible to a selector sweep: a control whose paths miss
# a surface is simply never measured there, which is how the subscriptions feed
# went uncapped.
python3 -I tools/check-rules.py

echo "— rule scope predicates"
# The checker's own anchoring tests, both directions. UNANCHORED_HREF scanned the
# whole arm for a combinator character, so it caught the one selector it was
# written against and passed everything else — including an arm with a space in
# an attribute value. A check nobody exercises is a check nobody knows the state
# of.
PRED_OUT="$(python3 -I tools/check-rules.py --self-test)"
echo "  $PRED_OUT"
floor "rule scope predicates" "$(printf '%s' "$PRED_OUT" | grep -oE '^[0-9]+' | head -1)" "$MIN_PREDICATE"

echo "— rules bundle"
# Built to a temp path and compared. The committed bundle is the thing under
# judgement, so the step must not write it: an earlier version regenerated it in
# place and then diffed what it had just written, which passes whatever was
# committed. Measured with one identifier altered in rules/bundle.js: run 1
# failed and run 2 passed, because run 1 had rewritten the file.
#
# The fingerprint either side of the build is what keeps that from coming back —
# it fails on the mutation itself, not on the staleness the mutation hides.
node --check rules/bundle.js
BUNDLE_BEFORE="$(shasum rules/bundle.js | cut -d' ' -f1)"
BUILT="$TMPDIR_UTA/bundle.built.js"
bash tools/build-rules.sh "$BUILT" >/dev/null
BUNDLE_AFTER="$(shasum rules/bundle.js | cut -d' ' -f1)"
if [ "$BUNDLE_BEFORE" != "$BUNDLE_AFTER" ]; then
  echo "  FAILED: the bundle check rewrote rules/bundle.js, the file it is judging" >&2
  echo "  a check that regenerates its subject launders a stale bundle into a pass" >&2
  exit 1
fi
if [ ! -s "$BUILT" ]; then
  echo "  FAILED: tools/build-rules.sh produced nothing at $BUILT" >&2
  echo "  the bundle was not compared, so this run says nothing about it" >&2
  exit 1
fi
if ! diff -q "$BUILT" rules/bundle.js >/dev/null; then
  echo "  FAILED: rules/bundle.js is stale — run tools/build-rules.sh and commit it" >&2
  diff "$BUILT" rules/bundle.js | head -5 >&2
  exit 1
fi
echo "  bundle matches the rule packs"

echo "— wiring"
WIRING_OUT="$(node test/wiring.test.js)"
echo "$WIRING_OUT"
floor wiring "$(printf '%s' "$WIRING_OUT" | grep -oE '^[0-9]+' | head -1)" "$MIN_WIRING"

echo "— service worker"
SW_OUT="$(node test/sw.test.js)"
echo "$SW_OUT"
floor "service worker" "$(printf '%s' "$SW_OUT" | grep -oE '^[0-9]+' | head -1)" "$MIN_SW"

echo "— engine"
ENGINE_OUT="$(node test/engine.test.js)"
echo "$ENGINE_OUT"
floor engine "$(printf '%s' "$ENGINE_OUT" | grep -oE '^[0-9]+' | head -1)" "$MIN_ENGINE"

echo "— dom"
# Syntax-check every test page's own script first. A duplicate declaration kills
# the whole suite and shows only as a page that never finishes, which reads like
# a hang rather than a named error.
python3 -I - <<'EXTRACT'
import re, pathlib, sys
# Every inline block, not the last one. `[-1]` left the install block in
# apply.test.html — which declares the controls the whole page runs against —
# unchecked, while the comment above claimed every script was syntax-checked.
# A page whose first block throws reports nothing at all, which reads as a hang.
written = 0
for page in ("dom", "apply", "redirect", "stories"):
    html = pathlib.Path(f"test/{page}.test.html").read_text()
    blocks = re.findall(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", html, re.S)
    if not blocks:
        print(f"no inline script found in test/{page}.test.html", file=sys.stderr)
        sys.exit(1)
    for i, script in enumerate(blocks):
        pathlib.Path(f"test/.{page}.{i}.script.js").write_text(script)
        written += 1
print(f"  {written} inline test scripts extracted")
EXTRACT
shopt -s nullglob
EXTRACTED=(test/.*.script.js)
#: Seven today: one in dom.test.html, two each in apply.test.html,
#: redirect.test.html and stories.test.html. A regex that stops matching
#: extracts nothing and checks nothing, which is the failure this count exists
#: to catch.
if [ "${#EXTRACTED[@]}" -lt 7 ]; then
  echo "  FAILED: only ${#EXTRACTED[@]} inline scripts were extracted; the pages hold more" >&2
  exit 1
fi
for f in "${EXTRACTED[@]}"; do
  node --check "$f"
  rm -f "$f"
done
shopt -u nullglob
node --check test/fixtures/content-harness.js

python3 -I - <<'PY'
import json, glob
packs = [json.load(open(f)) for f in sorted(glob.glob('rules/*.json'))]
with open('test/fixtures/rules.generated.js', 'w') as f:
    f.write('// Generated by test/run.sh — do not edit. Mirrors rules/*.json for file:// tests.\n')
    f.write('globalThis.TEST_PACKS = ' + json.dumps(packs, indent=2) + ';\n')
PY

if [ ! -x "$CHROME" ]; then
  # Not a skip. The four browser suites hold every check that needs a real
  # engine — layout, the behaviour layer and a navigation — and a run that
  # cannot reach them has not checked them. Reporting success would be the
  # worst outcome available.
  echo "  FAILED: Chrome not found at $CHROME (set CHROME=...)" >&2
  echo "  the DOM, behaviour, redirect and probe suites could not run, so this run proves nothing" >&2
  exit 1
fi

run_page() {
  local page="$1" label="$2"
  local out
  out=$("$CHROME" --headless=new --disable-gpu --virtual-time-budget="${BUDGET:-3000}" \
    --dump-dom "file://$PWD/$page" 2>/dev/null \
    | grep -oE 'RESULT (PASS|FAIL) [0-9]+ passed [0-9]+ failed' | head -1)
  echo "  $out"
  # An empty result means the page never reported, which is a failure and not a
  # pass by omission.
  case "$out" in
    *PASS*) ;;
    *) echo "  $label tests failed" >&2; exit 1 ;;
  esac
  local ran
  ran=$(printf '%s' "$out" | grep -oE '[0-9]+ passed' | grep -oE '^[0-9]+')
  floor "$label" "$ran" "$3"
}

run_page test/dom.test.html DOM "$MIN_DOM"

echo "— content script behaviour"
# The behaviour layer, driven through the real apply.js against a stub chrome.
# Both autoplay defects lived here and neither was visible to a suite that only
# calls the engine: one was the order of two tests in a handler, the other the
# scope a variable was declared in.
#
# Driven over the DevTools protocol rather than --dump-dom, because the gesture
# mark now ignores untrusted events and `isTrusted` cannot be forged in a page.
# A --dump-dom load of this page cannot press anything: it reports the unserviced
# press as a failure rather than passing with no gesture in it.
node --check src/content/apply.js
APPLY_OUT="$(python3 -I test/drive-apply.py test/apply.test.html)" || {
  echo "$APPLY_OUT"
  echo "  content script tests failed" >&2
  exit 1
}
echo "$APPLY_OUT"
floor "content script" \
  "$(printf '%s' "$APPLY_OUT" | grep -oE '[0-9]+ passed' | grep -oE '^[0-9]+' | head -1)" \
  "$MIN_APPLY"

echo "— stories row behaviour"
# Its own page, driven the same way. A control that ships on runs from the
# moment the content script boots, so it cannot share a page with cases that
# assert no row and no stamp exist. This holds the always-on mechanism, the one
# switch that takes both trays and skips the request, the avatar fallback and
# the row's fidelity to the numbers measured off Instagram's own tray.
STORIES_OUT="$(python3 -I test/drive-apply.py test/stories.test.html)" || {
  echo "$STORIES_OUT"
  echo "  stories row tests failed" >&2
  exit 1
}
echo "$STORIES_OUT"
floor "stories row" \
  "$(printf '%s' "$STORIES_OUT" | grep -oE '[0-9]+ passed' | grep -oE '^[0-9]+' | head -1)" \
  "$MIN_STORIES"

echo "— redirect destination"
# This page navigates itself, twice. A redirect resolved against the pathname
# alone is still resolved once the browser has arrived, so every arrival
# redirects again; nothing that calls resolveRedirect directly can see that the
# loop never terminates.
BUDGET=8000 run_page test/redirect.test.html "redirect destination" "$MIN_REDIRECT"

echo "— probe verdicts"
node --check src/shared/probe.js
run_page test/probe.test.html "probe verdict" "$MIN_PROBE"
