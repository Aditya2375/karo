/**
 * A page that lives in the person's own Chrome.
 *
 * The engine sends `step.exec` frames over the socket and the extension acts on
 * the tab it is attached to. Everything the adapters need is one of nine calls,
 * and each one maps to a single action. A failed action throws, so the adapters'
 * existing catch and "not found" paths behave exactly as they do with Playwright.
 */
import type { RemotePage } from "./page.js";

interface Reply {
  id?: string;
  ok?: boolean;
  value?: unknown;
  error?: string;
  evidence?: string;
}

type Send = (frame: unknown) => void;

export class SocketRemotePage implements RemotePage {
  private pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private counter = 0;

  constructor(private readonly send: Send) {}

  /** Called by the socket handler for every `step.result`. */
  resolve(reply: Reply): void {
    if (!reply.id) return;
    const waiting = this.pending.get(reply.id);
    if (!waiting) return;
    this.pending.delete(reply.id);
    clearTimeout(waiting.timer);
    if (reply.ok) waiting.resolve(reply.value);
    else waiting.reject(new Error(reply.error ?? "step failed"));
  }

  /** Anything still waiting when the tab goes away fails rather than hangs. */
  rejectAll(reason = "tab closed"): void {
    for (const [, waiting] of this.pending) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error(reason));
    }
    this.pending.clear();
  }

  private exec<T>(action: string, args: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
    const id = `x${++this.counter}`;
    const timeout = timeoutMs ?? 20_000;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${action} timed out after ${timeout}ms`));
      }, timeout + 2_000);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.send({ type: "step.exec", id, action, args, timeout });
    });
  }

  async goto(url: string, timeoutMs = 30_000): Promise<void> {
    await this.exec("goto", { url }, timeoutMs);
  }

  async fill(selector: string, value: string): Promise<void> {
    await this.exec("fill", { selector, value });
  }

  async click(selector: string): Promise<void> {
    await this.exec("click", { selector });
  }

  async text(selector: string): Promise<string> {
    const value = await this.exec<unknown>("text", selector ? { selector } : {});
    return typeof value === "string" ? value.trim() : "";
  }

  async exists(selector: string): Promise<boolean> {
    try {
      const value = await this.exec<{ found?: boolean }>("find", { selector });
      return Boolean(value?.found);
    } catch {
      return false;
    }
  }

  async bodyText(): Promise<string> {
    return this.text("");
  }

  async waitForSelector(selector: string, timeoutMs: number): Promise<boolean> {
    try {
      await this.exec("waitForSelector", { selector }, timeoutMs);
      return true;
    } catch {
      return false;
    }
  }

  async waitForBodyText(pattern: string, timeoutMs: number): Promise<boolean> {
    try {
      await this.exec("waitForText", { pattern }, timeoutMs);
      return true;
    } catch {
      return false;
    }
  }

  async evaluate<T>(expression: string): Promise<T> {
    return this.exec<T>("eval", { expr: expression });
  }

  async press(key: string): Promise<void> {
    await this.exec("press", { key });
  }

  async waitForEval(expression: string, timeoutMs: number): Promise<boolean> {
    try {
      await this.exec("waitForEval", { expr: expression }, timeoutMs);
      return true;
    } catch {
      return false;
    }
  }

  async wait(ms: number): Promise<void> {
    await this.exec("sleep", { ms }, ms + 5_000);
  }

  async currentUrl(): Promise<string> {
    try {
      const value = await this.exec<{ url?: string }>("url");
      return value?.url ?? "";
    } catch {
      return "";
    }
  }
}
