(() => {
  "use strict";
  const params = new URLSearchParams(location.search);
  const app = params.get("app") || "";
  const to = params.get("to") || "";

  const $ = (id) => document.getElementById(id);
  const go = $("go");

  let needDelay = false;
  let needConfirm = false;
  let phrase = "";
  let delayDone = false;

  /**
   * With no sentence of your own, the word "continue" is the password. With one,
   * any real answer counts — the point is to make you articulate something, not
   * to transcribe. Either way it unlocks; nothing here can refuse you.
   */
  function typedOk() {
    if (!needConfirm) return true;
    const typed = $("field").value.trim();
    if (phrase) return typed.length >= 3;
    return typed.toLowerCase() === "continue";
  }

  function refresh() {
    go.disabled = !(delayDone && typedOk());
  }

  async function pass() {
    if (go.disabled) return;
    try {
      await chrome.runtime.sendMessage({ type: "gate-passed", app });
    } catch {}
    // Always let through — that is the whole contract of this screen.
    location.replace(to || "about:blank");
  }

  go.addEventListener("click", pass);
  $("field").addEventListener("input", refresh);
  $("field").addEventListener("keydown", (e) => {
    if (e.key === "Enter") pass();
  });
  $("back").addEventListener("click", (e) => {
    e.preventDefault();
    location.replace("about:blank");
  });

  function startDelay(seconds) {
    let left = seconds;
    $("count").textContent = String(left);
    $("delayText").textContent = `Opening in ${left} second${left === 1 ? "" : "s"}. You can close this tab instead.`;
    const tick = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        clearInterval(tick);
        delayDone = true;
        $("count").textContent = "0";
        $("delayText").textContent = "Ready when you are.";
        refresh();
        if (!needConfirm) go.focus();
        return;
      }
      $("count").textContent = String(left);
      $("delayText").textContent = `Opening in ${left} second${left === 1 ? "" : "s"}. You can close this tab instead.`;
    }, 1000);
  }

  (async () => {
    let gate = { delay: false, delaySeconds: 5, confirm: false, phrase: "" };
    try {
      const got = await chrome.storage.local.get("settings");
      if (got.settings?.gate) gate = { ...gate, ...got.settings.gate };
    } catch {}

    needDelay = !!gate.delay;
    needConfirm = !!gate.confirm;
    phrase = (gate.phrase || "").trim();
    delayDone = !needDelay;

    if (needDelay) {
      $("delayBlock").hidden = false;
      startDelay(Math.max(1, Number(gate.delaySeconds) || 5));
    }
    if (needConfirm) {
      $("confirmBlock").hidden = false;
      if (phrase) {
        $("askHeading").textContent = "You wrote this for yourself";
        $("ask").textContent = `“${phrase}”`;
        $("field").placeholder = "answer in a few words";
      } else {
        $("ask").innerHTML = "Type <b>continue</b> to go on.";
      }
      $("field").focus();
    }
    // Neither gate on means this page should never have opened; let it through at once.
    if (!needDelay && !needConfirm) pass();
    refresh();
  })();
})();
