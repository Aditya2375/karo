const $ = (id) => document.getElementById(id);

const micBtn = $("mic");
const rings = $("rings");
const stateEl = $("state");
const liveEl = $("live");
const stepsEl = $("steps");
const gateEl = $("gate");
const gateText = $("gate-text");
const connEl = $("conn");
const dot = $("dot");
const plannerEl = $("planner");

let socket = null;
let recognition = null;
let listening = false;
let wantListening = false;
let speaking = false;

/* ---------- connection ---------- */

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${proto}://${location.host}/ws`);

  socket.onopen = () => {
    dot.className = "dot on";
    connEl.textContent = "connected";
  };
  socket.onclose = () => {
    dot.className = "dot off";
    connEl.textContent = "offline";
    setTimeout(connect, 1500);
  };
  socket.onmessage = (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    handle(msg);
  };
}

function send(payload) {
  if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
}

/* ---------- step log ---------- */

function addStep(kind, text, detail) {
  const li = document.createElement("li");
  li.className = kind;
  const bullet = document.createElement("span");
  bullet.className = "bullet";
  const body = document.createElement("span");
  body.textContent = text;
  if (detail) {
    const d = document.createElement("span");
    d.className = "detail";
    d.textContent = detail;
    body.appendChild(d);
  }
  li.append(bullet, body);
  stepsEl.appendChild(li);
  stepsEl.scrollTop = stepsEl.scrollHeight;
  return li;
}

/* ---------- speech out ---------- */

function pickVoice() {
  const voices = window.speechSynthesis?.getVoices?.() ?? [];
  return (
    voices.find((v) => v.lang === "hi-IN") ||
    voices.find((v) => v.lang?.startsWith("hi")) ||
    voices.find((v) => v.lang === "en-IN") ||
    voices[0] ||
    null
  );
}

function speak(text) {
  if (!("speechSynthesis" in window) || !text) return;
  const utter = new SpeechSynthesisUtterance(text);
  const voice = pickVoice();
  if (voice) utter.voice = voice;
  utter.lang = voice?.lang || "hi-IN";
  utter.rate = 0.98;
  utter.pitch = 1;
  speaking = true;
  utter.onend = () => {
    speaking = false;
    if (wantListening) startListening();
  };
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utter);
}

/* ---------- speech in ---------- */

function setupRecognition() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    stateEl.textContent = "Is browser mein mic nahi chalta. Neeche type karein.";
    micBtn.disabled = true;
    return;
  }
  recognition = new Recognition();
  recognition.lang = "hi-IN";
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.maxAlternatives = 1;

  recognition.onresult = (event) => {
    let interim = "";
    let final = "";
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      if (result.isFinal) final += result[0].transcript;
      else interim += result[0].transcript;
    }
    liveEl.textContent = final || interim;
    if (final.trim()) send({ type: "say", text: final.trim() });
  };

  recognition.onerror = (event) => {
    listening = false;
    micBtn.classList.remove("listening");
    rings.classList.remove("on");
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      stateEl.textContent = "Mic ki permission band hai. Browser mein allow karein, ya type karein.";
      wantListening = false;
    } else if (event.error === "no-speech") {
      stateEl.textContent = "Kuch suna nahi. Mic dobara dabaiye.";
    } else {
      stateEl.textContent = "Mic mein dikkat. Dobara dabaiye, ya type karein.";
    }
  };

  recognition.onend = () => {
    listening = false;
    micBtn.classList.remove("listening");
    rings.classList.remove("on");
    if (wantListening && !speaking) {
      // Chrome ends recognition after each pause; restart while the session is on.
      setTimeout(() => { if (wantListening && !speaking) startListening(); }, 250);
    } else if (!wantListening) {
      stateEl.textContent = "Mic dabaiye aur boliye";
    }
  };
}

function startListening() {
  if (!recognition || listening) return;
  try {
    recognition.start();
    listening = true;
    micBtn.classList.add("listening");
    rings.classList.add("on");
    stateEl.textContent = "Sun raha hoon…";
    liveEl.textContent = "";
  } catch {
    listening = false;
  }
}

function stopListening() {
  wantListening = false;
  if (recognition && listening) recognition.stop();
  micBtn.classList.remove("listening");
  rings.classList.remove("on");
  stateEl.textContent = "Mic dabaiye aur boliye";
}

/* ---------- server events ---------- */

function handle(msg) {
  switch (msg.type) {
    case "heard":
      addStep("say", `“${msg.text}”`);
      break;
    case "plan":
      addStep("done", `Samajh gaya: ${msg.plan.intent}`, `planner: ${msg.plan.source}`);
      break;
    case "step":
      addStep(msg.status, msg.label, msg.detail);
      break;
    case "speak":
      addStep("speak", msg.text);
      speak(msg.text);
      break;
    case "confirm_request":
      gateText.textContent = msg.summary;
      gateEl.hidden = false;
      stateEl.textContent = "Confirmation ka intezaar";
      break;
    case "result":
      gateEl.hidden = true;
      addStep(msg.ok ? "done" : "warn", msg.summary || (msg.ok ? "Ho gaya" : "Nahi hua"));
      break;
    case "error":
      gateEl.hidden = true;
      addStep("fail", msg.message, msg.recovery);
      break;
  }
}

/* ---------- controls ---------- */

micBtn.addEventListener("click", () => {
  if (wantListening) {
    stopListening();
    return;
  }
  wantListening = true;
  startListening();
});

$("yes").addEventListener("click", () => {
  gateEl.hidden = true;
  send({ type: "confirm", decision: "yes" });
});

$("no").addEventListener("click", () => {
  gateEl.hidden = true;
  send({ type: "confirm", decision: "no" });
});

$("typeform").addEventListener("submit", (event) => {
  event.preventDefault();
  const value = $("typed").value.trim();
  if (!value) return;
  $("typed").value = "";
  send({ type: "say", text: value });
});

for (const chip of document.querySelectorAll(".chip")) {
  chip.addEventListener("click", () => send({ type: "say", text: chip.dataset.say }));
}

window.addEventListener("keydown", (event) => {
  if (event.code === "Space" && event.target === document.body) {
    event.preventDefault();
    micBtn.click();
  }
  if (event.key === "Escape") {
    gateEl.hidden = true;
    send({ type: "confirm", decision: "no" });
  }
});

/* ---------- boot ---------- */

fetch("/api/health")
  .then((r) => r.json())
  .then((h) => { plannerEl.textContent = `planner: ${h.planner}`; })
  .catch(() => {});

setupRecognition();
connect();
