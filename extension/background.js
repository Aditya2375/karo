/**
 * Karo — extension service worker.
 *
 * Two jobs and nothing else:
 *   1. Hold one WebSocket to the local Karo engine (ws://127.0.0.1:8787/ws) and
 *      speak the same frames the web page speaks, with a `target` that names the
 *      tab the person already has open.
 *   2. Execute the steps the engine asks for on that tab through chrome.debugger
 *      (the Chrome DevTools Protocol), and report back what the page actually
 *      shows. The engine decides whether a step passed; this file never does.
 *
 * No credentials are read, stored or sent. The work happens in the session the
 * person is already signed in to.
 */

const DEFAULT_ENDPOINT = "ws://127.0.0.1:8787/ws";

/** Hosts this extension will act on. Everything else is read-only. */
const ADAPTERS = {
  "confirmtkt.com": { task: "pnr", money: false },
  "www.confirmtkt.com": { task: "pnr", money: false },
  "localhost": { task: "bill", money: true },
  "127.0.0.1": { task: "bill", money: true },
};

/** Clicks that would commit something. Refused outside the money adapter. */
const COMMIT_WORDS =
  /(^|\b)(pay|payment|submit|book|booking|buy|purchase|order|place order|post|publish|send|delete|remove|unsubscribe|transfer|confirm booking|complete payment)(\b|$)/i;

/** Fields this extension will never type into, anywhere. */
const SECRET_FIELD =
  /(password|passwd|passcode|pin\b|cvv|cvc|otp|one[- ]time|card[-_ ]?number|cardnumber|cc-number|cc-csc|cc-exp|security code|aadhaar|aadhar|ssn)/i;

let socket = null;
let reconnectTimer = null;
let backoff = 500;

const state = {
  endpoint: DEFAULT_ENDPOINT,
  connected: false,
  taskTabId: null,
  taskText: "",
  gate: null, // the open gate object, exactly as the engine sent it
  gateDecision: null, // "confirmed" | "cancelled" | null
  busy: false,
  phase: "",
  summary: "",
  rows: new Map(), // step id -> {label, status, evidence} so the strip survives a page load
};

function noteRow(id, patch) {
  const row = state.rows.get(id) || { label: "", status: "start", evidence: "" };
  state.rows.set(id, { ...row, ...patch });
}

function stateSnapshot() {
  return {
    type: "karo/snapshot",
    busy: state.busy,
    phase: state.phase,
    summary: state.summary,
    connected: state.connected,
    gate: state.gate,
    rows: [...state.rows.entries()].map(([id, row]) => ({ id, ...row })),
  };
}

// ---------------------------------------------------------------- storage

async function loadSettings() {
  try {
    const got = await chrome.storage.local.get({ endpoint: DEFAULT_ENDPOINT });
    if (typeof got.endpoint === "string" && got.endpoint.startsWith("ws")) state.endpoint = got.endpoint;
  } catch {
    /* storage is a nicety; the default endpoint always works */
  }
}

// ---------------------------------------------------------------- websocket

function connect() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  let ws;
  try {
    ws = new WebSocket(state.endpoint);
  } catch {
    scheduleReconnect();
    return;
  }
  socket = ws;

  ws.addEventListener("open", () => {
    state.connected = true;
    backoff = 500;
    broadcast();
    send({
      type: "hello",
      client: "extension",
      version: 1,
      capabilities: {
        actions: ["goto", "url", "find", "fill", "click", "press", "text", "eval", "waitForSelector", "waitForText", "waitForEval", "snapshot", "scroll", "sleep"],
        gate: true,
        target: "tab",
      },
    });
  });

  ws.addEventListener("message", (event) => {
    let frame;
    try {
      frame = JSON.parse(String(event.data));
    } catch {
      return;
    }
    handleFrame(frame).catch((err) => console.warn("[karo] frame failed", frame.type, err));
  });

  ws.addEventListener("close", () => {
    state.connected = false;
    broadcast();
    scheduleReconnect();
  });

  ws.addEventListener("error", () => {
    state.connected = false;
    broadcast();
  });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    backoff = Math.min(backoff * 2, 8000);
    connect();
  }, backoff);
}

function send(frame) {
  if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame));
}

// ---------------------------------------------------------------- frames

async function handleFrame(frame) {
  switch (frame.type) {
    case "hello":
      state.connected = true;
      broadcast();
      return;

    case "phase":
      state.phase = frame.phase || "";
      if (frame.phase === "done" || frame.phase === "idle" || frame.phase === "error") state.busy = false;
      else state.busy = true;
      toOverlay({ type: "karo/phase", phase: frame.phase, note: frame.note });
      return;

    case "plan":
      for (const step of frame.steps || []) noteRow(step.id, { label: step.label, status: "start" });
      toOverlay({ type: "karo/plan", steps: frame.steps || [] });
      return;

    case "step.start":
      noteRow(frame.id, { label: frame.label || state.rows.get(frame.id)?.label || "", status: "start", evidence: frame.detail || "" });
      toOverlay({ type: "karo/step", id: frame.id, label: frame.label, detail: frame.detail, status: "start" });
      return;

    case "step.verify":
      noteRow(frame.id, { status: frame.ok ? "ok" : "fail", evidence: frame.evidence || "" });
      toOverlay({
        type: "karo/step",
        id: frame.id,
        status: frame.ok ? "ok" : "fail",
        evidence: frame.evidence,
      });
      return;

    case "step.retry":
      toOverlay({ type: "karo/retry", id: frame.id, attempt: frame.attempt, of: frame.of, reason: frame.reason });
      return;

    case "step.skip":
      noteRow(frame.id, { status: "skip", evidence: frame.reason || "" });
      toOverlay({ type: "karo/step", id: frame.id, status: "skip", evidence: frame.reason });
      return;

    case "step.exec":
      await runStep(frame);
      return;

    case "gate.open": {
      state.gate = frame.gate;
      state.gateDecision = null;
      toOverlay({ type: "karo/gate", gate: frame.gate });
      return;
    }

    case "gate.close":
      state.gate = null;
      state.gateDecision = null;
      toOverlay({ type: "karo/gate-close", id: frame.id, decision: frame.decision });
      return;

    case "speech.start":
      toOverlay({ type: "karo/say", text: frame.text });
      return;

    case "notice":
      toOverlay({ type: "karo/notice", level: frame.level, message: frame.message });
      return;

    case "error":
      state.busy = false;
      state.gate = null;
      toOverlay({ type: "karo/error", code: frame.code, message: frame.message, recoverable: frame.recoverable });
      await detachTaskTab();
      return;

    case "done":
      state.busy = false;
      state.gate = null;
      state.summary = frame.summary || "";
      toOverlay({ type: "karo/done", ok: frame.ok, summary: frame.summary });
      await detachTaskTab();
      return;

    default:
      return;
  }
}

// ---------------------------------------------------------------- overlay messages

function toOverlay(message) {
  if (state.taskTabId == null) return;
  chrome.tabs.sendMessage(state.taskTabId, message).catch(() => {});
}

function broadcast() {
  chrome.tabs
    .query({})
    .then((tabs) => {
      for (const tab of tabs) {
        if (tab.id != null) chrome.tabs.sendMessage(tab.id, { type: "karo/status", connected: state.connected, busy: state.busy }).catch(() => {});
      }
    })
    .catch(() => {});
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg.type !== "string") return;
  const tabId = sender.tab?.id ?? null;

  if (msg.type === "karo/status-request") {
    reply({ connected: state.connected, busy: state.busy, endpoint: state.endpoint });
    return;
  }

  if (msg.type === "karo/state-request") {
    reply(stateSnapshot());
    return;
  }

  if (msg.type === "karo/listen") {
    // A key press or a click on the mark: make sure the socket is up.
    connect();
    reply({ ok: true });
    return;
  }

  if (msg.type === "karo/submit" && typeof msg.text === "string" && msg.text.trim()) {
    submitTask(msg.text.trim(), tabId, msg.source === "voice" ? "voice" : "typed").then(
      () => reply({ ok: true }),
      (err) => reply({ ok: false, error: String(err && err.message ? err.message : err) }),
    );
    return true; // async reply
  }

  if (msg.type === "karo/gate") {
    answerGate(msg.id, msg.decision === "confirmed" ? "confirmed" : "cancelled", tabId);
    reply({ ok: true });
    return;
  }

  if (msg.type === "karo/cancel") {
    send({ type: "cancel" });
    state.busy = false;
    state.gate = null;
    state.gateDecision = null;
    detachTaskTab();
    reply({ ok: true });
    return;
  }
});

// ---------------------------------------------------------------- task submit

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab) return tab;
  const [any] = await chrome.tabs.query({ active: true });
  return any ?? null;
}

async function submitTask(text, fromTabId, source) {
  connect();
  const tab = fromTabId != null ? await chrome.tabs.get(fromTabId).catch(() => null) : await activeTab();
  if (!tab || tab.id == null) throw new Error("koi tab nahi mila");

  state.taskTabId = tab.id;
  state.taskText = text;
  state.busy = true;
  state.gate = null;
  state.gateDecision = null;
  state.summary = "";
  state.rows = new Map();

  const host = hostOf(tab.url || "");
  const adapter = ADAPTERS[host];

  toOverlay({ type: "karo/start", text, connected: state.connected, adapter: adapter ? adapter.task : null });

  if (!state.connected) {
    toOverlay({
      type: "karo/error",
      code: "engine_down",
      message: "Karo engine se connection nahi hai. Local engine chalu hai?",
      recoverable: true,
    });
    state.busy = false;
    return;
  }

  try {
    await attach(tab.id);
  } catch (err) {
    toOverlay({
      type: "karo/error",
      code: "attach_failed",
      message: `Tab se attach nahi ho paya: ${err.message}`,
      recoverable: true,
    });
    state.busy = false;
    return;
  }

  send({
    type: "task.submit",
    text,
    source,
    at: new Date().toISOString(),
    target: { kind: "tab", tabId: tab.id, url: tab.url || "", title: tab.title || "" },
  });
}

function answerGate(id, decision, tabId) {
  if (!state.gate || (id && state.gate.id !== id)) return;
  state.gateDecision = decision;
  send({ type: "gate.decision", id: state.gate.id, decision, at: new Date().toISOString() });
  if (tabId != null) chrome.tabs.sendMessage(tabId, { type: "karo/gate-close", id: state.gate.id, decision }).catch(() => {});
  state.gate = null;
}

// ---------------------------------------------------------------- keyboard

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "listen") return;
  connect();
  const tab = await activeTab();
  if (tab && tab.id != null) chrome.tabs.sendMessage(tab.id, { type: "karo/listen" }).catch(() => {});
});

chrome.action.onClicked.addListener(async (tab) => {
  connect();
  if (tab && tab.id != null) chrome.tabs.sendMessage(tab.id, { type: "karo/listen" }).catch(() => {});
});

chrome.runtime.onInstalled.addListener(() => connect());
chrome.runtime.onStartup.addListener(() => connect());
loadSettings().then(connect);

// Keep the worker and the socket warm while a task is running.
setInterval(() => {
  if (state.busy && state.connected) send({ type: "ping", at: Date.now() });
}, 20000);

// ---------------------------------------------------------------- CDP

const attached = new Set();

function cdp(tabId, method, params = {}) {
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand({ tabId }, method, params, (result) => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message || String(err)));
      else resolve(result);
    });
  });
}

async function attach(tabId) {
  if (attached.has(tabId)) return;
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
  } catch (err) {
    // Already attached by us from a previous task is fine; anything else is not.
    if (!/already attached/i.test(String(err.message))) throw err;
  }
  attached.add(tabId);
  await cdp(tabId, "Page.enable", {}).catch(() => {});
  await cdp(tabId, "Runtime.enable", {}).catch(() => {});
}

async function detachTaskTab() {
  const tabId = state.taskTabId;
  if (tabId == null) return;
  setTimeout(async () => {
    if (attached.has(tabId)) {
      attached.delete(tabId);
      await chrome.debugger.detach({ tabId }).catch(() => {});
    }
  }, 1200);
}

chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId != null) attached.delete(source.tabId);
});

async function evaluate(tabId, expression) {
  const res = await cdp(tabId, "Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (res && res.exceptionDetails) {
    const text = res.exceptionDetails.exception?.description || res.exceptionDetails.text || "page error";
    throw new Error(text.split("\n")[0].slice(0, 160));
  }
  return res?.result?.value;
}

/** Installed once per page; finds an element by CSS selector or by its words. */
const FINDER = `
(function () {
  window.__karoEls = window.__karoEls || new Map();
  window.__karoSeq = window.__karoSeq || 0;
  window.__karoFind = function (spec) {
    spec = spec || {};
    const seen = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    let el = null;
    if (spec.selector) { try { el = document.querySelector(spec.selector); } catch (e) { el = null; } }
    if (!el && spec.text) {
      const needle = String(spec.text).toLowerCase().replace(/\\s+/g, " ").trim();
      const pool = Array.from(document.querySelectorAll('button, a, [role="button"], [role="link"], [role="tab"], input[type="submit"], input[type="button"], label, li, summary, [onclick]'));
      el = pool.find((e) => seen(e) && (e.innerText || e.value || e.getAttribute('aria-label') || '').toLowerCase().replace(/\\s+/g, ' ').trim().includes(needle)) || null;
      if (!el) el = pool.find((e) => (e.innerText || e.value || e.getAttribute('aria-label') || '').toLowerCase().replace(/\\s+/g, ' ').trim().includes(needle)) || null;
    }
    if (!el) return { found: false };
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    const token = 'k' + (++window.__karoSeq);
    window.__karoEls.set(token, el);
    if (window.__karoEls.size > 40) { const first = window.__karoEls.keys().next().value; window.__karoEls.delete(first); }
    return {
      found: true, ref: token, tag: el.tagName.toLowerCase(), type: el.getAttribute('type') || '',
      id: el.id || '', name: el.getAttribute('name') || '', autocomplete: el.getAttribute('autocomplete') || '',
      label: (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim().slice(0, 90),
      value: ('value' in el ? String(el.value) : ''), visible: seen(el), disabled: !!el.disabled,
      rect: { x: r.x, y: r.y, w: r.width, h: r.height }
    };
  };
  return true;
})()`;

async function find(tabId, spec) {
  await evaluate(tabId, FINDER).catch(() => {});
  return evaluate(tabId, `window.__karoFind(${JSON.stringify(spec)})`);
}

function specOf(args) {
  return { selector: args.selector || "", text: args.text || "" };
}

// ---------------------------------------------------------------- the guard

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

async function tabUrl(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return tab?.url || "";
}

/** True when this action would change something on a site with no task behind it. */
async function refuseReason(tabId, action, info) {
  const host = hostOf(await tabUrl(tabId));
  const adapter = ADAPTERS[host];
  const mutating = action === "click" || action === "fill" || action === "press";

  if (!adapter) {
    if (mutating) {
      return `is site (${host || "unknown"}) ke liye koi task nahi hai, isliye main kuch bhejunga ya bharta nahi`;
    }
    return null;
  }

  if (action === "fill" && info && info.found) {
    const haystack = `${info.id} ${info.name} ${info.autocomplete} ${info.label} ${info.type}`;
    if (SECRET_FIELD.test(haystack)) return "password, OTP ya card jaisa field hai — main usme kabhi nahi likhta";
  }

  if (action === "click" && info && info.found) {
    const label = info.label || "";
    if (!adapter.money && COMMIT_WORDS.test(label)) {
      return `"${label.slice(0, 40)}" kuch bhej dega ya paisa lagega — is site par main sirf padhta hoon`;
    }
    if (adapter.money && COMMIT_WORDS.test(label) && state.gateDecision !== "confirmed") {
      return "yeh step paisa kharch karega aur abhi haan nahi mila";
    }
  }

  return null;
}

// ---------------------------------------------------------------- step execution

let queue = Promise.resolve();

function runStep(frame) {
  const job = queue.then(() => execute(frame));
  queue = job.catch(() => {});
  return job;
}

async function execute(frame) {
  const { id, action } = frame;
  const args = frame.args || {};
  const tabId = state.taskTabId;
  const started = Date.now();

  if (tabId == null) {
    send({ type: "step.result", id, ok: false, error: "no tab attached", evidence: "koi tab nahi" });
    return;
  }

  try {
    await attach(tabId);
    const result = await act(tabId, action, args, frame.timeout);
    send({
      type: "step.result",
      id,
      ok: true,
      value: result.value === undefined ? null : result.value,
      evidence: String(result.evidence || "").slice(0, 200),
      ms: Date.now() - started,
    });
  } catch (err) {
    send({
      type: "step.result",
      id,
      ok: false,
      error: String(err && err.message ? err.message : err).slice(0, 300),
      evidence: String(err && err.message ? err.message : err).slice(0, 120),
      ms: Date.now() - started,
    });
  }
}

async function act(tabId, action, args, timeout) {
  switch (action) {
    case "goto":
      return goto_(tabId, args.url, timeout || 30000);

    case "url": {
      const info = await evaluate(tabId, `({url: location.href, title: document.title, ready: document.readyState})`);
      return { value: info, evidence: `${hostOf(info.url)}${new URL(info.url).pathname}`.slice(0, 110) };
    }

    case "find": {
      const info = await find(tabId, specOf(args));
      if (!info.found) return { value: { found: false }, evidence: "nahi mila" };
      return { value: info, evidence: `${info.tag}${info.id ? "#" + info.id : ""} "${info.label.slice(0, 50)}"`.slice(0, 110) };
    }

    case "fill": {
      const info = await find(tabId, specOf(args));
      if (!info.found) throw new Error(args.selector ? `nahi mila: ${args.selector}` : `nahi mila: "${args.text}"`);
      const blocked = await refuseReason(tabId, "fill", info);
      if (blocked) throw new Error(blocked);

      const text = String(args.value ?? "");
      await evaluate(
        tabId,
        `(function(){const el=window.__karoEls.get(${JSON.stringify(info.ref)});if(!el)return false;el.focus();if(el.select)el.select();if(el.setSelectionRange){try{el.setSelectionRange(0,el.value.length)}catch(e){}}return document.activeElement===el})()`,
      );
      await cdp(tabId, "Input.insertText", { text });

      let readback = await evaluate(tabId, `(function(){const el=window.__karoEls.get(${JSON.stringify(info.ref)});return el ? String(el.value ?? "") : ""})()`);
      if (String(readback) !== text) {
        // A controlled input rejected insertText; set it the way a typing person would.
        readback = await evaluate(
          tabId,
          `(function(){const el=window.__karoEls.get(${JSON.stringify(info.ref)});if(!el)return "";
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const set = Object.getOwnPropertyDescriptor(proto, "value").set;
            set.call(el, ${JSON.stringify(text)});
            el.dispatchEvent(new Event("input", {bubbles:true}));
            el.dispatchEvent(new Event("change", {bubbles:true}));
            return String(el.value ?? "")})()`,
        );
      }
      if (String(readback) !== text) throw new Error(`field read back "${String(readback).slice(0, 40)}"`);
      return { value: readback, evidence: `field reads ${String(readback).slice(0, 60)}` };
    }

    case "click": {
      const info = await find(tabId, specOf(args));
      if (!info.found) throw new Error(args.selector ? `nahi mila: ${args.selector}` : `nahi mila: "${args.text}"`);
      const blocked = await refuseReason(tabId, "click", info);
      if (blocked) throw new Error(blocked);

      const x = Math.round(info.rect.x + info.rect.w / 2);
      const y = Math.round(info.rect.y + info.rect.h / 2);
      const inView = x > 0 && y > 0 && x < 10000 && y < 10000;
      if (inView) {
        await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        await cdp(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
        await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
      } else {
        await evaluate(tabId, `(function(){const el=window.__karoEls.get(${JSON.stringify(info.ref)});if(el)el.click();return true})()`);
      }
      return { value: { clicked: info.label }, evidence: `clicked "${info.label.slice(0, 50)}"` };
    }

    case "press": {
      const key = String(args.key || "Enter");
      const code = key === "Enter" ? 13 : 0;
      await cdp(tabId, "Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
      await cdp(tabId, "Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
      return { value: key, evidence: `${key} dabaya` };
    }

    case "text": {
      const info = args.selector ? await find(tabId, { selector: args.selector }) : { found: false };
      const value = info.found
        ? await evaluate(tabId, `(function(){const el=window.__karoEls.get(${JSON.stringify(info.ref)});return el ? (el.innerText || el.textContent || "").trim() : ""})()`)
        : await evaluate(tabId, `(document.body ? document.body.innerText : "")`);
      const text = String(value || "");
      return { value: text, evidence: text.replace(/\s+/g, " ").trim().slice(0, 110) || "page empty" };
    }

    case "eval": {
      const host = hostOf(await tabUrl(tabId));
      if (!ADAPTERS[host]) throw new Error(`is site (${host || "unknown"}) par main page script nahi chalata`);
      const value = await evaluate(tabId, String(args.expr || "null"));
      return { value: value ?? null, evidence: String(JSON.stringify(value) ?? "").slice(0, 110) };
    }

    case "waitForSelector":
      return waitFor(tabId, { kind: "selector", selector: args.selector, timeout: timeout || args.timeout || 15000 });

    case "waitForText":
      return waitFor(tabId, { kind: "text", pattern: args.pattern, timeout: timeout || args.timeout || 20000 });

    case "waitForEval": {
      // Polls an expression until it is truthy. The engine's waitForFunction,
      // without sending a function across the socket.
      const deadline = Date.now() + (timeout || args.timeout || 15000);
      while (Date.now() < deadline) {
        const host = hostOf(await tabUrl(tabId));
        if (!ADAPTERS[host]) throw new Error(`is site (${host || "unknown"}) par main page script nahi chalata`);
        const value = await evaluate(tabId, String(args.expr || "null")).catch(() => null);
        if (value) return { value: true, evidence: String(JSON.stringify(value)).slice(0, 110) };
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error("timed out waiting for expression");
    }

    case "snapshot":
      return snapshot(tabId, args.limit || 200);

    case "scroll": {
      const dy = Number(args.dy || 600);
      await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseWheel", x: 400, y: 300, deltaX: 0, deltaY: dy });
      return { value: dy, evidence: `scrolled ${dy}` };
    }

    case "sleep": {
      const ms = Math.min(Number(args.ms || 500), 10000);
      await new Promise((r) => setTimeout(r, ms));
      return { value: ms, evidence: `${ms}ms` };
    }

    default:
      throw new Error(`unknown action: ${action}`);
  }
}

async function goto_(tabId, url, timeout) {
  if (!url) throw new Error("no url");
  await cdp(tabId, "Page.navigate", { url });
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      last = await evaluate(tabId, `({url: location.href, ready: document.readyState, title: document.title})`);
      if (last && (last.ready === "complete" || last.ready === "interactive")) break;
    } catch {
      /* navigation in flight: the context is gone for a moment */
    }
  }
  if (!last) throw new Error("page did not load");
  return { value: last, evidence: `${hostOf(last.url)}${new URL(last.url).pathname}`.slice(0, 110) };
}

async function waitFor(tabId, opts) {
  const deadline = Date.now() + opts.timeout;
  while (Date.now() < deadline) {
    if (opts.kind === "selector") {
      const info = await find(tabId, { selector: opts.selector }).catch(() => ({ found: false }));
      if (info.found) return { value: true, evidence: `${opts.selector} appeared` };
    } else {
      const body = await evaluate(tabId, `(document.body ? document.body.innerText : "")`).catch(() => "");
      if (new RegExp(opts.pattern, "i").test(String(body))) {
        return { value: true, evidence: `page shows /${opts.pattern}/` };
      }
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timed out waiting for ${opts.kind === "selector" ? opts.selector : "/" + opts.pattern + "/"}`);
}

async function snapshot(tabId, limit) {
  await cdp(tabId, "Accessibility.enable", {}).catch(() => {});
  const tree = await cdp(tabId, "Accessibility.getFullAXTree", {});
  const nodes = (tree?.nodes || [])
    .map((n) => {
      const role = n.role?.value || "";
      const name = (n.name?.value || "").replace(/\s+/g, " ").trim();
      const value = n.value?.value != null ? String(n.value.value).replace(/\s+/g, " ").trim() : "";
      if (!name && !value) return "";
      if (/^(generic|none|presentation|StaticText)$/i.test(role) && !value) return name;
      return `${role || "node"}${name ? ` "${name.slice(0, 80)}"` : ""}${value ? ` = ${value.slice(0, 60)}` : ""}`;
    })
    .filter(Boolean)
    .slice(0, limit);
  return { value: nodes, evidence: `${nodes.length} nodes` };
}
