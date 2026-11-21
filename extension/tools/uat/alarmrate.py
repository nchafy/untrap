#!/usr/bin/env python3
"""Does the heartbeat fire as often as the time log assumes?

`src/background/sw.js` asks for `periodInMinutes: 15/60` and adds
HEARTBEAT_SECONDS = 15 to the day's total on every fire. The arithmetic is only
right if Chrome actually fires it every 15 seconds. Chrome enforces a minimum
alarm period, and a clamped alarm would make the log run slow by exactly the
ratio between the period asked for and the period kept — a quiet undercount in
the one number the product says nothing else offers.

Focus cannot be held from automation (the heartbeat skips any tick where no
Chrome window has OS focus, and `osascript ... activate` did not stick here), so
the rate is measured on its own: an alarm created with the same period as the
heartbeat's, counted over several minutes.
"""
import json, os, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uta

WATCH = int(os.environ.get("WATCH_SECONDS", "300"))
PERIOD = 15.0 / 60.0  # exactly what sw.js asks for


def main():
    sw = uta.SW()
    print("the heartbeat as Chrome kept it:",
          json.dumps(sw.ev("(async()=>await chrome.alarms.getAll())()")))

    # Count fires of an alarm created with the heartbeat's own period.
    sw.ev("""(async()=>{
      self.__utaFires = [];
      if (!self.__utaProbeWired) {
        self.__utaProbeWired = true;
        chrome.alarms.onAlarm.addListener((a) => {
          if (a.name === 'uta-rate-probe') self.__utaFires.push(Date.now());
        });
      }
      await chrome.alarms.clear('uta-rate-probe');
      await chrome.alarms.create('uta-rate-probe', {periodInMinutes: %r});
      return true})()""" % PERIOD)

    start = time.time()
    print("\n  elapsed  fires")
    while time.time() - start < WATCH:
        time.sleep(20)
        n = sw.ev("(self.__utaFires||[]).length")
        print("  %7ds  %s" % (round(time.time() - start), n), flush=True)

    fires = sw.ev("(self.__utaFires||[]).slice()") or []
    elapsed = time.time() - start
    sw.ev("(async()=>{await chrome.alarms.clear('uta-rate-probe');return 1})()")

    print("\n  %d fires in %.0fs" % (len(fires), elapsed))
    if len(fires) >= 2:
        gaps = [round((fires[i] - fires[i - 1]) / 1000.0, 1) for i in range(1, len(fires))]
        print("  seconds between fires:", gaps)
        avg = sum(gaps) / len(gaps)
        print("  average period kept: %.1fs; asked for %.0fs" % (avg, PERIOD * 60))
        print("  the log adds 15s per fire, so it records %.2f seconds per real second"
              % (15.0 / avg))
        if avg > PERIOD * 60 * 1.5:
            print("  => CLAMPED. The time report undercounts by about %.0f%%."
                  % (100 * (1 - 15.0 / avg)))
        else:
            print("  => the period is honoured; the arithmetic is right.")
    else:
        print("  too few fires to measure a period")
    sw.close()


if __name__ == "__main__":
    main()
