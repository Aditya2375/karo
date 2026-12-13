import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

export interface BrowserOptions {
  headless: boolean;
}

/**
 * One real Chrome window, kept open between tasks so the demo never waits for
 * a cold start. Judges watch this window, so it is headed by default.
 */
export class BrowserBox {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;

  constructor(private readonly options: BrowserOptions) {}

  async page(): Promise<Page> {
    if (!this.browser || !this.browser.isConnected()) {
      const executablePath = process.env.KARO_CHROME_PATH || undefined;
      this.browser = await chromium.launch({
        headless: this.options.headless,
        channel: executablePath ? undefined : "chrome",
        executablePath,
        args: ["--start-maximized"],
        timeout: 30_000,
      });
      this.context = await this.browser.newContext({
        viewport: this.options.headless ? { width: 1280, height: 900 } : null,
        locale: "en-IN",
        timezoneId: "Asia/Kolkata",
      });
    }
    const pages = this.context!.pages();
    const page = pages[0] ?? (await this.context!.newPage());
    return page;
  }

  async close(): Promise<void> {
    await this.browser?.close().catch(() => {});
    this.browser = null;
    this.context = null;
  }
}
