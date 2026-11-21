"""Map Instagram profile-page counts and reinforcers. Read-only: writes no settings."""
import sys, json, time, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uta

PROBE = r"""
(() => {
  const out = {url: location.href, nodes: document.querySelectorAll('*').length};
  const c = (s) => { try { return document.querySelectorAll(s).length } catch(e) { return 'ERR:'+e.message } };
  const vis = (el) => { const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width>0 && r.height>0 && st.visibility!=='hidden' && st.display!=='none'; };
  const cv = (s) => { try { return [...document.querySelectorAll(s)].filter(vis).length } catch(e) { return 'ERR' } };
  out.counts = {};
  for (const s of SELECTORS) out.counts[s] = [c(s), cv(s)];
  return out;
})()
"""

def probe(t, sels):
    js = "const SELECTORS=" + json.dumps(sels) + ";" + PROBE
    return t.ev("(()=>{" + js + "})()")

def main():
    print("ok")

if __name__ == "__main__":
    main()
