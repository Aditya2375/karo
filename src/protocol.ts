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
  pnr: ["PNR padh raha hoon", "Indian Railways PNR page khol raha hoon", "PNR likh raha hoon", "Status check kar raha hoon", "Jawab mil gaya"],
  train: ["Train ka live status", "Train ka live status", "Jawab mil gaya"],
  bill: ["BESCOM ka bill page khol raha hoon", "Account daal raha hoon", "Bill mil gaya", "Amount daal raha hoon", "Confirm", "Payment"],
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
            title: event.summary,
            amount: money ? { value: event.amount, currency: "INR" } : undefined,
            facts: [
              { label: "Where", value: event.account ? `Account ${event.account}` : "This browser window" },
              { label: "Amount", value: money ? `₹${event.amount}` : "no money" },
              { label: "After this", value: money ? "Money leaves. It cannot be undone." : "The agent continues with your answer." },
            ],
            confirmLabel: money ? "Haan, pay karo" : "Haan, sahi hai",
            cancelLabel: "Nahi, ruko",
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
        const labels = STEP_LABELS[event.plan.intent] ?? [];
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
