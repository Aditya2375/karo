/**
 * Karo — the part the person sees, on the page they already have open.
 *
 * A quiet mark in the bottom-right corner. Ctrl+Shift+Space arms it; Space held
 * is one sentence (push to talk), Space tapped is hands-free listening.
 * While the work happens a strip shows one line per step, and a line only turns
 * into a tick when the page itself confirms it. Anything irreversible stops at
 * a card over the page and waits for an explicit yes.
 *
 * Escape always gets out.
 */

(() => {
  if (window.__karoMounted) return;
  window.__karoMounted = true;

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .wrap {
      position: fixed; right: 18px; bottom: 18px; z-index: 2147483647;
      display: flex; flex-direction: column; align-items: flex-end; gap: 10px;
      font: 13px/1.45 -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #f4f1ea; pointer-events: none;
    }
    .wrap > * { pointer-events: auto; }

    .mark {
      width: 42px; height: 42px; border-radius: 50%; border: 1px solid rgba(255,255,255,.16);
      background: radial-gradient(circle at 35% 30%, #2b2b2b, #101010 70%);
      box-shadow: 0 6px 18px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.08);
      display: grid; place-items: center; cursor: pointer; opacity: .62;
      transition: opacity .18s ease, transform .18s ease; padding: 0; position: relative;
    }
    .mark:hover, .mark.hot { opacity: 1; transform: translateY(-1px); }
    .mark svg { width: 19px; height: 19px; display: block; }
    .mark .dot {
      position: absolute; top: 3px; right: 3px; width: 7px; height: 7px; border-radius: 50%;
      background: #d9534f; box-shadow: 0 0 0 2px #101010; transition: background .2s;
    }
    .mark .dot.live { background: #4bbf73; }
    .mark .ring {
      position: absolute; inset: -6px; border-radius: 50%; border: 2px solid rgba(255,140,60,.0);
      transition: border-color .2s;
    }
    .mark.listening .ring { border-color: rgba(255,140,60,.75); animation: pulse 1.4s ease-out infinite; }
    .mark.handsfree .ring { border-color: rgba(75,191,115,.85); animation: none; }
    .mark.handsfree { opacity: 1; }
    .mode { font-size: 9.5px; letter-spacing: .08em; color: #4bbf73; border: 1px solid rgba(75,191,115,.5); border-radius: 4px; padding: 0 4px; }
    .mode[hidden] { display: none; }
    @keyframes pulse { 0% { transform: scale(.92); opacity: .9 } 100% { transform: scale(1.25); opacity: 0 } }

    .panel {
      width: 342px; max-height: 62vh; overflow: hidden; border-radius: 14px;
      background: rgba(18,18,18,.94); border: 1px solid rgba(255,255,255,.10);
      box-shadow: 0 16px 40px rgba(0,0,0,.45); backdrop-filter: blur(10px);
      display: flex; flex-direction: column;
    }
    .panel[hidden] { display: none; }
    .head {
      display: flex; align-items: center; gap: 8px; padding: 10px 12px 8px;
      border-bottom: 1px solid rgba(255,255,255,.07);
    }
    .head .phase { flex: 1; font-size: 13px; color: #f4f1ea; letter-spacing: .1px; }
    .head .esc { font-size: 10.5px; color: #8c8c8c; border: 1px solid rgba(255,255,255,.14); border-radius: 5px; padding: 1px 5px; }
    .spin { width: 9px; height: 9px; border-radius: 50%; background: #ff8c3c; animation: blink 1s ease-in-out infinite; flex: none; }
    @keyframes blink { 0%,100% { opacity: .25 } 50% { opacity: 1 } }

    .lines { padding: 6px 12px 4px; overflow-y: auto; min-height: 0; flex: 1 1 auto; }
    .line { display: flex; gap: 8px; padding: 3.5px 0; font-size: 12.5px; color: #d9d5cc; }
    .line .g { width: 12px; flex: none; text-align: center; color: #6f6f6f; }
    .line.start .g { color: #ff8c3c; }
    .line.ok .g { color: #4bbf73; }
    .line.fail .g { color: #e05c56; }
    .line.skip .g { color: #8a8a8a; }
    .line .t { flex: 1; }
    .line .ev { display: block; color: #8c8c8c; font-size: 11px; margin-top: 1px; }
    .line.dim { opacity: .6; }

    .type[hidden] { display: none; }
    .type { display: flex; gap: 6px; padding: 8px 10px 10px; border-top: 1px solid rgba(255,255,255,.07); }
    .type input {
      flex: 1; min-width: 0; background: #0c0c0c; border: 1px solid rgba(255,255,255,.14);
      border-radius: 8px; color: #f4f1ea; font: 12.5px/1.4 inherit; padding: 7px 9px; outline: none;
    }
    .type input:focus { border-color: rgba(255,140,60,.65); }
    .type input::placeholder { color: #6f6f6f; }
    .type button {
      background: #ff8c3c; color: #171310; border: 0; border-radius: 8px; padding: 0 11px;
      font: 600 12px inherit; cursor: pointer;
    }
    .hintline { padding: 0 12px 9px; font-size: 11px; color: #9a948a; }
    .hintline.warn { color: #e0a75c; }

    .gate {
      position: fixed; right: 18px; bottom: 72px; width: 344px; z-index: 2147483647;
      border-radius: 16px; background: #faf7f0; color: #191714;
      box-shadow: 0 22px 60px rgba(0,0,0,.5), 0 0 0 1px rgba(0,0,0,.12);
      font: 13px/1.45 -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      overflow: hidden; pointer-events: auto;
    }
    .gate[hidden] { display: none; }
    .gate .bar { height: 4px; background: linear-gradient(90deg, #ff8c3c, #e05c56); }
    .gate .body { padding: 14px 16px 12px; }
    .gate .kicker { font-size: 10.5px; letter-spacing: .09em; text-transform: uppercase; color: #8a6a4a; }
    .gate h3 { margin: 5px 0 2px; font-size: 16.5px; line-height: 1.25; font-weight: 650; }
    .gate .amount { font-size: 30px; font-weight: 700; letter-spacing: -.5px; margin: 8px 0 2px; }
    .gate .amount small { font-size: 13px; font-weight: 500; color: #6d6a64; margin-left: 4px; }
    .gate dl { margin: 10px 0 0; display: grid; grid-template-columns: 84px 1fr; gap: 5px 10px; }
    .gate dt { color: #7c7770; font-size: 11.5px; }
    .gate dd { margin: 0; font-size: 12px; }
    .gate .acts { display: flex; gap: 8px; padding: 0 16px 16px; }
    .gate button { flex: 1; border-radius: 10px; padding: 10px 8px; font: 600 13px inherit; cursor: pointer; border: 1px solid transparent; }
    .gate .yes { background: #191714; color: #faf7f0; }
    .gate .no { background: #efe9dd; color: #191714; border-color: rgba(0,0,0,.08); }
    .gate .note { padding: 0 16px 12px; font-size: 11px; color: #7c7770; }
    .gate .note.warn { color: #a4462f; }
  `;

  const host = document.createElement("div");
  host.id = "__karo_host";
  host.style.cssText = "all:initial;position:fixed;inset:0;width:0;height:0;z-index:2147483647;";
  const root = host.attachShadow({ mode: "open" });
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement("style");
    style.textContent = CSS;
    root.appendChild(style);
  }

  const wrap = document.createElement("div");
  wrap.className = "wrap";
  wrap.innerHTML = `
    <div class="panel" hidden>
      <div class="head"><span class="spin"></span><span class="phase">Sun raha hoon…</span><span class="mode" hidden>LIVE</span><span class="esc">Esc</span></div>
      <div class="lines"></div>
      <div class="type" hidden><input type="text" autocomplete="off" spellcheck="false" placeholder="Yahan likh dein…"><button type="button">↵</button></div>
      <div class="hintline" hidden></div>
    </div>
    <button class="mark" type="button" title="Karo — Ctrl+Shift+Space">
      <span class="ring"></span>
      <svg viewBox="0 0 24 24" fill="none" stroke="#f4f1ea" stroke-width="1.9" stroke-linecap="round">
        <rect x="9" y="3" width="6" height="11" rx="3"></rect>
        <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"></path>
      </svg>
      <span class="dot"></span>
    </button>`;

  const gateEl = document.createElement("div");
  gateEl.className = "gate";
  gateEl.hidden = true;
  gateEl.tabIndex = -1;
  gateEl.innerHTML = `
    <div class="bar"></div>
    <div class="body">
      <div class="kicker">Aapka confirmation chahiye</div>
      <h3></h3>
      <div class="amount" hidden></div>
      <dl></dl>
    </div>
    <div class="note" hidden></div>
    <div class="acts">
      <button class="no" type="button"></button>
      <button class="yes" type="button"></button>
    </div>`;

  root.appendChild(wrap);
  root.appendChild(gateEl);
  (document.body || document.documentElement).appendChild(host);

  const el = {
    mark: wrap.querySelector(".mark"),
    dot: wrap.querySelector(".dot"),
    panel: wrap.querySelector(".panel"),
    phase: wrap.querySelector(".phase"),
    mode: wrap.querySelector(".mode"),
    spin: wrap.querySelector(".spin"),
    lines: wrap.querySelector(".lines"),
    type: wrap.querySelector(".type"),
    input: wrap.querySelector(".type input"),
    send: wrap.querySelector(".type button"),
    hint: wrap.querySelector(".hintline"),
    gate: gateEl,
    gateTitle: gateEl.querySelector("h3"),
    gateAmount: gateEl.querySelector(".amount"),
    gateFacts: gateEl.querySelector("dl"),
    gateNote: gateEl.querySelector(".note"),
    gateYes: gateEl.querySelector(".yes"),
    gateNo: gateEl.querySelector(".no"),
  };

  let connected = false;
  let busy = false;
  let gate = null;
  let rows = new Map();
  let idleTimer = null;

  // ---------------------------------------------------------------- messaging

  function toWorker(msg) {
    try {
      return chrome.runtime.sendMessage(msg).catch(() => null);
    } catch {
      return Promise.resolve(null);
    }
  }

  // ---------------------------------------------------------------- panel

  function openPanel() {
    el.panel.hidden = false;
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function hidePanelSoon(ms) {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!busy && mode === "idle") {
        el.panel.hidden = true;
        el.type.hidden = true;
        el.hint.hidden = true;
      }
    }, ms);
  }

  function setPhase(text, spinning) {
    el.phase.textContent = text;
    el.spin.hidden = !spinning;
  }

  function setHint(text, warn) {
    if (!text) {
      el.hint.hidden = true;
      return;
    }
    el.hint.hidden = false;
    el.hint.textContent = text;
    el.hint.className = `hintline${warn ? " warn" : ""}`;
  }

  function row(id, label, status, evidence) {
    let node = rows.get(id);
    if (!node) {
      node = document.createElement("div");
      node.className = "line start";
      node.innerHTML = `<span class="g">●</span><span class="t"></span>`;
      node.querySelector(".t").textContent = label || "";
      el.lines.appendChild(node);
      rows.set(id, node);
      el.lines.scrollTop = el.lines.scrollHeight;
    }
    node.className = `line ${status}`;
    const glyph = { start: "●", ok: "✓", fail: "✗", skip: "–" }[status] || "●";
    node.querySelector(".g").textContent = glyph;
    if (label) node.querySelector(".t").firstChild && (node.querySelector(".t").firstChild.textContent = label);
    let ev = node.querySelector(".ev");
    if (evidence) {
      if (!ev) {
        ev = document.createElement("span");
        ev.className = "ev";
        node.querySelector(".t").appendChild(ev);
      }
      ev.textContent = String(evidence).slice(0, 140);
    }
    el.lines.scrollTop = el.lines.scrollHeight;
  }

  // ---------------------------------------------------------------- gate

  function openGate(g) {
    gate = g;
    openPanel();
    el.gateTitle.textContent = g.title || "Aage badhein?";
    if (g.amount && typeof g.amount.value === "number") {
      el.gateAmount.hidden = false;
      el.gateAmount.innerHTML = `₹${g.amount.value}<small>${g.amount.currency || "INR"}</small>`;
    } else {
      el.gateAmount.hidden = true;
    }
    el.gateFacts.textContent = "";
    for (const fact of g.facts || []) {
      const dt = document.createElement("dt");
      dt.textContent = fact.label || "";
      const dd = document.createElement("dd");
      dd.textContent = fact.value || "";
      el.gateFacts.append(dt, dd);
    }
    el.gateYes.textContent = g.confirmLabel || "Haan";
    el.gateNo.textContent = g.cancelLabel || "Nahi, ruko";
    if (g.irreversible) {
      el.gateNote.hidden = false;
      el.gateNote.className = "note warn";
      el.gateNote.textContent = "Yeh wapas nahi hoga.";
    } else {
      el.gateNote.hidden = true;
    }
    el.gate.hidden = false;
    el.gate.focus({ preventScroll: true });
  }

  function closeGate() {
    gate = null;
    el.gate.hidden = true;
  }

  function decide(decision) {
    if (!gate) return;
    const id = gate.id;
    closeGate();
    setPhase(decision === "confirmed" ? "Theek hai, aage badh raha hoon…" : "Ruk gaya.", decision === "confirmed");
    toWorker({ type: "karo/gate", id, decision });
  }

  el.gateYes.addEventListener("click", () => decide("confirmed"));
  el.gateNo.addEventListener("click", () => decide("cancelled"));

  // ---------------------------------------------------------------- speech

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const TAP_MS = 300;

  // idle -> armed (shortcut pressed) -> holding (space down) -> hands (tap) -> idle
  let mode = "idle";
  let downAt = 0;
  let heard = "";
  let recognition = null;

  function setMode(next) {
    mode = next;
    el.mark.classList.toggle("listening", next === "holding");
    el.mark.classList.toggle("handsfree", next === "hands");
    el.mark.classList.toggle("hot", next === "armed");
    el.mode.hidden = next !== "hands";
  }

  /** Ctrl+Shift+Space arms the panel. Nothing is recorded until Space goes down. */
  function arm() {
    if (busy) return;
    openPanel();
    setMode("armed");
    heard = "";
    setPhase("Space dabaye rakhein, ya halka tap karein", false);
    setHint("Hold karke boliye = ek line. Tap = hands-free.", false);
    el.type.hidden = true;
    el.input.blur();
    toWorker({ type: "karo/listen" });
  }

  function startRecognition(continuous) {
    if (!SR) return;
    try {
      recognition = new SR();
      recognition.lang = "en-IN";
      recognition.interimResults = true;
      recognition.continuous = continuous;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          if (res.isFinal) {
            const sentence = res[0].transcript.replace(/\s+/g, " ").trim();
            if (mode === "hands") {
              if (sentence) send(sentence);
            } else {
              heard += " " + sentence;
            }
          } else {
            interim += res[0].transcript;
          }
        }
        const live = (heard + " " + interim).replace(/\s+/g, " ").trim();
        if (live && mode !== "idle") setPhase(`“${live.slice(-70)}”`, false);
      };
      recognition.onerror = (event) => {
        if (event.error === "no-speech" || event.error === "aborted") return;
        setHint("Mic se nahi aaya. Likh dein.", true);
        if (mode === "hands") stopListening();
      };
      recognition.onend = () => {
        // Chrome ends a hands-free session after a pause; keep it open.
        if (mode === "hands") {
          recognition = null;
          startRecognition(true);
        }
      };
      recognition.start();
    } catch {
      setHint("Mic se nahi aaya. Likh dein.", true);
    }
  }

  function stopRecognition() {
    if (!recognition) return;
    try {
      recognition.onend = null;
      recognition.onresult = null;
      recognition.stop();
    } catch {
      /* already stopped */
    }
    recognition = null;
  }

  function spaceDown() {
    if (mode === "hands") {
      stopListening();
      return;
    }
    if (mode !== "armed") return;
    downAt = Date.now();
    heard = "";
    setMode("holding");
    setPhase("Sun raha hoon…", false);
    setHint("Chhodne par bhej dunga.", false);
    startRecognition(false);
  }

  function spaceUp() {
    if (mode !== "holding") return;
    const held = Date.now() - downAt;
    if (held < TAP_MS) {
      // A tap: hands-free, it keeps listening.
      setMode("hands");
      setPhase("Sun raha hoon…", false);
      setHint("Bolte rahiye. Band karne ke liye Space ya Escape.", false);
      if (!recognition) startRecognition(true);
      else {
        stopRecognition();
        startRecognition(true);
      }
      return;
    }
    const sentence = heard.replace(/\s+/g, " ").trim();
    stopRecognition();
    setMode("idle");
    if (sentence) {
      send(sentence);
      return;
    }
    setPhase("Kuch nahi aaya.", false);
    setHint("Yahan likh dein, Enter dabayein.", true);
    el.type.hidden = false;
    el.input.focus({ preventScroll: true });
  }

  function stopListening() {
    stopRecognition();
    setMode("idle");
    setPhase("Band. Space dabayein jab bolna ho.", false);
    setHint("", false);
  }

  /** A sentence arrived: run it. In hands-free the mic stays open. */
  function send(sentence) {
    const clean = String(sentence || "").trim();
    if (!clean) return;
    if (busy) {
      setHint("Ek kaam chal raha hai, phir sunta hoon.", true);
      return;
    }
    heard = "";
    rows = new Map();
    el.lines.textContent = "";
    if (mode !== "hands") {
      setMode("idle");
      el.type.hidden = true;
    }
    openPanel();
    setPhase("Samajh raha hoon…", true);
    toWorker({ type: "karo/submit", text: clean, source: "voice" });
  }

  // ---------------------------------------------------------------- input

  // The mark is push-to-talk as well: hold it, speak, let go. A quick click
  // taps it into hands-free, the same as Space.
  el.mark.addEventListener("mousedown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (gate) {
      el.gate.focus({ preventScroll: true });
      return;
    }
    arm();
    spaceDown();
  });
  el.mark.addEventListener("mouseup", (event) => {
    event.preventDefault();
    event.stopPropagation();
    spaceUp();
  });
  el.mark.addEventListener("mouseleave", () => {
    if (mode === "holding") spaceUp();
  });

  el.send.addEventListener("click", () => {
    const text = el.input.value;
    el.input.value = "";
    setMode("idle");
    send(text);
  });

  el.input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      const text = el.input.value;
      el.input.value = "";
      setMode("idle");
      send(text);
    }
    if (event.key === "Escape") {
      el.input.value = "";
      setMode("idle");
      el.panel.hidden = true;
    }
  });

  // Space is ours only while the shortcut has armed us, so pages that use
  // Space keep working the rest of the time.
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === " " && (mode !== "idle" || !el.panel.hidden)) {
        // Ours while the panel is open: a space must never scroll his page.
        event.preventDefault();
        event.stopPropagation();
        if ((mode === "armed" || mode === "hands") && !event.repeat) spaceDown();
        return;
      }
      if (event.key !== "Escape") return;
      if (gate) {
        event.preventDefault();
        decide("cancelled");
        return;
      }
      if (mode !== "idle") {
        event.preventDefault();
        stopListening();
        return;
      }
      if (!el.panel.hidden) {
        el.panel.hidden = true;
        el.type.hidden = true;
        toWorker({ type: "karo/cancel" });
        setPhase("Ruk gaya.", false);
      }
    },
    true,
  );

  document.addEventListener(
    "keyup",
    (event) => {
      if (event.key !== " " || mode !== "holding") return;
      event.preventDefault();
      event.stopPropagation();
      spaceUp();
    },
    true,
  );

  // ---------------------------------------------------------------- worker frames

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg.type !== "string") return;

    switch (msg.type) {
      case "karo/status":
        connected = !!msg.connected;
        el.dot.classList.toggle("live", connected);
        if (!connected && el.panel.hidden) el.mark.title = "Karo — engine se connection nahi hai";
        return;

      case "karo/listen":
        arm();
        return;

      case "karo/start":
        connected = msg.connected !== false;
        busy = true;
        openPanel();
        setPhase("Kaam shuru…", true);
        el.type.hidden = true;
        return;

      case "karo/plan":
        busy = true;
        setPhase("Kaam kar raha hoon…", true);
        return;

      case "karo/step":
        openPanel();
        row(msg.id, msg.label, msg.status === "start" ? "start" : msg.status, msg.evidence);
        return;

      case "karo/retry":
        openPanel();
        row(msg.id, null, "start", `phir se koshish ${msg.attempt}/${msg.of}: ${msg.reason || ""}`);
        return;

      case "karo/phase":
        if (msg.phase === "acting") setPhase("Kaam kar raha hoon…", true);
        else if (msg.phase === "thinking") setPhase("Samajh raha hoon…", true);
        else if (msg.phase === "speaking") setPhase("Bol raha hoon…", false);
        else if (msg.phase === "done") setPhase("Ho gaya.", false);
        else if (msg.phase === "idle") setPhase("Ruk gaya.", false);
        return;

      case "karo/say":
        openPanel();
        setPhase(String(msg.text || "").slice(0, 120), false);
        return;

      case "karo/gate":
        busy = true;
        openGate(msg.gate || {});
        return;

      case "karo/gate-close":
        closeGate();
        return;

      case "karo/notice":
        openPanel();
        setHint(msg.message, msg.level === "warn");
        return;

      case "karo/error":
        busy = false;
        openPanel();
        setPhase("Nahi ho paya.", false);
        setHint(msg.message, true);
        hidePanelSoon(9000);
        return;

      case "karo/done":
        busy = false;
        openPanel();
        setPhase(msg.ok ? "Ho gaya." : "Nahi hua.", false);
        setHint(String(msg.summary || "").slice(0, 220), !msg.ok);
        hidePanelSoon(11000);
        return;

      default:
        return;
    }
  });

  // A cold worker cannot push the first status, so ask once on load.
  toWorker({ type: "karo/status-request" }).then((status) => {
    if (!status) return;
    connected = !!status.connected;
    el.dot.classList.toggle("live", connected);
  });

  // A page that loads mid-task (the site navigates, the person clicks a link)
  // must not lose the strip: ask the worker what the task looks like right now.
  toWorker({ type: "karo/state-request" }).then((snap) => {
    if (!snap || !Array.isArray(snap.rows) || snap.rows.length === 0) return;
    rows = new Map();
    el.lines.textContent = "";
    for (const r of snap.rows) row(r.id, r.label, r.status, r.evidence);
    openPanel();
    if (snap.gate) openGate(snap.gate);
    if (snap.busy) {
      busy = true;
      setPhase("Kaam kar raha hoon…", true);
    } else if (snap.summary) {
      setPhase("Ho gaya.", false);
      setHint(String(snap.summary).slice(0, 220), false);
    }
  });

  // Nudge a sleeping worker while a task is open, so the socket stays up.
  setInterval(() => {
    if (!el.panel.hidden || busy) toWorker({ type: "karo/listen" });
  }, 25000);
})();
