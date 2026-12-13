/**
 * The mock engine and the mock microphone.
 *
 * The scripts below are the demo, written as contract events, at human pace. They
 * are also the specification: if the real engine emits these frames in this order,
 * the page lights up the same way.
 */
import type { FinalMeta, Recognizer, RecognizerError, ServerEvent } from "./contract";
import type { MockContext, Script } from "./link";

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

const PNR_STEPS = [
  { id: "s1", label: "Open a Chrome window" },
  { id: "s2", label: "Open confirmtkt.com/pnr-status" },
  { id: "s3", label: "Type the PNR into the search field" },
  { id: "s4", label: "Submit and wait for the result" },
  { id: "s5", label: "Read the coach, seat and status" },
  { id: "s6", label: "Read the number back to you" },
];

const pnrGate: Extract<ServerEvent, { type: "gate.open" }>["gate"] = {
  id: "gate-pnr-1",
  title: "Submit PNR 4582197364?",
  facts: [
    { label: "What happens", value: "confirmtkt receives the PNR and returns the live status." },
    { label: "Where", value: "confirmtkt.com — a third-party site, not IRCTC." },
    { label: "After this", value: "Nothing is booked, cancelled or changed. Read-only." },
  ],
  confirmLabel: "Yes, submit the PNR",
  cancelLabel: "No, stop",
};

async function runPnr(send: (e: ServerEvent) => void, ctx: MockContext): Promise<void> {
  send({ type: "phase", phase: "thinking", note: "planning" });
  await ctx.wait(600);
  send({ type: "plan", taskId: "task-pnr", steps: PNR_STEPS });
  send({ type: "phase", phase: "acting" });
  await ctx.wait(200);

  send({ type: "step.start", id: "s1", detail: "launching chromium" });
  await ctx.wait(650);
  send({ type: "step.verify", id: "s1", ok: true, evidence: "window up · local profile" });

  send({ type: "step.start", id: "s2", detail: "navigating" });
  await ctx.wait(900);
  send({ type: "step.verify", id: "s2", ok: true, evidence: "200 · one PNR field found" });

  send({ type: "step.start", id: "s3", detail: "typing 4582197364" });
  await ctx.wait(700);
  send({
    type: "step.retry",
    id: "s3",
    attempt: 2,
    of: 3,
    reason: "the field was re-rendered mid-type, value read back empty",
  });
  await ctx.wait(900);
  send({ type: "step.verify", id: "s3", ok: true, evidence: "field reads 4582197364" });

  send({ type: "step.start", id: "s4", detail: "waiting for the result page" });
  await ctx.wait(800);
  send({ type: "step.verify", id: "s4", ok: true, evidence: "result page, not a captcha" });

  send({ type: "step.start", id: "s5", detail: "reading the page" });
  await ctx.wait(500);
  const decision = await ctx.awaitGate({ ...pnrGate, expiresAt: new Date(Date.now() + 60000).toISOString() });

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
  send({ type: "step.verify", id: "s5", ok: true, evidence: "Confirmed · B2 · seat 41 · 14 Feb" });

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
    summary: "PNR 4582197364 is confirmed. Coach B2, seat 41, 14 February. Nothing was changed.",
  });
  send({ type: "phase", phase: "done" });
}

const billGate: Extract<ServerEvent, { type: "gate.open" }>["gate"] = {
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
};

async function runBill(send: (e: ServerEvent) => void, ctx: MockContext): Promise<void> {
  const steps = [
    { id: "b1", label: "Open the BESCOM quick pay page" },
    { id: "b2", label: "Enter the account number" },
    { id: "b3", label: "Read the outstanding amount" },
    { id: "b4", label: "Pay ₹1,240" },
    { id: "b5", label: "Check the receipt number" },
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
  send({ type: "step.verify", id: "b3", ok: true, evidence: "page says ₹1,240 · due 18 Dec" });

  const decision = await ctx.awaitGate({ ...billGate, expiresAt: new Date(Date.now() + 60000).toISOString() });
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
  send({ type: "step.verify", id: "b4", ok: true, evidence: "₹1,240 paid · UTR 4471 8892" });
  send({ type: "step.start", id: "b5" });
  await ctx.wait(600);
  send({ type: "step.verify", id: "b5", ok: true, evidence: "receipt BESCOM-2291-7741" });
  send({ type: "phase", phase: "speaking" });
  send({ type: "speech.start" });
  await ctx.wait(1800);
  send({ type: "speech.end" });
  send({ type: "done", ok: true, summary: "Paid ₹1,240 to BESCOM. Receipt BESCOM-2291-7741 is saved." });
  send({ type: "phase", phase: "done" });
}

/** The failure path a demo should be able to show on purpose: a step that cannot
 *  be verified, a retry that also fails, and a page that says so instead of
 *  pretending the step worked. */
async function runFailure(send: (e: ServerEvent) => void, ctx: MockContext): Promise<void> {
  const steps = [
    { id: "f1", label: "Open the BESCOM quick pay page" },
    { id: "f2", label: "Enter the account number" },
    { id: "f3", label: "Read the outstanding amount" },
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
    evidence: "page says: account number not found (E-104)",
  });
  send({ type: "step.skip", id: "f3", reason: "blocked by the step above" });
  send({
    type: "error",
    code: "account_not_found",
    message: "BESCOM says that account number does not exist. Check the number on the bill and run it again.",
    recoverable: true,
  });
  send({ type: "phase", phase: "error" });
}

export const scripts: Record<string, Script> = {
  pnr: { name: "pnr", run: runPnr },
  bill: { name: "bill", run: runBill },
  failure: { name: "failure", run: runFailure },
};

/**
 * A microphone that speaks in script. Used when there is no speech recognition
 * to hand (no microphone permission on a borrowed laptop, an offline jury room)
 * and by the screenshot harness, so every listening state is reproducible.
 */
export class MockRecognizer implements Recognizer {
  private partialFn: (text: string) => void = () => {};
  private finalFn: (text: string, meta?: FinalMeta) => void = () => {};
  private levelFn: (level: number) => void = () => {};
  private errorFn: (code: RecognizerError, message: string) => void = () => {};
  private endFn: () => void = () => {};
  private timers: number[] = [];
  private running = false;

  constructor(
    private readonly words: string[],
    private readonly final: string,
    private readonly meta?: FinalMeta,
  ) {}

  onPartial(fn: (text: string) => void): void {
    this.partialFn = fn;
  }
  onFinal(fn: (text: string, meta?: FinalMeta) => void): void {
    this.finalFn = fn;
  }
  onLevel(fn: (level: number) => void): void {
    this.levelFn = fn;
  }
  onError(fn: (code: RecognizerError, message: string) => void): void {
    this.errorFn = fn;
  }
  onEnd(fn: () => void): void {
    this.endFn = fn;
  }

  start(): void {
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
      }, doneAt),
    );
  }

  stop(): void {
    this.running = false;
    this.timers.forEach((timer) => window.clearTimeout(timer));
    this.timers = [];
    this.levelFn(0);
    this.endFn();
  }
}

/** Real speech in the browser tab. Chrome and Safari both support it; Firefox
 *  does not, and the page says so plainly instead of pretending. */
export class WebSpeechRecognizer implements Recognizer {
  private recognition: SpeechRecognition | null = null;
  private partialFn: (text: string) => void = () => {};
  private finalFn: (text: string, meta?: FinalMeta) => void = () => {};
  private errorFn: (code: RecognizerError, message: string) => void = () => {};
  private endFn: () => void = () => {};
  private silence: number | null = null;
  private sawResult = false;

  static get supported(): boolean {
    const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }

  private build(): SpeechRecognition {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognition;
      webkitSpeechRecognition?: new () => SpeechRecognition;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) throw new Error("no speech recognition in this browser");
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-IN";
    return recognition;
  }

  onPartial(fn: (text: string) => void): void {
    this.partialFn = fn;
  }
  onFinal(fn: (text: string, meta?: FinalMeta) => void): void {
    this.finalFn = fn;
  }
  onLevel(): void {
    /* the browser gives no loudness here; the meter falls back to a soft pulse */
  }
  onError(fn: (code: RecognizerError, message: string) => void): void {
    this.errorFn = fn;
  }
  onEnd(fn: () => void): void {
    this.endFn = fn;
  }

  start(): void {
    this.sawResult = false;
    let recognition: SpeechRecognition;
    try {
      recognition = this.build();
    } catch {
      this.errorFn("unsupported", "This browser has no speech recognition.");
      return;
    }
    this.recognition = recognition;
    let interim = "";

    recognition.onresult = (event: SpeechRecognitionEvent) => {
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

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      const map: Record<string, RecognizerError> = {
        "not-allowed": "denied",
        "service-not-allowed": "denied",
        "no-speech": "no-speech",
        network: "network",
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

  stop(): void {
    if (this.silence !== null) window.clearTimeout(this.silence);
    try {
      this.recognition?.stop();
    } catch {
      /* already stopped */
    }
  }
}

export const sleepMs = sleep;
