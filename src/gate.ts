import { randomUUID } from "node:crypto";
import { interpretAnswer } from "./parse.js";
import * as tokens from "./tokens.js";

export type Decision = "yes" | "no" | "timeout";

/**
 * The confirm gate. It is the only thing that can unlock an irreversible step.
 *
 * Three rules, all of them tested:
 *  1. Nothing but an explicit yes resolves it. Unclear speech keeps it waiting.
 *  2. A timeout is a no. Silence never submits.
 *  3. Every yes mints a single-use token. The local bill service refuses a
 *     payment without one, so the gate is enforced server side and not only
 *     in the page that draws the button.
 */
export class ConfirmGate {
  private pending: {
    resolve: (d: Decision) => void;
    timer: NodeJS.Timeout;
    summary: string;
  } | null = null;
  ask(summary: string, timeoutMs = 120_000): Promise<Decision> {
    this.cancel();
    return new Promise<Decision>((resolve) => {
      const timer = setTimeout(() => {
        this.pending = null;
        resolve("timeout");
      }, timeoutMs);
      this.pending = { resolve, timer, summary };
    });
  }

  get waiting(): boolean {
    return this.pending !== null;
  }

  /** Returns true when the reply was consumed by the gate. */
  answer(raw: string): boolean {
    if (!this.pending) return false;
    const decision = interpretAnswer(raw);
    if (decision === "unclear") return false;
    const { resolve, timer } = this.pending;
    this.pending = null;
    clearTimeout(timer);
    resolve(decision);
    return true;
  }

  /** Explicit click on the page: yes or no. */
  click(decision: "yes" | "no"): boolean {
    if (!this.pending) return false;
    const { resolve, timer } = this.pending;
    this.pending = null;
    clearTimeout(timer);
    resolve(decision);
    return true;
  }

  /** Called by the adapter only after a yes came back from the gate. */
  mintToken(): string {
    const token = randomUUID();
    tokens.mint(token);
    return token;
  }

  /** Single use: a token is spent the moment a payment is attempted with it. */
  spendToken(token: string | undefined): boolean {
    return tokens.spend(token);
  }

  cancel(): void {
    if (!this.pending) return;
    const { resolve, timer } = this.pending;
    this.pending = null;
    clearTimeout(timer);
    resolve("no");
  }
}
