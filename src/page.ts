/**
 * The page seam.
 *
 * The adapters talk to this interface, not to Playwright. That is what lets the
 * same task library drive either a Playwright-controlled Chrome or a browser
 * that is already open on the person's desk, through whatever transport that
 * browser exposes. Swapping the driver is a one-line change in the agent.
 */
export interface RemotePage {
  goto(url: string, timeoutMs?: number): Promise<void>;
  fill(selector: string, value: string): Promise<void>;
  click(selector: string): Promise<void>;
  /** Text of the first node matching the selector, trimmed. Empty when absent. */
  text(selector: string): Promise<string>;
  exists(selector: string): Promise<boolean>;
  /** The whole page's visible text. Every adapter's extraction starts here. */
  bodyText(): Promise<string>;
  waitForSelector(selector: string, timeoutMs: number): Promise<boolean>;
  /** Wait until the page text matches this regular expression source. */
  waitForBodyText(pattern: string, timeoutMs: number): Promise<boolean>;
  /** Run one expression in the page. Kept to single expressions on purpose. */
  evaluate<T>(expression: string): Promise<T>;
  /** A key press on whatever has focus. */
  press(key: string): Promise<void>;
  /** Poll an expression until it is truthy. */
  waitForEval(expression: string, timeoutMs: number): Promise<boolean>;
  wait(ms: number): Promise<void>;
  currentUrl(): Promise<string>;
}

import type { Page } from "playwright-core";

/** The default driver: a Playwright page in a Chrome window we launched. */
export class PlaywrightPage implements RemotePage {
  constructor(private readonly page: Page) {}

  get raw(): Page {
    return this.page;
  }

  async goto(url: string, timeoutMs = 30_000): Promise<void> {
    await this.page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  }

  async fill(selector: string, value: string): Promise<void> {
    await this.page.fill(selector, value, { timeout: 10_000 });
  }

  async click(selector: string): Promise<void> {
    await this.page.click(selector, { timeout: 10_000 });
  }

  async text(selector: string): Promise<string> {
    return ((await this.page.textContent(selector, { timeout: 5_000 })) ?? "").trim();
  }

  async exists(selector: string): Promise<boolean> {
    return (await this.page.$(selector)) !== null;
  }

  async bodyText(): Promise<string> {
    return this.page.evaluate(() => document.body.innerText);
  }

  async waitForSelector(selector: string, timeoutMs: number): Promise<boolean> {
    try {
      await this.page.waitForSelector(selector, { timeout: timeoutMs });
      return true;
    } catch {
      return false;
    }
  }

  async waitForBodyText(pattern: string, timeoutMs: number): Promise<boolean> {
    try {
      await this.page.waitForFunction(
        (src) => new RegExp(src, "i").test(document.body.innerText),
        pattern,
        { timeout: timeoutMs, polling: 400 },
      );
      return true;
    } catch {
      return false;
    }
  }

  async evaluate<T>(expression: string): Promise<T> {
    return this.page.evaluate(expression) as Promise<T>;
  }

  async press(key: string): Promise<void> {
    await this.page.keyboard.press(key);
  }

  async waitForEval(expression: string, timeoutMs: number): Promise<boolean> {
    try {
      await this.page.waitForFunction(expression, undefined, { timeout: timeoutMs, polling: 400 });
      return true;
    } catch {
      return false;
    }
  }

  async wait(ms: number): Promise<void> {
    await this.page.waitForTimeout(ms);
  }

  async currentUrl(): Promise<string> {
    return this.page.url();
  }
}
