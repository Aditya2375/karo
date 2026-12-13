import type { Page } from "playwright-core";

/**
 * What the planner is allowed to see. One page, reduced to the things a person
 * would use to find their way around it: the address, the title, the headings,
 * the interactive elements with their accessible names, and the readable text.
 *
 * The accessibility tree is the primary source. It is the same tree a screen
 * reader uses, it survives most markup churn, and it does not contain the
 * decorative soup that makes a raw DOM useless to a planner.
 */
export interface Snapshot {
  url: string;
  title: string;
  aria: string;
  text: string;
  headings: string[];
}

const ARIA_LIMIT = 7000;
const TEXT_LIMIT = 4000;

export async function snapshot(page: Page, limits = { aria: ARIA_LIMIT, text: TEXT_LIMIT }): Promise<Snapshot> {
  const url = page.url();
  const title = (await page.title().catch(() => "")) || "";
  const aria = await page
    .locator("body")
    .ariaSnapshot({ timeout: 8000 })
    .catch(() => "");
  const text = await page
    .evaluate(() => (document.body?.innerText ?? "").replace(/\n{3,}/g, "\n\n"))
    .catch(() => "");
  const headings = await page
    .evaluate(() =>
      [...document.querySelectorAll("h1,h2,h3")]
        .map((h) => (h.textContent ?? "").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(0, 25),
    )
    .catch(() => [] as string[]);
  return {
    url,
    title,
    aria: aria.slice(0, limits.aria),
    text: text.slice(0, limits.text),
    headings,
  };
}

/** Normalised page text, for every containment check in this module. */
export function flat(text: string): string {
  return text.replace(/\s+/g, " ").replace(/[\u00a0\u2007\u202f]/g, " ").trim();
}

export async function pageText(page: Page): Promise<string> {
  const text = await page.evaluate(() => (document.body?.innerText ?? "")).catch(() => "");
  return flat(text);
}
