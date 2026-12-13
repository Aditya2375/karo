/**
 * Karo — the page.
 *
 * One screen. A mic, what it heard, what the browser is doing, and a gate that
 * holds until a person says yes. No routing, no settings, no accounts.
 *
 * The page owns: the microphone, the transcript, every pixel, and the decision
 * at the gate. The engine owns Chrome and verification. They talk over the
 * frames in contract.ts, which the mock also speaks.
 */
import type {
  ClientCommand,
  EngineLink,
  FinalMeta,
  GateRequest,
  LinkStatus,
  Phase,
  Recognizer,
  RecognizerError,
  ServerEvent,
  StepSpec,
} from "./contract";
import { FlakyLink, MockLink, SocketLink } from "./link";
import { MockRecognizer, WebSpeechRecognizer, scripts } from "./mock";

const $ = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
};

const els = {
  root: document.documentElement,
  topStatus: $("top-status"),
  topStatusText: $("top-status-text"),
  banner: $("banner"),
  bannerText: $("banner-text"),
  bannerAction: $("banner-action"),
  mic: $<HTMLButtonElement>("mic"),
  bars: $("bars"),
  micState: $("mic-state"),
  micHint: $("mic-hint"),
  heardLines: $("heard-lines"),
  heardEmpty: $("heard-empty"),
  stepsList: $("steps-list"),
  stepsCount: $("steps-count"),
  stepsEmpty: $("steps-empty"),
  perm: $("perm"),
  permRetry: $<HTMLButtonElement>("perm-retry"),
  permType: $<HTMLButtonElement>("perm-type"),
  typed: $("typed"),
  typedInput: $<HTMLInputElement>("typed-input"),
  typedRun: $<HTMLButtonElement>("typed-run"),
  typedClose: $<HTMLButtonElement>("typed-close"),
  typeToggle: $<HTMLButtonElement>("type-toggle"),
  summary: $("summary"),
  summaryText: $("summary-text"),
  summaryAgain: $<HTMLButtonElement>("summary-again"),
  alert: $("alert"),
  alertCode: $("alert-code"),
  alertText: $("alert-text"),
  alertAgain: $<HTMLButtonElement>("alert-again"),
  gateLayer: $("gate-layer"),
  gate: $("gate"),
  gateTitle: $("gate-title"),
  gateKicker: $("gate-kicker"),
  gateAmount: $("gate-amount"),
  gateAmountValue: $("gate-amount-value"),
  gateAmountNote: $("gate-amount-note"),
  gateFacts: $("gate-facts"),
  gateConfirm: $<HTMLButtonElement>("gate-confirm"),
  gateCancel: $<HTMLButtonElement>("gate-cancel"),
  gateExpiry: $("gate-expiry"),
  gateStatus: $("gate-status"),
};

type StepStatus = "running" | "pass" | "fail" | "skipped";

interface Line {
  id: string;
  text: string;
  partial: boolean;
  correctedFrom?: string;
}

interface StepRow extends StepSpec {
  status: StepStatus;
  detail?: string;
  evidence?: string;
  retry?: { attempt: number; of: number; reason: string };
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
}

interface State {
  phase: Phase;
  link: LinkStatus;
  linkDetail?: string;
  transcript: Line[];
  steps: StepRow[];
  plan: Map<string, string>;
  total: number;
  gate?: GateRequest;
  gateExpired: boolean;
  summary?: { text: string; ok: boolean };
  alert?: { code: string; message: string; recoverable: boolean };
  notice?: string;
  permission: "unknown" | "denied" | "unsupported";
  heardAnything: boolean;
}

const state: State = {
  phase: "idle",
  link: "connecting",
  transcript: [],
  steps: [],
  plan: new Map(),
  total: 0,
  gateExpired: false,
  permission: "unknown",
  heardAnything: false,
};

let link: EngineLink | null = null;
let recognizer: Recognizer | null = null;
let listening = false;
let partialId: string | null = null;
let stepNodes = new Map<string, HTMLElement>();
let gateTimer: number | null = null;
let lastFocused: HTMLElement | null = null;

/* ── small formatters ───────────────────────────────────────────────────── */

const money = (value: number, currency: "INR") =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value);

const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 1000 ? 2 : 1)}s`;

const PHASE_WORD: Record<Phase, string> = {
  idle: "Ready",
  listening: "Listening",
  thinking: "Thinking",
  acting: "Working in Chrome",
  speaking: "Speaking",
  done: "Done",
  error: "Stopped",
};

const PHASE_HINT: Record<Phase, string> = {
  idle: "Press space or click the circle, then speak — Hindi, English, or both.",
  listening: "Go ahead. Pause when you are done and it will run.",
  thinking: "Reading the request and planning the steps.",
  acting: "A Chrome window is doing the task. The steps fill in as it goes.",
  speaking: "Reading the result back to you.",
  done: "Press space to start another task.",
  error: "Nothing else will run until you start again.",
};

/* ── rendering ──────────────────────────────────────────────────────────── */

function renderPhase(): void {
  const { phase } = state;
  els.mic.dataset.phase = phase;
  els.mic.setAttribute("aria-pressed", String(phase === "listening"));
  els.mic.setAttribute(
    "aria-label",
    phase === "listening" ? "Stop listening" : "Start listening",
  );
  const offline = state.link === "closed";
  els.mic.disabled =
    state.permission === "denied" || state.permission === "unsupported" || offline;
  els.micState.textContent = offline ? "Connection lost" : PHASE_WORD[phase];
  const blocked = state.permission === "denied" || state.permission === "unsupported";
  els.micHint.textContent = offline
    ? "The engine stopped answering, so the step log is frozen where it stopped. Nothing is being clicked."
    : blocked
      ? state.permission === "denied"
        ? "Karo cannot hear you until the microphone is allowed. Type the task instead."
        : "This browser cannot transcribe. Type the task instead, or open the page in Chrome."
      : PHASE_HINT[phase];
  els.root.dataset.phase = state.link === "closed" ? "error" : phase;
}

function renderLink(): void {
  const label =
    state.link === "open"
      ? "engine connected"
      : state.link === "connecting"
        ? "reaching the engine"
        : "engine offline";
  els.topStatus.dataset.status = state.link;
  els.stepsList.classList.toggle("stalled", state.link === "closed");
  els.typedRun.disabled = state.link === "closed";
  renderPhase();
  els.topStatusText.textContent = label;

  if (state.link === "closed") {
    els.banner.hidden = false;
    els.bannerText.textContent =
      state.linkDetail ?? "Lost the local engine. The Chrome window is untouched while it reconnects.";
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

function lineNode(line: Line): HTMLElement {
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
    note.textContent = `heard “${line.correctedFrom}” · read back as “${line.text}”`;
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

function renderTranscript(): void {
  const lines = state.transcript;
  els.heardEmpty.hidden = lines.length > 0;
  const seen = new Set(lines.map((line) => line.id));
  for (const node of Array.from(els.heardLines.children) as HTMLElement[]) {
    const id = node.dataset.id;
    if (!id || !seen.has(id)) node.remove();
  }
  for (const line of lines) {
    const existing = els.heardLines.querySelector<HTMLElement>(`[data-id="${line.id}"]`);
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
      note.textContent = `heard “${line.correctedFrom}” · read back as “${line.text}”`;
      existing.append(note);
    }
  }
}

const GLYPH: Record<StepStatus, string> = {
  running: `<span class="pulse" aria-hidden="true"></span>`,
  pass: `<svg class="glyph pass" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.4 6.4 11.5 12.8 4.9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>`,
  fail: `<svg class="glyph fail" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>`,
  skipped: `<span class="skip" aria-hidden="true">–</span>`,
};

function stepNode(step: StepRow): HTMLElement {
  const row = document.createElement("li");
  row.className = `step enter status-${step.status}`;
  row.dataset.id = step.id;
  row.innerHTML = `
    <span class="step-idx"></span>
    <div class="step-body">
      <p class="step-label"></p>
      <p class="step-note" hidden></p>
      <p class="step-detail" hidden></p>
    </div>
    <span class="step-mark"></span>`;
  return row;
}

function paintStep(row: HTMLElement, step: StepRow, index: number): void {
  row.className = `step status-${step.status}`;
  const idx = row.querySelector(".step-idx");
  if (idx) idx.textContent = String(index + 1).padStart(2, "0");
  const label = row.querySelector(".step-label");
  if (label) label.textContent = step.label;
  const note = row.querySelector<HTMLElement>(".step-note");
  if (note) {
    const text = step.retry
      ? `attempt ${step.retry.attempt} of ${step.retry.of} — ${step.retry.reason}`
      : step.status === "running"
        ? step.detail
        : undefined;
    note.textContent = text ?? "";
    note.hidden = !text;
  }
  const detail = row.querySelector<HTMLElement>(".step-detail");
  if (detail) {
    const bits: string[] = [];
    if (step.evidence) bits.push(step.evidence);
    if (step.status === "pass" && step.durationMs !== undefined) bits.push(seconds(step.durationMs));
    detail.textContent = bits.join(" · ");
    detail.hidden = bits.length === 0;
    detail.dataset.kind = step.status === "fail" ? "fail" : "plain";
  }
  const mark = row.querySelector(".step-mark");
  if (mark) mark.innerHTML = GLYPH[step.status];
  row.setAttribute(
    "aria-label",
    `${step.label}. ${step.status === "pass" ? "verified" : step.status === "fail" ? "failed" : step.status === "running" ? "running" : "skipped"}.`,
  );
}

function renderSteps(): void {
  els.stepsEmpty.hidden = state.steps.length > 0;
  state.steps.forEach((step, index) => {
    let row = stepNodes.get(step.id);
    if (!row) {
      row = stepNode(step);
      stepNodes.set(step.id, row);
      els.stepsList.append(row);
      els.stepsList.scrollTop = els.stepsList.scrollHeight;
    }
    paintStep(row, step, index);
  });
  const verified = state.steps.filter((step) => step.status === "pass").length;
  const total = state.total || state.steps.length;
  els.stepsCount.textContent = total ? `${verified} verified of ${total}` : "";
}

function renderGate(): void {
  const gate = state.gate;
  if (!gate) {
    els.gateLayer.hidden = true;
    if (gateTimer !== null) {
      window.clearInterval(gateTimer);
      gateTimer = null;
    }
    return;
  }
  els.gateKicker.textContent = gate.amount ? "Holding at the gate · money" : "Holding at the gate";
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
      const row = document.createElement("div");
      row.className = "fact";
      const label = document.createElement("dt");
      label.textContent = fact.label;
      const value = document.createElement("dd");
      value.textContent = fact.value;
      row.append(label, value);
      return row;
    }),
  );
  els.gateConfirm.textContent = gate.confirmLabel;
  els.gateCancel.textContent = gate.cancelLabel;
  els.gateConfirm.disabled = state.gateExpired;
  els.gateCancel.disabled = state.gateExpired;
  els.gateStatus.textContent = state.gateExpired
    ? "This request expired on its own. Nothing happened."
    : "";

  if (els.gateLayer.hidden) {
    lastFocused = document.activeElement as HTMLElement | null;
    els.gateLayer.hidden = false;
    els.gate.focus({ preventScroll: true });
    startGateClock(gate);
  }
}

function startGateClock(gate: GateRequest): void {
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
    els.gateExpiry.textContent = `expires in ${Math.ceil(left / 1000)}s`;
  };
  tick();
  gateTimer = window.setInterval(tick, 1000);
}

function renderSummary(): void {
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

function renderAlert(): void {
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

function renderPermission(): void {
  const blocked = state.permission === "denied" || state.permission === "unsupported";
  els.perm.hidden = !blocked;
  els.typeToggle.hidden = blocked || Boolean(state.summary || state.alert);
  if (!blocked) return;
  els.perm.dataset.kind = state.permission;
  els.perm.querySelector(".perm-title")!.textContent =
    state.permission === "denied" ? "The microphone is blocked" : "This browser can't transcribe";
  els.perm.querySelector(".perm-body")!.textContent =
    state.permission === "denied"
      ? "Chrome is refusing the mic for this page. Click the padlock in the address bar, allow the microphone, then try again."
      : "Firefox has no speech recognition built in. Open this page in Chrome, or type the task below.";
  els.permRetry.hidden = state.permission !== "denied";
}

function renderBars(level: number): void {
  const spans = Array.from(els.bars.children) as HTMLElement[];
  const shape = [0.42, 0.74, 1, 0.62, 0.9, 0.55, 0.8];
  spans.forEach((span, index) => {
    const height = 6 + level * 44 * shape[index];
    span.style.height = `${Math.max(4, Math.round(height))}px`;
  });
}

function renderAll(): void {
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

/* ── server events ──────────────────────────────────────────────────────── */

function findStep(id: string): StepRow | undefined {
  return state.steps.find((step) => step.id === id);
}

/** A step the plan named but that never started, arriving as skipped or
 *  verified. It gets its row so the log tells the whole story. */
function ensureStep(id: string): StepRow {
  const row: StepRow = {
    id,
    label: state.plan.get(id) ?? id,
    status: "skipped",
    startedAt: Date.now(),
  };
  state.steps.push(row);
  return row;
}

function applyServerEvent(event: ServerEvent): void {
  switch (event.type) {
    case "hello":
      state.link = "open";
      renderLink();
      break;
    case "phase":
      if (event.phase === "idle" && state.phase !== "listening") {
        /* a fresh run starts clean */
      }
      state.phase = event.phase;
      if (event.phase === "acting" || event.phase === "thinking") state.summary = undefined;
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
          startedAt: Date.now(),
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
      state.gate = undefined;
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

/* ── microphone ─────────────────────────────────────────────────────────── */

function setTranscriptPartial(text: string): void {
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

function commitTranscript(text: string, meta?: FinalMeta): void {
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
      correctedFrom: meta?.correctedFrom,
    });
  }
  renderTranscript();
  const cmd: ClientCommand = { type: "task.submit", text, source: "typed" };
  link?.send(cmd);
}

function stopListening(): void {
  listening = false;
  recognizer?.stop();
  if (state.phase === "listening") {
    state.phase = "thinking";
    renderPhase();
  }
}

function startListening(): void {
  if (state.permission === "denied" || state.permission === "unsupported") return;
  if (!recognizer) return;
  listening = true;
  state.phase = "listening";
  state.notice = undefined;
  partialId = null;
  renderPhase();
  renderLink();
  recognizer.start();
}

function toggleListening(): void {
  if (listening) stopListening();
  else startListening();
}

/* ── gate interaction ───────────────────────────────────────────────────── */

function decide(decision: "confirmed" | "refused"): void {
  const gate = state.gate;
  if (!gate || state.gateExpired) return;
  link?.send({
    type: "gate.decision",
    id: gate.id,
    decision,
    at: new Date().toISOString(),
  });
  state.gate = undefined;
  renderGate();
  if (lastFocused) lastFocused.focus({ preventScroll: true });
}

function gateKeydown(event: KeyboardEvent): void {
  if (els.gateLayer.hidden) return;
  const buttons = [els.gateCancel, els.gateConfirm].filter((button) => !button.disabled);
  const active = document.activeElement as HTMLElement | null;
  if (event.key === "Escape") {
    event.preventDefault();
    decide("refused");
    return;
  }
  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    event.preventDefault();
    const index = active ? buttons.indexOf(active as HTMLButtonElement) : -1;
    const next = event.key === "ArrowRight" ? (index + 1) % buttons.length : (index <= 0 ? buttons.length - 1 : index - 1);
    buttons[next]?.focus();
    return;
  }
  if (event.key === "Tab") {
    /* two controls and the card: keep the tab inside the card */
    event.preventDefault();
    const index = active ? buttons.indexOf(active as HTMLButtonElement) : -1;
    const next = event.shiftKey ? (index <= 0 ? buttons.length - 1 : index - 1) : (index + 1) % buttons.length;
    buttons[next]?.focus();
    return;
  }
  if (event.key === "Enter" && active && buttons.includes(active as HTMLButtonElement)) {
    event.preventDefault();
    (active as HTMLButtonElement).click();
  }
}

/* ── wiring ─────────────────────────────────────────────────────────────── */

function wire(): void {
  els.mic.addEventListener("click", toggleListening);
  els.gateConfirm.addEventListener("click", () => decide("confirmed"));
  els.gateCancel.addEventListener("click", () => decide("refused"));
  document.addEventListener("keydown", (event) => {
    if (!els.gateLayer.hidden) {
      gateKeydown(event);
      return;
    }
    const target = event.target as HTMLElement | null;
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

function submitTyped(): void {
  const text = els.typedInput.value.trim();
  if (!text) return;
  els.typed.hidden = true;
  state.phase = "thinking";
  state.summary = undefined;
  state.alert = undefined;
  state.notice = undefined;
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

function resetRun(): void {
  state.phase = "idle";
  state.transcript = [];
  state.steps = [];
  state.plan = new Map();
  state.total = 0;
  state.gate = undefined;
  state.summary = undefined;
  state.alert = undefined;
  state.notice = undefined;
  state.gateExpired = false;
  stepNodes = new Map();
  els.stepsList.replaceChildren();
  els.heardLines.replaceChildren();
  els.typedInput.value = "";
  renderAll();
  els.mic.focus();
}

/* ── boot ───────────────────────────────────────────────────────────────── */

interface Boot {
  link: EngineLink;
  recognizer: Recognizer;
}

function buildRecognizer(kind: string): Recognizer {
  const script = scripts[kind] ?? scripts.pnr;
  if (kind === "pnr") {
    return new MockRecognizer(
      ["confirm", "ticket", "pe", "PNR", "four", "five", "eight", "two", "one", "nine", "seven", "three", "six", "four", "ka", "status", "dekh", "lo"],
      "ConfirmTKT pe PNR 4582197364 ka status dekh lo",
      { correctedFrom: "confirm ticket pe pnr 4582 197 364 ka status dekho lo" },
    );
  }
  if (kind === "bill") {
    return new MockRecognizer(
      ["BESCOM", "ka", "bijli", "bill", "check", "karo", "aur", "bhar", "do"],
      "BESCOM ka bijli bill check karo aur bhar do",
      { correctedFrom: "BESCOM ka bijli bill chek karo aur bar do" },
    );
  }
  void script;
  return new MockRecognizer(
    ["BESCOM", "ka", "bill", "check", "karo"],
    "BESCOM ka bill check karo",
  );
}

function connect(): Boot {
  const params = new URLSearchParams(window.location.search);
  const live = params.get("live");
  const mockName = params.get("mock") ?? "pnr";
  const script = scripts[mockName] ?? scripts.pnr;

  let engineLink: EngineLink;
  let mic: Recognizer;

  if (live) {
    engineLink = new SocketLink(live);
    mic = WebSpeechRecognizer.supported
      ? new WebSpeechRecognizer()
      : new MockRecognizer(["confirm", "ticket", "pe", "PNR", "4582197364"], "ConfirmTKT pe PNR 4582197364 ka status dekh lo");
    if (!WebSpeechRecognizer.supported) {
      state.permission = "unsupported";
    }
  } else {
    engineLink = new MockLink(script);
    mic = buildRecognizer(mockName);
    if (params.get("flaky") === "1") engineLink = new FlakyLink(engineLink, 4200);
  }

  engineLink.onStatus((status: LinkStatus, detail?: string) => {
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
  mic.onError((code: RecognizerError, message: string) => {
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

/* ── fixtures: every state, on demand ───────────────────────────────────── */

const FIXTURE_STEPS: Record<string, StepRow[]> = {};

function row(
  id: string,
  label: string,
  status: StepStatus,
  extra: Partial<StepRow> = {},
): StepRow {
  return { id, label, status, startedAt: Date.now() - 800, ...extra };
}

function applyFixture(name: string): void {
  const now = Date.now();
  const base = {
    phase: "idle" as Phase,
    link: "open" as LinkStatus,
    permission: "unknown" as const,
  };

  const pnrLines: Line[] = [
    {
      id: "l1",
      text: "ConfirmTKT pe PNR 4582197364 ka status dekh lo",
      partial: false,
      correctedFrom: "confirm ticket pe pnr 4582 197 364 ka status dekho lo",
    },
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
        linkDetail: "engine stopped answering · retrying in 4s",
      });
      state.transcript = pnrLines;
      state.total = 6;
      state.steps = [
        row("s1", "Open a Chrome window", "pass", { evidence: "window up · local profile", durationMs: 640 }),
        row("s2", "Open confirmtkt.com/pnr-status", "pass", { evidence: "200 · one PNR field found", durationMs: 880 }),
        row("s3", "Type the PNR into the search field", "running", { detail: "typing 4582197364", startedAt: now - 1200 }),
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
          durationMs: 2400,
        }),
        row("f3", "Read the outstanding amount", "skipped", { evidence: "blocked by the step above" }),
      ];
      state.alert = {
        code: "account_not_found",
        message: "BESCOM says that account number does not exist. Check the number on the bill and run it again.",
        recoverable: true,
      };
      break;
    case "gate":
      Object.assign(state, base, { phase: "acting" });
      state.transcript = pnrLines;
      state.total = 6;
      state.steps = [
        row("s1", "Open a Chrome window", "pass", { evidence: "window up · local profile", durationMs: 640 }),
        row("s2", "Open confirmtkt.com/pnr-status", "pass", { evidence: "200 · one PNR field found", durationMs: 880 }),
        row("s3", "Type the PNR into the search field", "pass", { evidence: "field reads 4582197364", durationMs: 1600 }),
        row("s4", "Submit and wait for the result", "pass", { evidence: "result page, not a captcha", durationMs: 810 }),
        row("s5", "Read the coach, seat and status", "running", { detail: "reading the page", startedAt: now - 600 }),
      ];
      state.gate = {
        id: "gate-pnr-1",
        title: "Submit PNR 4582197364?",
        facts: [
          { label: "What happens", value: "confirmtkt receives the PNR and returns the live status." },
          { label: "Where", value: "confirmtkt.com — a third-party site, not IRCTC." },
          { label: "After this", value: "Nothing is booked, cancelled or changed. Read-only." },
        ],
        confirmLabel: "Yes, submit the PNR",
        cancelLabel: "No, stop",
        expiresAt: new Date(now + 44000).toISOString(),
      };
      break;
    case "gate-money":
      Object.assign(state, base, { phase: "acting" });
      state.transcript = [
        { id: "l3", text: "BESCOM ka bijli bill check karo aur bhar do", partial: false, correctedFrom: "BESCOM ka bijli bill chek karo aur bar do" },
      ];
      state.total = 5;
      state.steps = [
        row("b1", "Open the BESCOM quick pay page", "pass", { evidence: "quick pay form loaded", durationMs: 800 }),
        row("b2", "Enter the account number", "pass", { evidence: "account accepted", durationMs: 690 }),
        row("b3", "Read the outstanding amount", "pass", { evidence: "page says ₹1,240 · due 18 Dec", durationMs: 740 }),
        row("b4", "Pay ₹1,240", "running", { detail: "waiting at the gate", startedAt: now - 400 }),
      ];
      state.gate = {
        id: "gate-bill-1",
        title: "Pay the BESCOM bill?",
        amount: { value: 1240, currency: "INR" },
        facts: [
          { label: "What happens", value: "₹1,240 leaves the account and the bill is marked paid." },
          { label: "Where", value: "BESCOM quick pay · account ending 8841." },
          { label: "After this", value: "A receipt is saved. The payment cannot be reversed from here." },
        ],
        confirmLabel: "Yes, pay ₹1,240",
        cancelLabel: "No, stop",
        irreversible: true,
        expiresAt: new Date(now + 38000).toISOString(),
      };
      break;
    case "refused":
      Object.assign(state, base, { phase: "idle" });
      state.transcript = pnrLines;
      state.total = 6;
      state.steps = [
        row("s1", "Open a Chrome window", "pass", { evidence: "window up · local profile", durationMs: 640 }),
        row("s2", "Open confirmtkt.com/pnr-status", "pass", { evidence: "200 · one PNR field found", durationMs: 880 }),
        row("s3", "Type the PNR into the search field", "pass", { evidence: "field reads 4582197364", durationMs: 1600 }),
        row("s4", "Submit and wait for the result", "pass", { evidence: "result page, not a captcha", durationMs: 810 }),
        row("s5", "Read the coach, seat and status", "skipped", { evidence: "you stopped it at the gate" }),
        row("s6", "Read the number back to you", "skipped", { evidence: "you stopped it at the gate" }),
      ];
      state.notice = "Stopped at the gate. The PNR was not submitted.";
      break;
    case "done":
      Object.assign(state, base, { phase: "done" });
      state.transcript = pnrLines;
      state.total = 6;
      state.steps = [
        row("s1", "Open a Chrome window", "pass", { evidence: "window up · local profile", durationMs: 640 }),
        row("s2", "Open confirmtkt.com/pnr-status", "pass", { evidence: "200 · one PNR field found", durationMs: 880 }),
        row("s3", "Type the PNR into the search field", "pass", { evidence: "field reads 4582197364", durationMs: 1600 }),
        row("s4", "Submit and wait for the result", "pass", { evidence: "result page, not a captcha", durationMs: 810 }),
        row("s5", "Read the coach, seat and status", "pass", { evidence: "Confirmed · B2 · seat 41 · 14 Feb", durationMs: 390 }),
        row("s6", "Read the number back to you", "pass", { evidence: "readback matched the page", durationMs: 520 }),
      ];
      state.summary = {
        text: "PNR 4582197364 is confirmed. Coach B2, seat 41, 14 February. Nothing was changed.",
        ok: true,
      };
      break;
    case "speaking":
      Object.assign(state, base, { phase: "speaking" });
      state.transcript = pnrLines;
      state.total = 6;
      state.steps = [
        row("s1", "Open a Chrome window", "pass", { evidence: "window up · local profile", durationMs: 640 }),
        row("s2", "Open confirmtkt.com/pnr-status", "pass", { evidence: "200 · one PNR field found", durationMs: 880 }),
        row("s3", "Type the PNR into the search field", "pass", { evidence: "field reads 4582197364", durationMs: 1600 }),
        row("s4", "Submit and wait for the result", "pass", { evidence: "result page, not a captcha", durationMs: 810 }),
        row("s5", "Read the coach, seat and status", "pass", { evidence: "Confirmed · B2 · seat 41 · 14 Feb", durationMs: 390 }),
        row("s6", "Read the number back to you", "running", { detail: "speaking", startedAt: now - 300 }),
      ];
      break;
    default:
      Object.assign(state, base);
  }
  renderAll();
  if (name === "listening") renderBars(0.58);
  if (name === "speaking") renderBars(0.34);
}

function boot(): void {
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

/* The screenshot harness and the demo both need to jump to a state. */
declare global {
  interface Window {
    karo?: { fixture: (name: string) => void; state: State };
  }
}
window.karo = { fixture: applyFixture, state };
