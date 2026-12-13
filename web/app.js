/* Karo 1.0.0 — built from main.ts. Do not edit by hand. */
"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // contract.ts
  var SERVER_TYPES = /* @__PURE__ */ new Set([
    "hello",
    "phase",
    "plan",
    "step.start",
    "step.verify",
    "step.retry",
    "step.skip",
    "gate.open",
    "gate.close",
    "speech.start",
    "speech.end",
    "notice",
    "error",
    "done"
  ]);
  function parseServerEvent(raw) {
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!data || typeof data !== "object") return null;
    const type = data.type;
    if (typeof type !== "string" || !SERVER_TYPES.has(type)) return null;
    return data;
  }

  // link.ts
  var SocketLink = class {
    constructor(url) {
      __publicField(this, "url", url);
      __publicField(this, "socket", null);
      __publicField(this, "eventFn", () => {
      });
      __publicField(this, "statusFn", () => {
      });
      __publicField(this, "retry", 0);
      __publicField(this, "timer", null);
      __publicField(this, "closedByUs", false);
      this.open();
    }
    open() {
      this.statusFn("connecting");
      let socket;
      try {
        socket = new WebSocket(this.url);
      } catch {
        this.scheduleRetry("bad address");
        return;
      }
      this.socket = socket;
      socket.onopen = () => {
        this.retry = 0;
        this.statusFn("open");
      };
      socket.onmessage = (message) => {
        if (typeof message.data !== "string") return;
        const event = parseServerEvent(message.data);
        if (event) this.eventFn(event);
      };
      socket.onclose = () => {
        this.socket = null;
        if (this.closedByUs) return;
        this.statusFn("closed");
        this.scheduleRetry("engine stopped answering");
      };
      socket.onerror = () => {
      };
    }
    scheduleRetry(reason) {
      if (this.closedByUs) return;
      this.retry = Math.min(this.retry + 1, 6);
      const wait = Math.min(1e3 * 2 ** (this.retry - 1), 15e3);
      this.statusFn("closed", `${reason} \xB7 retrying in ${Math.round(wait / 1e3)}s`);
      if (this.timer !== null) window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.open(), wait);
    }
    send(cmd) {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify(cmd));
      }
    }
    onEvent(fn) {
      this.eventFn = fn;
    }
    onStatus(fn) {
      this.statusFn = fn;
    }
    close() {
      this.closedByUs = true;
      if (this.timer !== null) window.clearTimeout(this.timer);
      this.socket?.close();
    }
  };
  var MockLink = class {
    constructor(script) {
      __publicField(this, "script", script);
      __publicField(this, "eventFn", () => {
      });
      __publicField(this, "statusFn", () => {
      });
      __publicField(this, "gateResolve", null);
      __publicField(this, "stopped", false);
      __publicField(this, "started", false);
      __publicField(this, "emit", (event) => {
        if (this.stopped) return;
        this.eventFn(event);
      });
      __publicField(this, "wait", (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)));
      __publicField(this, "awaitGate", (gate) => new Promise((resolve) => {
        this.gateResolve = resolve;
        this.emit({ type: "gate.open", gate });
      }));
      window.setTimeout(() => this.statusFn("open"), 120);
    }
    send(cmd) {
      if (this.stopped) return;
      if (cmd.type === "task.submit" && !this.started) {
        this.started = true;
        void this.script.run(this.emit, { awaitGate: this.awaitGate, wait: this.wait }).catch(() => {
        });
        return;
      }
      if (cmd.type === "gate.decision" && this.gateResolve) {
        const resolve = this.gateResolve;
        this.gateResolve = null;
        resolve(cmd.decision);
      }
    }
    onEvent(fn) {
      this.eventFn = fn;
    }
    onStatus(fn) {
      this.statusFn = fn;
    }
    close() {
      this.stopped = true;
    }
  };
  var FlakyLink = class {
    constructor(inner, dropAfterMs) {
      __publicField(this, "dropAfterMs", dropAfterMs);
      __publicField(this, "inner");
      __publicField(this, "eventFn", () => {
      });
      __publicField(this, "statusFn", () => {
      });
      __publicField(this, "timer", null);
      this.inner = inner;
      this.inner.onEvent((event) => this.eventFn(event));
      this.inner.onStatus((status, detail) => {
        if (status === "open" && this.timer === null) {
          this.timer = window.setTimeout(() => this.drop(), this.dropAfterMs);
        }
        this.statusFn(status, detail);
      });
    }
    drop() {
      this.statusFn("closed", "engine stopped answering \xB7 retrying in 4s");
      window.setTimeout(() => this.statusFn("open"), 4e3);
    }
    send(cmd) {
      this.inner.send(cmd);
    }
    onEvent(fn) {
      this.eventFn = fn;
    }
    onStatus(fn) {
      this.statusFn = fn;
    }
    close() {
      this.inner.close();
    }
  };

  // mock.ts
  var PNR_STEPS = [
    { id: "s1", label: "Open a Chrome window" },
    { id: "s2", label: "Open confirmtkt.com/pnr-status" },
    { id: "s3", label: "Type the PNR into the search field" },
    { id: "s4", label: "Submit and wait for the result" },
    { id: "s5", label: "Read the coach, seat and status" },
    { id: "s6", label: "Read the number back to you" }
  ];
  var pnrGate = {
    id: "gate-pnr-1",
    title: "Submit PNR 4582197364?",
    facts: [
      { label: "What happens", value: "confirmtkt receives the PNR and returns the live status." },
      { label: "Where", value: "confirmtkt.com \u2014 a third-party site, not IRCTC." },
      { label: "After this", value: "Nothing is booked, cancelled or changed. Read-only." }
    ],
    confirmLabel: "Yes, submit the PNR",
    cancelLabel: "No, stop"
  };
  async function runPnr(send, ctx) {
    send({ type: "phase", phase: "thinking", note: "planning" });
    await ctx.wait(600);
    send({ type: "plan", taskId: "task-pnr", steps: PNR_STEPS });
    send({ type: "phase", phase: "acting" });
    await ctx.wait(200);
    send({ type: "step.start", id: "s1", detail: "launching chromium" });
    await ctx.wait(650);
    send({ type: "step.verify", id: "s1", ok: true, evidence: "window up \xB7 local profile" });
    send({ type: "step.start", id: "s2", detail: "navigating" });
    await ctx.wait(900);
    send({ type: "step.verify", id: "s2", ok: true, evidence: "200 \xB7 one PNR field found" });
    send({ type: "step.start", id: "s3", detail: "typing 4582197364" });
    await ctx.wait(700);
    send({
      type: "step.retry",
      id: "s3",
      attempt: 2,
      of: 3,
      reason: "the field was re-rendered mid-type, value read back empty"
    });
    await ctx.wait(900);
    send({ type: "step.verify", id: "s3", ok: true, evidence: "field reads 4582197364" });
    send({ type: "step.start", id: "s4", detail: "waiting for the result page" });
    await ctx.wait(800);
    send({ type: "step.verify", id: "s4", ok: true, evidence: "result page, not a captcha" });
    send({ type: "step.start", id: "s5", detail: "reading the page" });
    await ctx.wait(500);
    const decision = await ctx.awaitGate({ ...pnrGate, expiresAt: new Date(Date.now() + 6e4).toISOString() });
    if (decision === "refused") {
      send({ type: "gate.close", id: pnrGate.id, decision: "refused" });
      send({ type: "step.skip", id: "s5", reason: "you stopped it at the gate" });
      send({ type: "step.skip", id: "s6", reason: "you stopped it at the gate" });
      send({ type: "notice", level: "info", message: "Stopped at the gate. The PNR was not submitted." });
      send({ type: "phase", phase: "idle" });
      return;
    }
    send({ type: "gate.close", id: pnrGate.id, decision: "confirmed" });
    await ctx.wait(400);
    send({ type: "step.verify", id: "s5", ok: true, evidence: "Confirmed \xB7 B2 \xB7 seat 41 \xB7 14 Feb" });
    send({ type: "step.start", id: "s6" });
    await ctx.wait(500);
    send({ type: "step.verify", id: "s6", ok: true, evidence: "readback matched the page" });
    send({ type: "phase", phase: "speaking" });
    send({ type: "speech.start" });
    await ctx.wait(2100);
    send({ type: "speech.end" });
    send({
      type: "done",
      ok: true,
      summary: "PNR 4582197364 is confirmed. Coach B2, seat 41, 14 February. Nothing was changed."
    });
    send({ type: "phase", phase: "done" });
  }
  var billGate = {
    id: "gate-bill-1",
    title: "Pay the BESCOM bill?",
    amount: { value: 1240, currency: "INR" },
    facts: [
      { label: "What happens", value: "\u20B91,240 leaves the account and the bill is marked paid." },
      { label: "Where", value: "BESCOM quick pay \xB7 account ending 8841." },
      { label: "After this", value: "A receipt is saved. The payment cannot be reversed from here." }
    ],
    confirmLabel: "Yes, pay \u20B91,240",
    cancelLabel: "No, stop",
    irreversible: true
  };
  async function runBill(send, ctx) {
    const steps = [
      { id: "b1", label: "Open the BESCOM quick pay page" },
      { id: "b2", label: "Enter the account number" },
      { id: "b3", label: "Read the outstanding amount" },
      { id: "b4", label: "Pay \u20B91,240" },
      { id: "b5", label: "Check the receipt number" }
    ];
    send({ type: "phase", phase: "thinking", note: "planning" });
    await ctx.wait(550);
    send({ type: "plan", taskId: "task-bill", steps });
    send({ type: "phase", phase: "acting" });
    await ctx.wait(180);
    send({ type: "step.start", id: "b1", detail: "navigating" });
    await ctx.wait(800);
    send({ type: "step.verify", id: "b1", ok: true, evidence: "quick pay form loaded" });
    send({ type: "step.start", id: "b2", detail: "account 8841 2207 9931" });
    await ctx.wait(700);
    send({ type: "step.verify", id: "b2", ok: true, evidence: "account accepted" });
    send({ type: "step.start", id: "b3" });
    await ctx.wait(750);
    send({ type: "step.verify", id: "b3", ok: true, evidence: "page says \u20B91,240 \xB7 due 18 Dec" });
    const decision = await ctx.awaitGate({ ...billGate, expiresAt: new Date(Date.now() + 6e4).toISOString() });
    if (decision === "refused") {
      send({ type: "gate.close", id: billGate.id, decision: "refused" });
      send({ type: "step.skip", id: "b4", reason: "you stopped it at the gate" });
      send({ type: "step.skip", id: "b5", reason: "you stopped it at the gate" });
      send({ type: "notice", level: "info", message: "Stopped at the gate. No money moved." });
      send({ type: "phase", phase: "idle" });
      return;
    }
    send({ type: "gate.close", id: billGate.id, decision: "confirmed" });
    send({ type: "step.start", id: "b4", detail: "submitting the payment" });
    await ctx.wait(1100);
    send({ type: "step.verify", id: "b4", ok: true, evidence: "\u20B91,240 paid \xB7 UTR 4471 8892" });
    send({ type: "step.start", id: "b5" });
    await ctx.wait(600);
    send({ type: "step.verify", id: "b5", ok: true, evidence: "receipt BESCOM-2291-7741" });
    send({ type: "phase", phase: "speaking" });
    send({ type: "speech.start" });
    await ctx.wait(1800);
    send({ type: "speech.end" });
    send({ type: "done", ok: true, summary: "Paid \u20B91,240 to BESCOM. Receipt BESCOM-2291-7741 is saved." });
    send({ type: "phase", phase: "done" });
  }
  async function runFailure(send, ctx) {
    const steps = [
      { id: "f1", label: "Open the BESCOM quick pay page" },
      { id: "f2", label: "Enter the account number" },
      { id: "f3", label: "Read the outstanding amount" }
    ];
    send({ type: "phase", phase: "thinking" });
    await ctx.wait(500);
    send({ type: "plan", taskId: "task-fail", steps });
    send({ type: "phase", phase: "acting" });
    send({ type: "step.start", id: "f1", detail: "navigating" });
    await ctx.wait(800);
    send({ type: "step.verify", id: "f1", ok: true, evidence: "quick pay form loaded" });
    send({ type: "step.start", id: "f2", detail: "account 8841 2207 9931" });
    await ctx.wait(600);
    send({ type: "step.retry", id: "f2", attempt: 2, of: 3, reason: "the form rejected the account, retrying" });
    await ctx.wait(900);
    send({
      type: "step.verify",
      id: "f2",
      ok: false,
      evidence: "page says: account number not found (E-104)"
    });
    send({ type: "step.skip", id: "f3", reason: "blocked by the step above" });
    send({
      type: "error",
      code: "account_not_found",
      message: "BESCOM says that account number does not exist. Check the number on the bill and run it again.",
      recoverable: true
    });
    send({ type: "phase", phase: "error" });
  }
  var scripts = {
    pnr: { name: "pnr", run: runPnr },
    bill: { name: "bill", run: runBill },
    failure: { name: "failure", run: runFailure }
  };
  var MockRecognizer = class {
    constructor(words, final, meta) {
      __publicField(this, "words", words);
      __publicField(this, "final", final);
      __publicField(this, "meta", meta);
      __publicField(this, "partialFn", () => {
      });
      __publicField(this, "finalFn", () => {
      });
      __publicField(this, "levelFn", () => {
      });
      __publicField(this, "errorFn", () => {
      });
      __publicField(this, "endFn", () => {
      });
      __publicField(this, "timers", []);
      __publicField(this, "running", false);
    }
    onPartial(fn) {
      this.partialFn = fn;
    }
    onFinal(fn) {
      this.finalFn = fn;
    }
    onLevel(fn) {
      this.levelFn = fn;
    }
    onError(fn) {
      this.errorFn = fn;
    }
    onEnd(fn) {
      this.endFn = fn;
    }
    start() {
      if (this.running) return;
      this.running = true;
      let text = "";
      this.words.forEach((word, index) => {
        const timer = window.setTimeout(() => {
          text = text ? `${text} ${word}` : word;
          this.partialFn(text);
          this.levelFn(0.25 + Math.random() * 0.75);
        }, 160 + index * 130);
        this.timers.push(timer);
      });
      const doneAt = 160 + this.words.length * 130 + 500;
      this.timers.push(
        window.setTimeout(() => {
          this.levelFn(0);
          this.finalFn(this.final, this.meta);
          this.running = false;
          this.endFn();
        }, doneAt)
      );
    }
    stop() {
      this.running = false;
      this.timers.forEach((timer) => window.clearTimeout(timer));
      this.timers = [];
      this.levelFn(0);
      this.endFn();
    }
  };
  var WebSpeechRecognizer = class {
    constructor() {
      __publicField(this, "recognition", null);
      __publicField(this, "partialFn", () => {
      });
      __publicField(this, "finalFn", () => {
      });
      __publicField(this, "errorFn", () => {
      });
      __publicField(this, "endFn", () => {
      });
      __publicField(this, "silence", null);
      __publicField(this, "sawResult", false);
    }
    static get supported() {
      const w = window;
      return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
    }
    build() {
      const w = window;
      const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
      if (!Ctor) throw new Error("no speech recognition in this browser");
      const recognition = new Ctor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-IN";
      return recognition;
    }
    onPartial(fn) {
      this.partialFn = fn;
    }
    onFinal(fn) {
      this.finalFn = fn;
    }
    onLevel() {
    }
    onError(fn) {
      this.errorFn = fn;
    }
    onEnd(fn) {
      this.endFn = fn;
    }
    start() {
      this.sawResult = false;
      let recognition;
      try {
        recognition = this.build();
      } catch {
        this.errorFn("unsupported", "This browser has no speech recognition.");
        return;
      }
      this.recognition = recognition;
      let interim = "";
      recognition.onresult = (event) => {
        let finalText = "";
        interim = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result[0].transcript.trim();
          if (result.isFinal) finalText = finalText ? `${finalText} ${text}` : text;
          else interim = interim ? `${interim} ${text}` : text;
        }
        if (finalText) {
          this.sawResult = true;
          this.finalFn(finalText, { confidence: event.results[event.results.length - 1][0].confidence });
        } else if (interim) {
          this.partialFn(interim);
        }
        if (this.silence !== null) window.clearTimeout(this.silence);
        this.silence = window.setTimeout(() => this.stop(), 2200);
      };
      recognition.onerror = (event) => {
        const map = {
          "not-allowed": "denied",
          "service-not-allowed": "denied",
          "no-speech": "no-speech",
          network: "network"
        };
        this.errorFn(map[event.error] ?? "other", event.message || event.error);
      };
      recognition.onend = () => {
        if (!this.sawResult) this.errorFn("no-speech", "Nothing came through. Try again, a little closer to the mic.");
        this.endFn();
      };
      try {
        recognition.start();
      } catch {
        this.errorFn("other", "The microphone is already in use.");
      }
    }
    stop() {
      if (this.silence !== null) window.clearTimeout(this.silence);
      try {
        this.recognition?.stop();
      } catch {
      }
    }
  };

  // main.ts
  var $ = (id) => {
    const node = document.getElementById(id);
    if (!node) throw new Error(`missing #${id}`);
    return node;
  };
  var els = {
    root: document.documentElement,
    topStatus: $("top-status"),
    topStatusText: $("top-status-text"),
    banner: $("banner"),
    bannerText: $("banner-text"),
    bannerAction: $("banner-action"),
    mic: $("mic"),
    bars: $("bars"),
    micState: $("mic-state"),
    micHint: $("mic-hint"),
    heardLines: $("heard-lines"),
    heardEmpty: $("heard-empty"),
    stepsList: $("steps-list"),
    stepsCount: $("steps-count"),
    stepsEmpty: $("steps-empty"),
    perm: $("perm"),
    permRetry: $("perm-retry"),
    permType: $("perm-type"),
    typed: $("typed"),
    typedInput: $("typed-input"),
    typedRun: $("typed-run"),
    typedClose: $("typed-close"),
    typeToggle: $("type-toggle"),
    summary: $("summary"),
    summaryText: $("summary-text"),
    summaryAgain: $("summary-again"),
    alert: $("alert"),
    alertCode: $("alert-code"),
    alertText: $("alert-text"),
    alertAgain: $("alert-again"),
    gateLayer: $("gate-layer"),
    gate: $("gate"),
    gateTitle: $("gate-title"),
    gateKicker: $("gate-kicker"),
    gateAmount: $("gate-amount"),
    gateAmountValue: $("gate-amount-value"),
    gateAmountNote: $("gate-amount-note"),
    gateFacts: $("gate-facts"),
    gateConfirm: $("gate-confirm"),
    gateCancel: $("gate-cancel"),
    gateExpiry: $("gate-expiry"),
    gateStatus: $("gate-status")
  };
  var state = {
    phase: "idle",
    link: "connecting",
    transcript: [],
    steps: [],
    plan: /* @__PURE__ */ new Map(),
    total: 0,
    gateExpired: false,
    permission: "unknown",
    heardAnything: false
  };
  var link = null;
  var recognizer = null;
  var listening = false;
  var partialId = null;
  var stepNodes = /* @__PURE__ */ new Map();
  var gateTimer = null;
  var lastFocused = null;
  var money = (value, currency) => new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0
  }).format(value);
  var seconds = (ms) => `${(ms / 1e3).toFixed(ms < 1e3 ? 2 : 1)}s`;
  var PHASE_WORD = {
    idle: "Ready",
    listening: "Listening",
    thinking: "Thinking",
    acting: "Working in Chrome",
    speaking: "Speaking",
    done: "Done",
    error: "Stopped"
  };
  var PHASE_HINT = {
    idle: "Press space or click the circle, then speak \u2014 Hindi, English, or both.",
    listening: "Go ahead. Pause when you are done and it will run.",
    thinking: "Reading the request and planning the steps.",
    acting: "A Chrome window is doing the task. The steps fill in as it goes.",
    speaking: "Reading the result back to you.",
    done: "Press space to start another task.",
    error: "Nothing else will run until you start again."
  };
  function renderPhase() {
    const { phase } = state;
    els.mic.dataset.phase = phase;
    els.mic.setAttribute("aria-pressed", String(phase === "listening"));
    els.mic.setAttribute(
      "aria-label",
      phase === "listening" ? "Stop listening" : "Start listening"
    );
    const offline = state.link === "closed";
    els.mic.disabled = state.permission === "denied" || state.permission === "unsupported" || offline;
    els.micState.textContent = offline ? "Connection lost" : PHASE_WORD[phase];
    const blocked = state.permission === "denied" || state.permission === "unsupported";
    els.micHint.textContent = offline ? "The engine stopped answering, so the step log is frozen where it stopped. Nothing is being clicked." : blocked ? state.permission === "denied" ? "Karo cannot hear you until the microphone is allowed. Type the task instead." : "This browser cannot transcribe. Type the task instead, or open the page in Chrome." : PHASE_HINT[phase];
    els.root.dataset.phase = state.link === "closed" ? "error" : phase;
  }
  function renderLink() {
    const label = state.link === "open" ? "engine connected" : state.link === "connecting" ? "reaching the engine" : "engine offline";
    els.topStatus.dataset.status = state.link;
    els.stepsList.classList.toggle("stalled", state.link === "closed");
    els.typedRun.disabled = state.link === "closed";
    renderPhase();
    els.topStatusText.textContent = label;
    if (state.link === "closed") {
      els.banner.hidden = false;
      els.bannerText.textContent = state.linkDetail ?? "Lost the local engine. The Chrome window is untouched while it reconnects.";
      els.bannerAction.textContent = "Retry now";
      els.bannerAction.hidden = false;
      els.banner.dataset.kind = "warn";
    } else if (state.notice) {
      els.banner.hidden = false;
      els.bannerText.textContent = state.notice;
      els.bannerAction.hidden = true;
      els.banner.dataset.kind = "info";
    } else {
      els.banner.hidden = true;
    }
  }
  function lineNode(line) {
    const wrap = document.createElement("div");
    wrap.className = "line enter";
    wrap.dataset.id = line.id;
    const text = document.createElement("p");
    text.className = "line-text";
    text.textContent = line.text;
    wrap.append(text);
    if (line.correctedFrom) {
      const note = document.createElement("p");
      note.className = "line-note";
      note.textContent = `heard \u201C${line.correctedFrom}\u201D \xB7 read back as \u201C${line.text}\u201D`;
      wrap.append(note);
    }
    if (line.partial) {
      wrap.classList.add("partial");
      const caret = document.createElement("span");
      caret.className = "caret";
      caret.setAttribute("aria-hidden", "true");
      text.append(caret);
    }
    return wrap;
  }
  function renderTranscript() {
    const lines = state.transcript;
    els.heardEmpty.hidden = lines.length > 0;
    const seen = new Set(lines.map((line) => line.id));
    for (const node of Array.from(els.heardLines.children)) {
      const id = node.dataset.id;
      if (!id || !seen.has(id)) node.remove();
    }
    for (const line of lines) {
      const existing = els.heardLines.querySelector(`[data-id="${line.id}"]`);
      if (!existing) {
        els.heardLines.append(lineNode(line));
        els.heardLines.scrollTop = els.heardLines.scrollHeight;
        continue;
      }
      const textNode = existing.querySelector(".line-text");
      if (textNode && textNode.textContent !== line.text) textNode.textContent = line.text;
      const isPartial = existing.classList.contains("partial");
      if (line.partial !== isPartial) {
        existing.classList.toggle("partial", line.partial);
        const textEl = existing.querySelector(".line-text");
        if (line.partial && textEl) {
          const caret = document.createElement("span");
          caret.className = "caret";
          caret.setAttribute("aria-hidden", "true");
          textEl.append(caret);
        } else {
          existing.querySelector(".caret")?.remove();
        }
      }
      if (line.correctedFrom && !existing.querySelector(".line-note")) {
        const note = document.createElement("p");
        note.className = "line-note";
        note.textContent = `heard \u201C${line.correctedFrom}\u201D \xB7 read back as \u201C${line.text}\u201D`;
        existing.append(note);
      }
    }
  }
  var GLYPH = {
    running: `<span class="pulse" aria-hidden="true"></span>`,
    pass: `<svg class="glyph pass" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.4 6.4 11.5 12.8 4.9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>`,
    fail: `<svg class="glyph fail" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>`,
    skipped: `<span class="skip" aria-hidden="true">\u2013</span>`
  };
  function stepNode(step) {
    const row2 = document.createElement("li");
    row2.className = `step enter status-${step.status}`;
    row2.dataset.id = step.id;
    row2.innerHTML = `
    <span class="step-idx"></span>
    <div class="step-body">
      <p class="step-label"></p>
      <p class="step-note" hidden></p>
      <p class="step-detail" hidden></p>
    </div>
    <span class="step-mark"></span>`;
    return row2;
  }
  function paintStep(row2, step, index) {
    row2.className = `step status-${step.status}`;
    const idx = row2.querySelector(".step-idx");
    if (idx) idx.textContent = String(index + 1).padStart(2, "0");
    const label = row2.querySelector(".step-label");
    if (label) label.textContent = step.label;
    const note = row2.querySelector(".step-note");
    if (note) {
      const text = step.retry ? `attempt ${step.retry.attempt} of ${step.retry.of} \u2014 ${step.retry.reason}` : step.status === "running" ? step.detail : void 0;
      note.textContent = text ?? "";
      note.hidden = !text;
    }
    const detail = row2.querySelector(".step-detail");
    if (detail) {
      const bits = [];
      if (step.evidence) bits.push(step.evidence);
      if (step.status === "pass" && step.durationMs !== void 0) bits.push(seconds(step.durationMs));
      detail.textContent = bits.join(" \xB7 ");
      detail.hidden = bits.length === 0;
      detail.dataset.kind = step.status === "fail" ? "fail" : "plain";
    }
    const mark = row2.querySelector(".step-mark");
    if (mark) mark.innerHTML = GLYPH[step.status];
    row2.setAttribute(
      "aria-label",
      `${step.label}. ${step.status === "pass" ? "verified" : step.status === "fail" ? "failed" : step.status === "running" ? "running" : "skipped"}.`
    );
  }
  function renderSteps() {
    els.stepsEmpty.hidden = state.steps.length > 0;
    state.steps.forEach((step, index) => {
      let row2 = stepNodes.get(step.id);
      if (!row2) {
        row2 = stepNode(step);
        stepNodes.set(step.id, row2);
        els.stepsList.append(row2);
        els.stepsList.scrollTop = els.stepsList.scrollHeight;
      }
      paintStep(row2, step, index);
    });
    const verified = state.steps.filter((step) => step.status === "pass").length;
    const total = state.total || state.steps.length;
    els.stepsCount.textContent = total ? `${verified} verified of ${total}` : "";
  }
  function renderGate() {
    const gate = state.gate;
    if (!gate) {
      els.gateLayer.hidden = true;
      if (gateTimer !== null) {
        window.clearInterval(gateTimer);
        gateTimer = null;
      }
      return;
    }
    els.gateKicker.textContent = gate.amount ? "Holding at the gate \xB7 money" : "Holding at the gate";
    els.gateTitle.textContent = gate.title;
    if (gate.amount) {
      els.gateAmount.hidden = false;
      els.gateAmountValue.textContent = money(gate.amount.value, gate.amount.currency);
      els.gateAmountNote.textContent = gate.irreversible ? "not reversible from here" : "";
    } else {
      els.gateAmount.hidden = true;
    }
    els.gateFacts.replaceChildren(
      ...gate.facts.map((fact) => {
        const row2 = document.createElement("div");
        row2.className = "fact";
        const label = document.createElement("dt");
        label.textContent = fact.label;
        const value = document.createElement("dd");
        value.textContent = fact.value;
        row2.append(label, value);
        return row2;
      })
    );
    els.gateConfirm.textContent = gate.confirmLabel;
    els.gateCancel.textContent = gate.cancelLabel;
    els.gateConfirm.disabled = state.gateExpired;
    els.gateCancel.disabled = state.gateExpired;
    els.gateStatus.textContent = state.gateExpired ? "This request expired on its own. Nothing happened." : "";
    if (els.gateLayer.hidden) {
      lastFocused = document.activeElement;
      els.gateLayer.hidden = false;
      els.gate.focus({ preventScroll: true });
      startGateClock(gate);
    }
  }
  function startGateClock(gate) {
    if (gateTimer !== null) window.clearInterval(gateTimer);
    if (!gate.expiresAt) {
      els.gateExpiry.textContent = "";
      return;
    }
    const deadline = new Date(gate.expiresAt).getTime();
    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      if (left <= 0) {
        els.gateExpiry.textContent = "expired";
        state.gateExpired = true;
        els.gateConfirm.disabled = true;
        els.gateCancel.disabled = true;
        els.gateStatus.textContent = "This request expired on its own. Nothing happened.";
        if (gateTimer !== null) window.clearInterval(gateTimer);
        gateTimer = null;
        return;
      }
      els.gateExpiry.textContent = `expires in ${Math.ceil(left / 1e3)}s`;
    };
    tick();
    gateTimer = window.setInterval(tick, 1e3);
  }
  function renderSummary() {
    els.micHint.hidden = Boolean(state.summary || state.alert);
    els.typeToggle.hidden = Boolean(state.summary || state.alert);
    if (state.summary) {
      els.summary.hidden = false;
      els.summaryText.textContent = state.summary.text;
      els.summary.dataset.ok = String(state.summary.ok);
    } else {
      els.summary.hidden = true;
    }
  }
  function renderAlert() {
    els.micHint.hidden = Boolean(state.summary || state.alert);
    els.typeToggle.hidden = Boolean(state.summary || state.alert);
    if (state.alert) {
      els.alert.hidden = false;
      els.alertCode.textContent = state.alert.code.replace(/_/g, " ");
      els.alertText.textContent = state.alert.message;
      els.alertAgain.hidden = !state.alert.recoverable;
    } else {
      els.alert.hidden = true;
    }
  }
  function renderPermission() {
    const blocked = state.permission === "denied" || state.permission === "unsupported";
    els.perm.hidden = !blocked;
    els.typeToggle.hidden = blocked || Boolean(state.summary || state.alert);
    if (!blocked) return;
    els.perm.dataset.kind = state.permission;
    els.perm.querySelector(".perm-title").textContent = state.permission === "denied" ? "The microphone is blocked" : "This browser can't transcribe";
    els.perm.querySelector(".perm-body").textContent = state.permission === "denied" ? "Chrome is refusing the mic for this page. Click the padlock in the address bar, allow the microphone, then try again." : "Firefox has no speech recognition built in. Open this page in Chrome, or type the task below.";
    els.permRetry.hidden = state.permission !== "denied";
  }
  function renderBars(level) {
    const spans = Array.from(els.bars.children);
    const shape = [0.42, 0.74, 1, 0.62, 0.9, 0.55, 0.8];
    spans.forEach((span, index) => {
      const height = 6 + level * 44 * shape[index];
      span.style.height = `${Math.max(4, Math.round(height))}px`;
    });
  }
  function renderAll() {
    renderPhase();
    renderLink();
    renderTranscript();
    renderSteps();
    renderGate();
    renderSummary();
    renderAlert();
    renderPermission();
    renderBars(0);
  }
  function findStep(id) {
    return state.steps.find((step) => step.id === id);
  }
  function ensureStep(id) {
    const row2 = {
      id,
      label: state.plan.get(id) ?? id,
      status: "skipped",
      startedAt: Date.now()
    };
    state.steps.push(row2);
    return row2;
  }
  function applyServerEvent(event) {
    switch (event.type) {
      case "hello":
        state.link = "open";
        renderLink();
        break;
      case "phase":
        if (event.phase === "idle" && state.phase !== "listening") {
        }
        state.phase = event.phase;
        if (event.phase === "acting" || event.phase === "thinking") state.summary = void 0;
        renderPhase();
        renderSummary();
        break;
      case "plan":
        state.total = event.steps.length;
        for (const step of event.steps) state.plan.set(step.id, step.label);
        renderSteps();
        break;
      case "step.start": {
        const existing = findStep(event.id);
        if (existing) {
          existing.status = "running";
          existing.detail = event.detail;
          existing.startedAt = Date.now();
        } else {
          state.steps.push({
            id: event.id,
            label: event.label ?? state.plan.get(event.id) ?? event.id,
            status: "running",
            detail: event.detail,
            startedAt: Date.now()
          });
          if (!state.total) state.total = state.steps.length;
        }
        renderSteps();
        break;
      }
      case "step.verify": {
        const step = findStep(event.id) ?? ensureStep(event.id);
        if (!step) break;
        step.status = event.ok ? "pass" : "fail";
        step.evidence = event.evidence;
        step.endedAt = Date.now();
        step.durationMs = step.endedAt - step.startedAt;
        renderSteps();
        break;
      }
      case "step.retry": {
        const step = findStep(event.id);
        if (!step) break;
        step.status = "running";
        step.retry = { attempt: event.attempt, of: event.of, reason: event.reason };
        renderSteps();
        break;
      }
      case "step.skip": {
        const step = findStep(event.id) ?? ensureStep(event.id);
        if (!step) break;
        step.status = "skipped";
        step.evidence = event.reason;
        renderSteps();
        break;
      }
      case "gate.open":
        state.gate = event.gate;
        state.gateExpired = false;
        renderGate();
        break;
      case "gate.close":
        state.gate = void 0;
        renderGate();
        if (event.decision === "refused") {
          state.phase = "idle";
          renderPhase();
        }
        if (lastFocused) lastFocused.focus({ preventScroll: true });
        break;
      case "speech.start":
        state.phase = "speaking";
        renderPhase();
        break;
      case "speech.end":
        if (state.phase === "speaking") {
          state.phase = "acting";
          renderPhase();
        }
        break;
      case "notice":
        state.notice = event.message;
        renderLink();
        break;
      case "error":
        state.alert = { code: event.code, message: event.message, recoverable: event.recoverable };
        state.phase = "error";
        renderAlert();
        renderPhase();
        break;
      case "done":
        state.summary = { text: event.summary, ok: event.ok };
        state.phase = event.ok ? "done" : "error";
        renderSummary();
        renderPhase();
        break;
    }
  }
  function setTranscriptPartial(text) {
    if (!text.trim()) return;
    state.heardAnything = true;
    if (!partialId) {
      partialId = `p-${Date.now()}`;
      state.transcript.push({ id: partialId, text, partial: true });
    } else {
      const line = state.transcript.find((item) => item.id === partialId);
      if (line) line.text = text;
    }
    renderTranscript();
  }
  function commitTranscript(text, meta) {
    if (!text.trim()) return;
    state.heardAnything = true;
    if (partialId) {
      const line = state.transcript.find((item) => item.id === partialId);
      if (line) {
        line.text = text;
        line.partial = false;
        line.correctedFrom = meta?.correctedFrom;
      }
      partialId = null;
    } else {
      state.transcript.push({
        id: `f-${Date.now()}`,
        text,
        partial: false,
        correctedFrom: meta?.correctedFrom
      });
    }
    renderTranscript();
    const cmd = { type: "task.submit", text, source: "typed" };
    link?.send(cmd);
  }
  function stopListening() {
    listening = false;
    recognizer?.stop();
    if (state.phase === "listening") {
      state.phase = "thinking";
      renderPhase();
    }
  }
  function startListening() {
    if (state.permission === "denied" || state.permission === "unsupported") return;
    if (!recognizer) return;
    listening = true;
    state.phase = "listening";
    state.notice = void 0;
    partialId = null;
    renderPhase();
    renderLink();
    recognizer.start();
  }
  function toggleListening() {
    if (listening) stopListening();
    else startListening();
  }
  function decide(decision) {
    const gate = state.gate;
    if (!gate || state.gateExpired) return;
    link?.send({
      type: "gate.decision",
      id: gate.id,
      decision,
      at: (/* @__PURE__ */ new Date()).toISOString()
    });
    state.gate = void 0;
    renderGate();
    if (lastFocused) lastFocused.focus({ preventScroll: true });
  }
  function gateKeydown(event) {
    if (els.gateLayer.hidden) return;
    const buttons = [els.gateCancel, els.gateConfirm].filter((button) => !button.disabled);
    const active = document.activeElement;
    if (event.key === "Escape") {
      event.preventDefault();
      decide("refused");
      return;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const index = active ? buttons.indexOf(active) : -1;
      const next = event.key === "ArrowRight" ? (index + 1) % buttons.length : index <= 0 ? buttons.length - 1 : index - 1;
      buttons[next]?.focus();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      const index = active ? buttons.indexOf(active) : -1;
      const next = event.shiftKey ? index <= 0 ? buttons.length - 1 : index - 1 : (index + 1) % buttons.length;
      buttons[next]?.focus();
      return;
    }
    if (event.key === "Enter" && active && buttons.includes(active)) {
      event.preventDefault();
      active.click();
    }
  }
  function wire() {
    els.mic.addEventListener("click", toggleListening);
    els.gateConfirm.addEventListener("click", () => decide("confirmed"));
    els.gateCancel.addEventListener("click", () => decide("refused"));
    document.addEventListener("keydown", (event) => {
      if (!els.gateLayer.hidden) {
        gateKeydown(event);
        return;
      }
      const target = event.target;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");
      if (typing) {
        if (event.key === "Enter" && target === els.typedInput) {
          event.preventDefault();
          submitTyped();
        }
        return;
      }
      if (event.code === "Space" || event.key === " ") {
        event.preventDefault();
        toggleListening();
      }
    });
    els.typeToggle.addEventListener("click", () => {
      els.typed.hidden = !els.typed.hidden;
      if (!els.typed.hidden) els.typedInput.focus();
    });
    els.typedClose.addEventListener("click", () => {
      els.typed.hidden = true;
      els.mic.focus();
    });
    els.typedRun.addEventListener("click", submitTyped);
    els.permType.addEventListener("click", () => {
      els.typed.hidden = false;
      els.typedInput.focus();
    });
    els.permRetry.addEventListener("click", () => {
      state.permission = "unknown";
      renderPermission();
      renderPhase();
      startListening();
    });
    els.bannerAction.addEventListener("click", () => window.location.reload());
    els.summaryAgain.addEventListener("click", resetRun);
    els.alertAgain.addEventListener("click", resetRun);
    els.gateLayer.addEventListener("click", (event) => {
      if (event.target === els.gateLayer) decide("refused");
    });
  }
  function submitTyped() {
    const text = els.typedInput.value.trim();
    if (!text) return;
    els.typed.hidden = true;
    state.phase = "thinking";
    state.summary = void 0;
    state.alert = void 0;
    state.notice = void 0;
    renderPhase();
    renderSummary();
    renderAlert();
    renderLink();
    if (!partialId) {
      partialId = `t-${Date.now()}`;
      state.transcript.push({ id: partialId, text, partial: false });
      partialId = null;
    }
    renderTranscript();
    link?.send({ type: "task.submit", text, source: "typed" });
  }
  function resetRun() {
    state.phase = "idle";
    state.transcript = [];
    state.steps = [];
    state.plan = /* @__PURE__ */ new Map();
    state.total = 0;
    state.gate = void 0;
    state.summary = void 0;
    state.alert = void 0;
    state.notice = void 0;
    state.gateExpired = false;
    stepNodes = /* @__PURE__ */ new Map();
    els.stepsList.replaceChildren();
    els.heardLines.replaceChildren();
    els.typedInput.value = "";
    renderAll();
    els.mic.focus();
  }
  function buildRecognizer(kind) {
    const script = scripts[kind] ?? scripts.pnr;
    if (kind === "pnr") {
      return new MockRecognizer(
        ["confirm", "ticket", "pe", "PNR", "four", "five", "eight", "two", "one", "nine", "seven", "three", "six", "four", "ka", "status", "dekh", "lo"],
        "ConfirmTKT pe PNR 4582197364 ka status dekh lo",
        { correctedFrom: "confirm ticket pe pnr 4582 197 364 ka status dekho lo" }
      );
    }
    if (kind === "bill") {
      return new MockRecognizer(
        ["BESCOM", "ka", "bijli", "bill", "check", "karo", "aur", "bhar", "do"],
        "BESCOM ka bijli bill check karo aur bhar do",
        { correctedFrom: "BESCOM ka bijli bill chek karo aur bar do" }
      );
    }
    void script;
    return new MockRecognizer(
      ["BESCOM", "ka", "bill", "check", "karo"],
      "BESCOM ka bill check karo"
    );
  }
  function connect() {
    const params = new URLSearchParams(window.location.search);
    const live = params.get("live");
    const mockName = params.get("mock") ?? "pnr";
    const script = scripts[mockName] ?? scripts.pnr;
    let engineLink;
    let mic;
    if (live) {
      engineLink = new SocketLink(live);
      mic = WebSpeechRecognizer.supported ? new WebSpeechRecognizer() : new MockRecognizer(["confirm", "ticket", "pe", "PNR", "4582197364"], "ConfirmTKT pe PNR 4582197364 ka status dekh lo");
      if (!WebSpeechRecognizer.supported) {
        state.permission = "unsupported";
      }
    } else {
      engineLink = new MockLink(script);
      mic = buildRecognizer(mockName);
      if (params.get("flaky") === "1") engineLink = new FlakyLink(engineLink, 4200);
    }
    engineLink.onStatus((status, detail) => {
      state.link = status;
      state.linkDetail = detail;
      renderLink();
    });
    engineLink.onEvent(applyServerEvent);
    mic.onPartial(setTranscriptPartial);
    mic.onFinal((text, meta) => {
      listening = false;
      state.phase = "thinking";
      renderPhase();
      commitTranscript(text, meta);
    });
    mic.onLevel((level) => renderBars(level));
    mic.onError((code, message) => {
      listening = false;
      if (code === "denied") state.permission = "denied";
      if (code === "unsupported") state.permission = "unsupported";
      if (code === "no-speech") state.notice = message;
      if (code === "network") state.notice = "The speech service did not answer. Type it instead, or try again.";
      state.phase = "idle";
      renderPermission();
      renderPhase();
      renderLink();
    });
    mic.onEnd(() => {
      if (listening) {
        listening = false;
        if (state.phase === "listening") {
          state.phase = "thinking";
          renderPhase();
        }
      }
    });
    link = engineLink;
    recognizer = mic;
    return { link: engineLink, recognizer: mic };
  }
  function row(id, label, status, extra = {}) {
    return { id, label, status, startedAt: Date.now() - 800, ...extra };
  }
  function applyFixture(name) {
    const now = Date.now();
    const base = {
      phase: "idle",
      link: "open",
      permission: "unknown"
    };
    const pnrLines = [
      {
        id: "l1",
        text: "ConfirmTKT pe PNR 4582197364 ka status dekh lo",
        partial: false,
        correctedFrom: "confirm ticket pe pnr 4582 197 364 ka status dekho lo"
      }
    ];
    switch (name) {
      case "idle":
        Object.assign(state, base);
        break;
      case "listening":
        Object.assign(state, base, { phase: "listening" });
        state.transcript = [{ id: "l0", text: "confirm ticket pe PNR four five eight two", partial: true }];
        break;
      case "thinking":
        Object.assign(state, base, { phase: "thinking" });
        state.transcript = pnrLines;
        break;
      case "denied":
        Object.assign(state, base, { phase: "idle", permission: "denied" });
        break;
      case "dead":
        Object.assign(state, base, {
          phase: "acting",
          link: "closed",
          linkDetail: "engine stopped answering \xB7 retrying in 4s"
        });
        state.transcript = pnrLines;
        state.total = 6;
        state.steps = [
          row("s1", "Open a Chrome window", "pass", { evidence: "window up \xB7 local profile", durationMs: 640 }),
          row("s2", "Open confirmtkt.com/pnr-status", "pass", { evidence: "200 \xB7 one PNR field found", durationMs: 880 }),
          row("s3", "Type the PNR into the search field", "running", { detail: "typing 4582197364", startedAt: now - 1200 })
        ];
        break;
      case "failed":
        Object.assign(state, base, { phase: "error" });
        state.transcript = [{ id: "l2", text: "BESCOM ka bill check karo", partial: false }];
        state.total = 3;
        state.steps = [
          row("f1", "Open the BESCOM quick pay page", "pass", { evidence: "quick pay form loaded", durationMs: 790 }),
          row("f2", "Enter the account number", "fail", {
            evidence: "page says: account number not found (E-104)",
            retry: { attempt: 2, of: 3, reason: "the form rejected the account, retrying" },
            durationMs: 2400
          }),
          row("f3", "Read the outstanding amount", "skipped", { evidence: "blocked by the step above" })
        ];
        state.alert = {
          code: "account_not_found",
          message: "BESCOM says that account number does not exist. Check the number on the bill and run it again.",
          recoverable: true
        };
        break;
      case "gate":
        Object.assign(state, base, { phase: "acting" });
        state.transcript = pnrLines;
        state.total = 6;
        state.steps = [
          row("s1", "Open a Chrome window", "pass", { evidence: "window up \xB7 local profile", durationMs: 640 }),
          row("s2", "Open confirmtkt.com/pnr-status", "pass", { evidence: "200 \xB7 one PNR field found", durationMs: 880 }),
          row("s3", "Type the PNR into the search field", "pass", { evidence: "field reads 4582197364", durationMs: 1600 }),
          row("s4", "Submit and wait for the result", "pass", { evidence: "result page, not a captcha", durationMs: 810 }),
          row("s5", "Read the coach, seat and status", "running", { detail: "reading the page", startedAt: now - 600 })
        ];
        state.gate = {
          id: "gate-pnr-1",
          title: "Submit PNR 4582197364?",
          facts: [
            { label: "What happens", value: "confirmtkt receives the PNR and returns the live status." },
            { label: "Where", value: "confirmtkt.com \u2014 a third-party site, not IRCTC." },
            { label: "After this", value: "Nothing is booked, cancelled or changed. Read-only." }
          ],
          confirmLabel: "Yes, submit the PNR",
          cancelLabel: "No, stop",
          expiresAt: new Date(now + 44e3).toISOString()
        };
        break;
      case "gate-money":
        Object.assign(state, base, { phase: "acting" });
        state.transcript = [
          { id: "l3", text: "BESCOM ka bijli bill check karo aur bhar do", partial: false, correctedFrom: "BESCOM ka bijli bill chek karo aur bar do" }
        ];
        state.total = 5;
        state.steps = [
          row("b1", "Open the BESCOM quick pay page", "pass", { evidence: "quick pay form loaded", durationMs: 800 }),
          row("b2", "Enter the account number", "pass", { evidence: "account accepted", durationMs: 690 }),
          row("b3", "Read the outstanding amount", "pass", { evidence: "page says \u20B91,240 \xB7 due 18 Dec", durationMs: 740 }),
          row("b4", "Pay \u20B91,240", "running", { detail: "waiting at the gate", startedAt: now - 400 })
        ];
        state.gate = {
          id: "gate-bill-1",
          title: "Pay the BESCOM bill?",
          amount: { value: 1240, currency: "INR" },
          facts: [
            { label: "What happens", value: "\u20B91,240 leaves the account and the bill is marked paid." },
            { label: "Where", value: "BESCOM quick pay \xB7 account ending 8841." },
            { label: "After this", value: "A receipt is saved. The payment cannot be reversed from here." }
          ],
          confirmLabel: "Yes, pay \u20B91,240",
          cancelLabel: "No, stop",
          irreversible: true,
          expiresAt: new Date(now + 38e3).toISOString()
        };
        break;
      case "refused":
        Object.assign(state, base, { phase: "idle" });
        state.transcript = pnrLines;
        state.total = 6;
        state.steps = [
          row("s1", "Open a Chrome window", "pass", { evidence: "window up \xB7 local profile", durationMs: 640 }),
          row("s2", "Open confirmtkt.com/pnr-status", "pass", { evidence: "200 \xB7 one PNR field found", durationMs: 880 }),
          row("s3", "Type the PNR into the search field", "pass", { evidence: "field reads 4582197364", durationMs: 1600 }),
          row("s4", "Submit and wait for the result", "pass", { evidence: "result page, not a captcha", durationMs: 810 }),
          row("s5", "Read the coach, seat and status", "skipped", { evidence: "you stopped it at the gate" }),
          row("s6", "Read the number back to you", "skipped", { evidence: "you stopped it at the gate" })
        ];
        state.notice = "Stopped at the gate. The PNR was not submitted.";
        break;
      case "done":
        Object.assign(state, base, { phase: "done" });
        state.transcript = pnrLines;
        state.total = 6;
        state.steps = [
          row("s1", "Open a Chrome window", "pass", { evidence: "window up \xB7 local profile", durationMs: 640 }),
          row("s2", "Open confirmtkt.com/pnr-status", "pass", { evidence: "200 \xB7 one PNR field found", durationMs: 880 }),
          row("s3", "Type the PNR into the search field", "pass", { evidence: "field reads 4582197364", durationMs: 1600 }),
          row("s4", "Submit and wait for the result", "pass", { evidence: "result page, not a captcha", durationMs: 810 }),
          row("s5", "Read the coach, seat and status", "pass", { evidence: "Confirmed \xB7 B2 \xB7 seat 41 \xB7 14 Feb", durationMs: 390 }),
          row("s6", "Read the number back to you", "pass", { evidence: "readback matched the page", durationMs: 520 })
        ];
        state.summary = {
          text: "PNR 4582197364 is confirmed. Coach B2, seat 41, 14 February. Nothing was changed.",
          ok: true
        };
        break;
      case "speaking":
        Object.assign(state, base, { phase: "speaking" });
        state.transcript = pnrLines;
        state.total = 6;
        state.steps = [
          row("s1", "Open a Chrome window", "pass", { evidence: "window up \xB7 local profile", durationMs: 640 }),
          row("s2", "Open confirmtkt.com/pnr-status", "pass", { evidence: "200 \xB7 one PNR field found", durationMs: 880 }),
          row("s3", "Type the PNR into the search field", "pass", { evidence: "field reads 4582197364", durationMs: 1600 }),
          row("s4", "Submit and wait for the result", "pass", { evidence: "result page, not a captcha", durationMs: 810 }),
          row("s5", "Read the coach, seat and status", "pass", { evidence: "Confirmed \xB7 B2 \xB7 seat 41 \xB7 14 Feb", durationMs: 390 }),
          row("s6", "Read the number back to you", "running", { detail: "speaking", startedAt: now - 300 })
        ];
        break;
      default:
        Object.assign(state, base);
    }
    renderAll();
    if (name === "listening") renderBars(0.58);
    if (name === "speaking") renderBars(0.34);
  }
  function boot() {
    wire();
    const params = new URLSearchParams(window.location.search);
    if (params.get("motion") === "off") els.root.classList.add("no-motion");
    const fixture = params.get("state");
    if (fixture) {
      state.link = "open";
      applyFixture(fixture);
      return;
    }
    connect();
    renderAll();
  }
  boot();
  window.karo = { fixture: applyFixture, state };
})();
