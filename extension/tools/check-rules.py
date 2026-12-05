#!/usr/bin/env python3
"""Static scope checks over rules/*.json. Run: python3 -I tools/check-rules.py

Three shipped defects motivate this file, and each is a shape rather than a typo:

  1. A pagination loader of 'ytd-continuation-item-renderer' matched every
     continuation on the page, including the comments one, so sealing it stopped
     comments loading. An unscoped loader is a loaded gun.
  2. no_infinite_home carried paths ['^/$', '^/results'], so /feed/subscriptions
     was never capped and loaded 504 items. The uncovered surface was also absent
     from validateUrls, so no sweep could see it.
  3. An anchor matched 36 elements, most of them inside individual items, and the
     button is placed after the FIRST match.

None of these is visible in one control read alone: each is a relation between a
control and either its pack's own validated surfaces or another control. What can
be decided from the JSON alone is decided here; what needs a live DOM is left to
tools/validate-offline.py and the browser sweep.

Exit status is 1 when any violation is printed.
"""

import json
import pathlib
import re
import sys
from urllib.parse import urlparse

ROOT = pathlib.Path(__file__).resolve().parent.parent
RULES = sorted((ROOT / "rules").glob("*.json"))

#: The six, plus ADD. ADD is not one of the six and is kept separate here for the
#: reason engine.js keeps it separate: every one of the six removes or delays
#: something the site sent, and the stories row draws something the site did not.
SIX_OPS = {"HIDE", "LIMIT", "DEGRADE", "UNCOUNT", "DISABLE", "REDIRECT"}
ADDITIVE_OPS = {"ADD"}
OPS = SIX_OPS | ADDITIVE_OPS
#: Operators that compile to display:none, and so can remove another control's
#: target. DEGRADE only filters pixels, so it is excluded.
HIDING_OPS = {"HIDE", "LIMIT", "UNCOUNT"}
#: Every surface a pack names "home" is served at this pathname on all four
#: sites. A home-scoped control whose paths cannot match it is scoped to nothing.
HOME_PATH = "/"
PAGINATION_SELECTOR_FIELDS = ("item", "anchor", "container", "loader")

violations = []
checks_run = 0


def fail(check, pack_file, control_id, message):
    violations.append(f"{check} {pack_file}#{control_id}: {message}")


# ---------------------------------------------------------------- selectors

def split_list(selector):
    """Top-level comma split, so :has(a, b) and [x='a,b'] stay whole."""
    out, depth, current = [], 0, []
    for ch in selector or "":
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth -= 1
        if ch == "," and depth == 0:
            out.append("".join(current).strip())
            current = []
        else:
            current.append(ch)
    tail = "".join(current).strip()
    if tail:
        out.append(tail)
    return [s for s in out if s]


COMBINATORS = (" ", ">", "+", "~")


def compounds(selector):
    """Split a selector into its compounds, ignoring bracketed text."""
    out, depth, current = [], 0, []
    for ch in selector or "":
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth -= 1
        if depth == 0 and ch in COMBINATORS:
            out.append("".join(current).strip())
            current = []
        else:
            current.append(ch)
    out.append("".join(current).strip())
    return [c for c in out if c]


def leaf(selector):
    """The subject compound: what the selector actually matches."""
    parts = compounds(selector)
    return parts[-1] if parts else ""


def distinctive(compound):
    """Is this compound specific enough to argue containment from?

    A bare type selector is not. `div` appears inside half the :has() arguments
    in these packs, and reading that as containment reported LinkedIn's
    uncount_social as removing the feed paginator's items — it does not, it
    matches a reactions link. Only a class, id, attribute, pseudo-class or
    custom-element name carries enough identity.
    """
    return bool(re.search(r"[.#\[:]", compound)) or "-" in compound


#: `[href*='x']` and the value it matches on.
HREF_SUBSTRING = re.compile(r"href\*=['\"]([^'\"]+)['\"]")


def off_site_host(value):
    """Does this href substring name another site rather than a path here?

    A host substring matches wherever that host appears, and a reader is SENT
    links: an <a> in a message or a post carries the same host as the nav promo
    that was measured. A path like '/r/popular' can only come from this site's
    own routing, so it is a different risk and not this check's business.
    """
    return not value.startswith("/") and "." in value


def off_site_hrefs(arm):
    """Every off-site host substring in this arm, with whether anything is above it.

    An off-site `href*=` in the arm's FIRST compound is constrained by nothing,
    so it matches every link to that host on the page, wherever the link came
    from. Anything later in the arm has an ancestor or a sibling in front of it.

    `any(c in arm for c in COMBINATORS)` was the test, which is a raw substring
    scan over the whole arm: it caught a bare `a[href*='threads.com']` and
    passed everything else, including `a[href*='threads.com'] span` and any arm
    whose attribute value happens to hold a space. The check meant to keep this
    hide off a link a reader was sent therefore did not hold. Splitting into
    compounds is what makes the position meaningful, and `compounds` already
    ignores bracketed text, so a space inside `[x='a b']` no longer anchors
    anything.
    """
    out = []
    for index, compound in enumerate(compounds(arm)):
        for match in HREF_SUBSTRING.finditer(compound):
            if off_site_host(match.group(1)):
                out.append((match.group(1), index > 0))
    return out


def has_arguments(selector):
    """The contents of every :has(...) in a selector."""
    out = []
    for match in re.finditer(r":has\(", selector):
        i = match.end()
        depth = 1
        while i < len(selector) and depth:
            if selector[i] in "([":
                depth += 1
            elif selector[i] in ")]":
                depth -= 1
            i += 1
        out.append(selector[match.end():i - 1])
    return out


def dominates(hide_selector, other):
    """Does hiding `hide_selector` take `other`'s target with it?

    Sound rather than complete: every relation it reports is a containment
    readable from the strings themselves. It misses relations that need a DOM,
    which is why a clean run is not proof of no overlap.
    """
    h, s = hide_selector.strip(), other.strip()
    if not h or not s:
        return None
    if h == s:
        return "hides exactly this element"
    if s.startswith(h) and len(s) > len(h) and s[len(h)] in COMBINATORS:
        return f"hides the ancestor {h!r}"
    subject = leaf(s)
    if subject and distinctive(subject):
        for argument in has_arguments(h):
            if subject in compounds(argument):
                return f"hides {h!r}, whose :has() names this element"
    return None


# ---------------------------------------------------------------- scope

def compile_paths(paths):
    compiled = []
    for pattern in paths or []:
        try:
            compiled.append((pattern, re.compile(pattern)))
        except re.error:
            compiled.append((pattern, None))
    return compiled


def applies(control, pathname):
    """engine.js controlApplies: absent or empty paths means everywhere."""
    paths = control.get("paths") or []
    if not paths:
        return True
    for _, regex in compile_paths(paths):
        if regex and regex.search(pathname):
            return True
    return False


def scopes_intersect(a, b, pathnames):
    return any(applies(a, p) and applies(b, p) for p in pathnames)


# ---------------------------------------------------------------- checks

def check_pack(path):
    global checks_run
    name = path.name
    pack = json.loads(path.read_text())

    for key in ("app", "label", "matches", "controls", "validateUrls"):
        checks_run += 1
        if not pack.get(key):
            fail("SCHEMA", name, "(pack)", f"missing {key!r}")

    # Optional, but silently wrong if malformed: viewKey needs a list of
    # strings and falls back to the pathname for anything else, which puts two
    # views that share a path back on one page counter with nothing to show it.
    if "viewParams" in pack:
        checks_run += 1
        vp = pack["viewParams"]
        if not isinstance(vp, list) or not vp or not all(
            isinstance(x, str) and x for x in vp
        ):
            fail("SCHEMA", name, "(pack)",
                 "viewParams must be a non-empty list of non-empty parameter names")

    controls = pack.get("controls") or []
    by_id = {}
    for control in controls:
        cid = control.get("id") or "(no id)"
        checks_run += 1
        if cid in by_id:
            fail("DUPLICATE_ID", name, cid, "two controls share this id")
        by_id[cid] = control
        if control.get("op") not in OPS:
            fail("SCHEMA", name, cid, f"unknown op {control.get('op')!r}")

    # The pathnames this pack claims to validate. Anything outside them is a
    # surface no sweep visits, which is where defect 2 lived.
    pathnames = []
    for url in pack.get("validateUrls") or []:
        pathnames.append(urlparse(url).path or "/")

    for control in controls:
        cid = control.get("id") or "(no id)"
        paths = control.get("paths")

        # An empty list is not "no scope": engine.js reads it as "everywhere",
        # which is the opposite of what an empty list looks like.
        if isinstance(paths, list) and not paths:
            checks_run += 1
            fail("EMPTY_PATHS", name, cid,
                 "paths is [] which the engine reads as 'every page'; omit the key instead")

        compiled = compile_paths(paths)
        for pattern, regex in compiled:
            checks_run += 1
            if regex is None:
                fail("BAD_REGEX", name, cid, f"paths entry {pattern!r} does not compile")

        # Dead scope: no validated surface can ever exercise this control.
        if paths:
            checks_run += 1
            if not any(applies(control, p) for p in pathnames):
                fail("DEAD_SCOPE", name, cid,
                     f"paths {paths} match none of validateUrls {pathnames}")
            else:
                # Per-arm: one live arm hides the dead ones.
                for pattern, regex in compiled:
                    checks_run += 1
                    if regex and not any(regex.search(p) for p in pathnames):
                        fail("ARM_UNEXERCISED", name, cid,
                             f"paths arm {pattern!r} matches no validateUrl; "
                             "add the surface to validateUrls or drop the arm")

        redirect = control.get("redirect") or {}
        if redirect.get("from"):
            checks_run += 1
            try:
                source = re.compile(redirect["from"])
            except re.error:
                fail("BAD_REGEX", name, cid, f"redirect.from {redirect['from']!r} does not compile")
                source = None
            if source and not any(source.search(p) for p in pathnames):
                fail("DEAD_SCOPE", name, cid,
                     f"redirect.from {redirect['from']!r} matches no validateUrl, "
                     "so the rewrite is never exercised")

        # The two failure directions of a media scope are not symmetrical. A
        # scope that matches nothing leaves the bug; a scope read as "the whole
        # document" pauses the video the reader opened. `within || null` used to
        # send a missing, empty or misspelled key down the second path, so a
        # key allowlist here is the only thing standing between a typo and that
        # outcome — the engine drops the scope now, but silently.
        if "stopAutoplay" in control:
            sa = control["stopAutoplay"]
            checks_run += 1
            if sa is True:
                pass
            elif not isinstance(sa, dict):
                fail("STOP_AUTOPLAY", name, cid,
                     f"stopAutoplay is {sa!r}; it must be `true` for document-wide "
                     "or an object carrying `within`")
            else:
                extra = sorted(set(sa) - {"within"})
                if extra:
                    fail("STOP_AUTOPLAY", name, cid,
                         f"stopAutoplay has unread keys {extra}; only `within` is read, "
                         "so these scope nothing")
                within = sa.get("within")
                if not isinstance(within, str) or not within.strip():
                    fail("STOP_AUTOPLAY", name, cid,
                         f"stopAutoplay.within is {within!r}; it must be a non-empty "
                         "selector, or use `true` to mean the whole document")

        # The one control that makes a request, held to what it claims.
        #
        # Three things can go wrong in the rule file alone, and each is a
        # promise broken rather than a selector that misses. An endpoint
        # carrying a host sends the reader's cookies somewhere else; a control
        # with no `requests` sentence makes a request the options page cannot
        # tell the reader about; and a tier would arrive through a preset,
        # turning the only networked control on for a reader who pressed
        # "Standard" and read a label about friction.
        row = control.get("storiesRow")
        if row is not None:
            checks_run += 1
            endpoint = row.get("endpoint")
            if not isinstance(endpoint, str) or not endpoint.startswith("/") \
                    or endpoint.startswith("//") or re.search(r"[\\\s]", endpoint):
                fail("NETWORK_OFF_ORIGIN", name, cid,
                     f"storiesRow.endpoint is {endpoint!r}; it must be a same-origin "
                     "path so the request cannot leave the site the reader is on")
            checks_run += 1
            if not (control.get("requests") or "").strip():
                fail("NETWORK_UNDECLARED", name, cid,
                     "declares storiesRow but no `requests` sentence, so the options "
                     "page cannot tell the reader it makes a request")
            checks_run += 1
            if control.get("tiers"):
                fail("NETWORK_IN_PRESET", name, cid,
                     f"makes a request and is in tiers {control['tiers']}; a preset "
                     "must not switch on the only control that asks a site for anything")

        # A control the reader cannot untick, held to the two things that make
        # that acceptable: a switch that turns it off, and no preset pretending
        # to own it. A request nobody can decline is a refusal in the other
        # direction, which is the line this product holds.
        always = control.get("alwaysOn")
        if always is not None:
            checks_run += 1
            if always is not True:
                fail("ALWAYS_ON_SHAPE", name, cid,
                     f"alwaysOn is {always!r}; it must be the literal true, because "
                     "anything truthy would switch a control on permanently")
            checks_run += 1
            if control.get("tiers"):
                fail("ALWAYS_ON_IN_PRESET", name, cid,
                     f"is alwaysOn and is in tiers {control['tiers']}; presetState "
                     "leaves it out of the map, so the tier is a claim no preset keeps")
            checks_run += 1
            off = [o["id"] for o in controls if cid in (o.get("suppresses") or [])]
            if not off:
                fail("ALWAYS_ON_NO_OFF_SWITCH", name, cid,
                     "is alwaysOn and no control declares suppresses for it, so the "
                     "reader has no way to turn it off at all")

        for other_id in control.get("suppresses") or []:
            checks_run += 1
            other = by_id.get(other_id)
            if not other:
                fail("SUPPRESS_TARGET", name, cid,
                     f"suppresses {other_id!r} which does not exist")
                continue
            checks_run += 1
            # Suppression is applied per page, so a suppressor that cannot fire
            # where its target fires is an off switch that does nothing there.
            if not scopes_intersect(control, other, pathnames):
                fail("SUPPRESS_INERT", name, cid,
                     f"suppresses {other_id!r} but their path scopes share no "
                     "validateUrl, so it cannot switch it off where it runs")
            checks_run += 1
            if other_id in (control.get("conflictsWith") or []):
                fail("SUPPRESS_AND_CONFLICT", name, cid,
                     f"both suppresses and conflictsWith {other_id!r}; a suppressed "
                     "control never runs, so there is no conflict to report")

        # A hide keyed on another site's host, with nothing above it, reaches the
        # reader's own content. hide_meta_promos shipped "a[href*='threads.com']"
        # with no container and no paths, in the light preset, so a threads.com
        # link a reader had been sent on /direct/inbox/ was hidden too. The
        # instruction was to hide the nav promo; censoring other people's links
        # is a refusal of content the reader asked for.
        for selector in control.get("selectors") or []:
            for arm in split_list(selector):
                for host, anchored in off_site_hrefs(arm):
                    checks_run += 1
                    if not anchored:
                        fail("UNANCHORED_HREF", name, cid,
                             f"selector arm {arm!r} matches any link to "
                             f"{host!r} anywhere on the page, including one a "
                             "reader was sent; anchor it to the container it was measured in")

        # A control claiming the home screen must be able to fire on it.
        if "home" in (control.get("screens") or []) and paths:
            checks_run += 1
            if not applies(control, HOME_PATH):
                fail("SCREEN_UNREACHABLE", name, cid,
                     f"screens names 'home' but paths {paths} cannot match {HOME_PATH!r}")

        # `requires` is read only by src/shared/probe.js, never by the engine, so
        # it scopes the report and not the runtime. A control whose only scope is
        # `requires` runs on every page of the site while the report calls it
        # ABSENT.
        if control.get("requires") and not paths:
            checks_run += 1
            fail("REQUIRES_IS_NOT_SCOPE", name, cid,
                 f"requires {control['requires']!r} gates only the probe report; "
                 "declare paths or the control runs site-wide")

        # A control may sit in at most one switch, and every switch must name
        # controls that exist. The engine drops what it cannot use, so neither
        # mistake fails at runtime — it just renders a row that does nothing.
        for group in pack.get("groups") or []:
            gid = group.get("id")
            members = group.get("members") or []
            if cid not in members:
                continue
            checks_run += 1
            others = [g.get("id") for g in (pack.get("groups") or [])
                      if g.get("id") != gid and cid in (g.get("members") or [])]
            if others:
                fail("GROUP_DOUBLE", name, cid,
                     f"is in switch {gid!r} and also {others!r}; one control "
                     "answers to one switch")
            # Tiers decide what a preset switches ON. Members that disagree
            # would leave one row reading on with part of it off, and the
            # reader has no row to see the difference on.
            mine = sorted(control.get("tiers") or [])
            for other_id in members:
                other = by_id.get(other_id)
                if other is None:
                    checks_run += 1
                    fail("GROUP_MEMBER_MISSING", name, gid,
                         f"names {other_id!r} which does not exist")
                    continue
                if sorted(other.get("tiers") or []) != mine:
                    checks_run += 1
                    fail("GROUP_TIERS_DIFFER", name, gid,
                         f"{cid} is in tiers {mine} but {other_id} is in "
                         f"{sorted(other.get('tiers') or [])}; a preset would "
                         "half-apply this switch")

        for other_id in control.get("conflictsWith") or []:
            checks_run += 1
            other = by_id.get(other_id)
            if not other:
                fail("CONFLICT_TARGET", name, cid, f"conflictsWith {other_id!r} which does not exist")
                continue
            if cid not in (other.get("conflictsWith") or []):
                fail("CONFLICT_ASYMMETRIC", name, cid,
                     f"conflictsWith {other_id!r} but {other_id} does not name it back")
            if not scopes_intersect(control, other, pathnames):
                fail("CONFLICT_INERT", name, cid,
                     f"conflictsWith {other_id!r} but their path scopes share no validateUrl")

        pagination = control.get("pagination")
        if not pagination:
            continue

        for key in ("item", "container"):
            checks_run += 1
            if not pagination.get(key):
                fail("PAGINATION_SHAPE", name, cid,
                     f"pagination declares no {key!r}; without it placementTarget "
                     "falls through to document.body")
        for key in ("pageSize", "maxPages"):
            checks_run += 1
            value = pagination.get(key)
            if not isinstance(value, (int, float)) or isinstance(value, bool) or value <= 0:
                fail("PAGINATION_SHAPE", name, cid, f"pagination {key} is {value!r}, not a positive number")

        # Defect 1. A loader entry of one compound is a whole-document match.
        # Compounds, not a substring scan: `ytd-continuation-item-renderer[a='b
        # c']` carries a space and is still every continuation on the page.
        loaders = pagination.get("loader")
        if isinstance(loaders, str):
            loaders = [loaders]
        for entry in loaders or []:
            for arm in split_list(entry):
                checks_run += 1
                if len(compounds(arm)) < 2:
                    fail("BARE_LOADER", name, cid,
                         f"loader arm {arm!r} is unscoped, so sealing it hides every "
                         "match on the page, not the surface's own loader")

    # Defect-3 family: one control's hide removes another's pagination target.
    for control in controls:
        pagination = control.get("pagination")
        if not pagination:
            continue
        cid = control["id"]
        targets = []
        for field in PAGINATION_SELECTOR_FIELDS:
            value = pagination.get(field)
            entries = value if isinstance(value, list) else [value]
            for entry in entries:
                for arm in split_list(entry or ""):
                    targets.append((field, arm))

        for other in controls:
            if other is control or other.get("op") not in HIDING_OPS:
                continue
            if not other.get("selectors"):
                continue
            declared = cid in (other.get("conflictsWith") or []) or \
                other["id"] in (control.get("conflictsWith") or [])
            if declared:
                continue
            if not scopes_intersect(control, other, pathnames):
                continue
            for hide_selector in other["selectors"]:
                for arm in split_list(hide_selector):
                    for field, target in targets:
                        checks_run += 1
                        why = dominates(arm, target)
                        if why:
                            fail("UNDECLARED_OVERLAP", name, cid,
                                 f"pagination.{field} {target!r} is removed by "
                                 f"{other['id']} ({why}) on a shared surface, and neither "
                                 "control declares conflictsWith the other")

    # Blur and grey merge into one CSS filter by grouping on the joined selector
    # list, so a selector in one and not the other silently splits the group.
    degrade = {}
    for control in controls:
        if control.get("op") != "DEGRADE":
            continue
        degrade.setdefault(tuple(control.get("selectors") or []), []).append(control["id"])
    if len(degrade) > 1:
        checks_run += 1
        fail("DEGRADE_SPLIT", name, ", ".join(sorted(i for ids in degrade.values() for i in ids)),
             "DEGRADE controls carry different selector lists, so blur and grey "
             "cannot merge into one filter declaration")


#: What the two anchoring checks must say, case by case.
#:
#: These exist because the checks they cover were defeated by their own test
#: rather than by a clever selector: a substring scan for a combinator passes
#: any arm with a space in it, so UNANCHORED_HREF held for the one shape it was
#: written against and for nothing else. A check nothing exercises in both
#: directions is a check nobody knows the state of.
#:
#: (selector arm, the off-site hosts that are UNANCHORED in it)
HREF_CASES = [
    ("a[href*='threads.com']", ["threads.com"]),
    ("footer[role='contentinfo'] a[href*='threads.com']", []),
    ("nav a[href*='threads.com']", []),
    ("div[role='navigation'] > a[href*='threads.com']", []),
    ("footer a[href*='threads.com'] span", []),
    # The defeat: a space inside an attribute value anchored nothing, and the
    # scan could not tell it from a descendant combinator.
    ("a[href*='threads.com'][aria-label='open in the Threads app']", ["threads.com"]),
    # A descendant below an unanchored subject is still every such link.
    ("a[href*='threads.com'] span", ["threads.com"]),
    ("li:has(> a[href*='threads.com'])", ["threads.com"]),
    # A path substring can only come from this site's own routing.
    ("a[href*='/explore/']", []),
    ("main a[href*='/r/popular']", []),
    ("div[role='presentation'] a[href*='edits.instagram.com']", []),
]

#: (loader arm, is it scoped to a surface)
LOADER_CASES = [
    ("ytd-continuation-item-renderer", False),
    ("ytd-continuation-item-renderer[data-id='a b']", False),
    ("#feed .loader", True),
    ("main > div:last-child", True),
    ("div[role='progressbar']", False),
    ("main div[role='progressbar']", True),
]


def self_test():
    """Exercise the anchoring predicates in both directions."""
    wrong = []
    cases = 0
    for arm, expected in HREF_CASES:
        cases += 1
        got = sorted(host for host, anchored in off_site_hrefs(arm) if not anchored)
        if got != sorted(expected):
            wrong.append(f"off_site_hrefs({arm!r}) flagged {got}, expected {sorted(expected)}")
    for arm, scoped in LOADER_CASES:
        cases += 1
        got = len(compounds(arm)) >= 2
        if got != scoped:
            wrong.append(f"compounds({arm!r}) reads as "
                         f"{'scoped' if got else 'bare'}, expected "
                         f"{'scoped' if scoped else 'bare'}")
    for line in wrong:
        print("SELF_TEST " + line)
    print(f"{cases} predicate cases, {len(wrong)} wrong")
    return 1 if wrong else 0


def main():
    if "--self-test" in sys.argv[1:]:
        return self_test()
    if not RULES:
        print(f"no rule packs found under {ROOT / 'rules'}", file=sys.stderr)
        return 2
    for path in RULES:
        try:
            check_pack(path)
        except json.JSONDecodeError as err:
            violations.append(f"UNPARSEABLE {path.name}: {err}")
    for line in violations:
        print(line)
    print(f"{checks_run} scope assertions over {len(RULES)} packs, {len(violations)} violations")
    return 1 if violations else 0


if __name__ == "__main__":
    sys.exit(main())
