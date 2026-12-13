/**
 * The engine side of the page contract (web/CONTRACT-NEEDED.md).
 *
 * The engine's own events are internal and small. This translates them into the
 * frames the page renders, and it is the only place that knows the wire format.
 * Step ids are derived from the step label, so a repeated label is a retry of
 * the same row rather than a second row.
 */
import { randomUUID } from "node:crypto";
import type { Event } from "./types.js";

export type Send = (frame: unknown) => void;

/** The steps each built-in task runs, in order, matching what the adapters emit. */
const STEP_LABELS: Record<string, string[]> = {
  pnr: ["Reading the PNR", "Opening the PNR page", "Typing the PNR", "Checking the status", "Got the answer"],
  train: ["Checking the live train status"],
  bill: [
    "Opening the bill page",
    "Typing the account number",
    "Got the bill",
    "Typing the amount",
    "You said yes. Sending the payment",
    "Payment done",
  ],
};

export class Protocol {
  private ids = new Map<string, string>();
  private counter = 0;
  private taskId = "";
  private gateId: string | null = null;

  constructor(private readonly send: Send) {}

  hello(): void {
    this.send({ type: "hello", sessionId: randomUUID(), engine: "karo-local" });
  }

  beginTask(text: string): void {
    this.taskId = `task-${++this.counter}`;
    this.ids.clear();
    this.send({ type: "phase", phase: "thinking" });
    this.send({ type: "phase", phase: "acting", note: text.slice(0, 60) });
  }

  private idFor(label: string): string {
    const existing = this.ids.get(label);
    if (existing) return existing;
    const id = `s${this.ids.size + 1}`;
    this.ids.set(label, id);
    return id;
  }

  plan(intent: string, steps: string[]): void {
    this.send({
      type: "plan",
      taskId: this.taskId,
      steps: steps.map((label) => ({ id: this.idFor(label), label })),
    });
  }

  /** Gate id the page will answer with, so the socket handler can match it. */
  get openGate(): string | null {
    return this.gateId;
  }

  emit(event: Event): void {
    switch (event.type) {
      case "heard":
        return;
      case "step": {
        // A row is born on step.start and nothing else. A verify that arrives
        // without a start would create an orphan row with no label, which reads
        // as a bug on screen.
        if (event.status !== "start" && !this.ids.has(event.label)) return;
        const id = this.idFor(event.label);
        const discovered = (event as { discovered?: boolean }).discovered;
        if (event.status === "start") {
          this.send({ type: "step.start", id, label: event.label, detail: event.detail, ...(discovered ? { discovered: true } : {}) });
          return;
        }
        if (event.status === "done") {
          this.send({ type: "step.verify", id, ok: true, evidence: event.detail ?? event.label, ...(discovered ? { discovered: true } : {}) });
          return;
        }
        if (event.status === "warn") {
          this.send({ type: "step.skip", id, reason: event.detail ?? event.label });
          return;
        }
        this.send({ type: "step.verify", id, ok: false, evidence: event.detail ?? event.label, ...(discovered ? { discovered: true } : {}) });
        return;
      }
      case "speak":
        this.send({ type: "phase", phase: "speaking" });
        this.send({ type: "speech.start", text: event.text });
        return;
      case "confirm_request": {
        this.gateId = `gate-${this.taskId}-${++this.counter}`;
        const money = typeof event.amount === "number";
        this.send({
          type: "gate.open",
          gate: {
            id: this.gateId,
            title: "Your confirmation",
            amount: money ? { value: event.amount, currency: "INR" } : undefined,
            facts: [
              { label: "What happens", value: event.summary },
              { label: "Where", value: event.account ? `Account ${event.account}` : "This tab" },
              { label: "After this", value: money ? "This can't be undone" : "I carry on" },
            ],
            confirmLabel: money ? `Yes, pay ₹${event.amount}` : "Yes, do it",
            cancelLabel: "No, stop",
            irreversible: money,
          },
        });
        return;
      }
      case "result":
        this.send({ type: "phase", phase: event.ok ? "done" : "idle" });
        this.send({ type: "done", ok: event.ok, summary: event.summary });
        return;
      case "error":
        this.send({
          type: "error",
          code: "task_failed",
          message: event.recovery ? `${event.message} ${event.recovery}` : event.message,
          recoverable: true,
        });
        return;
      case "plan": {
        // Only the built-in tasks have a known step list. For anything else the
        // steps are discovered while running, so a plan frame would put a wrong
        // total on screen ("2 verified of 1").
        const labels = STEP_LABELS[event.plan.intent] ?? [];
        if (labels.length === 0) return;
        this.plan(event.plan.intent, labels);
        return;
      }
    }
  }

  gateClosed(decision: string): void {
    if (!this.gateId) return;
    this.send({ type: "gate.close", id: this.gateId, decision });
    this.gateId = null;
  }
}
