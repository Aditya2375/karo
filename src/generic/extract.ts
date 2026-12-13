import type { Page } from "playwright-core";

/**
 * Pulling the answer out of a page, without asking a model a second time.
 *
 * One model call decides the plan. Extraction after that is deterministic and
 * narrow, and whatever comes out is then checked against the page's own text
 * before it is allowed to become a result. So a wrong heuristic produces a
 * failure, never an invented answer.
 */

const JUNK = /^(home|menu|search|sign in|log in|login|subscribe|share|advertisement|skip to|follow us|©|all rights reserved|cookie)/i;

function clean(text: string): string {
  return text
    // Citation markers are not speech. "system.[b] As of 2024" reads badly.
    .replace(/\[\s*[a-z0-9]{1,3}\s*\]/gi, "")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0 && !JUNK.test(line))
    .join("\n")
    .trim();
}

function firstSentence(text: string): string {
  const flat = text.replace(/\[\s*[a-z0-9]{1,3}\s*\]/gi, "").replace(/\s+/g, " ").trim();
  const match = flat.match(/^(.{20,320}?[.!?])(\s|$)/);
  return (match?.[1] ?? flat.slice(0, 240)).trim();
}

export interface Extracted {
  text: string;
  /** Which rule produced it, printed in the step log so the source is visible. */
  from: string;
  /**
   * The text to look for on the page when grounding the answer. Usually the same
   * as `text`. It differs when the answer is a label the page keeps in an
   * attribute: a card whose title is cropped by CSS shows "A Light in the ..."
   * and the answer is the full title, so the crop is what has to be on the page.
   */
  evidence?: string;
}

export async function extractAnswer(page: Page, want: string, selector?: string): Promise<Extracted> {
  const ask = want.toLowerCase();

  if (selector) {
    const text = await page
      .locator(selector)
      .first()
      .innerText({ timeout: 4000 })
      .then((t) => clean(t))
      .catch(() => "");
    if (text) return { text: text.slice(0, 400), from: `selector ${selector}` };
  }

  // Main content first: a page's article or main landmark, else the body.
  // Everything inside this evaluate is inline. A named helper function in here
  // is wrapped by the bundler for name keeping, and that wrapper does not exist
  // in the page's own context, so it throws.
  const main = await page
    .evaluate(() => {
      const root: HTMLElement =
        document.querySelector<HTMLElement>("article") ??
        document.querySelector<HTMLElement>("main") ??
        document.querySelector<HTMLElement>('[role="main"]') ??
        document.body;
      const hidden = "figure, figcaption, [role='figure'], aside, nav, footer, header";
      const prose = [...root.querySelectorAll("p")]
        .filter((el) => !el.closest(hidden))
        .map((el) => ((el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim())
        .filter((t) => t.length > 40);
      const blocks = [...root.querySelectorAll("li, dd, td, blockquote")]
        .filter((el) => !el.closest(hidden))
        .map((el) => ((el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim())
        .filter((t) => t.length > 40);
      return { text: root.innerText ?? "", full: document.body.innerText ?? "", paragraphs: prose.length >= 2 ? prose : prose.concat(blocks) };
    })
    .catch(() => ({ text: "", full: "", paragraphs: [] as string[] }));

  const body = clean(main.text);
  // Line-shaped questions (a status, a price, a date) are answered from the
  // whole page, because the line that matters is often outside the landmark.
  const whole = clean(main.full);
  const paragraphs = main.paragraphs;

  if (/first sentence|pehla sentence|pehla vakya|pehli line|first line|starting line|lead paragraph|shuruaat/.test(ask)) {
    const source = paragraphs[0] ?? body;
    return { text: firstSentence(source), from: "first paragraph" };
  }

  if (/title|heading|headline|naam|name of|kya naam/.test(ask)) {
    // "first" / "top" / "latest" means the first item in the content, not the
    // page's own heading. A list page's h1 is the list's name ("All products"),
    // and calling that the answer is the classic plausible-but-wrong result.
    if (/first|top |top$|latest|newest|pehla|pehli|sabse/.test(ask)) {
      const item = await page
        .evaluate(() => {
          const landmark =
            document.querySelector<HTMLElement>("main") ??
            document.querySelector<HTMLElement>("article") ??
            document.querySelector<HTMLElement>('[role="main"]');
          const root: HTMLElement = landmark ?? document.body;
          const skip = "nav, header, footer, aside, [role='navigation']";
          const candidates = [
            ...root.querySelectorAll("h2 a, h3 a, h4 a, article h2, article h3"),
            ...(landmark ? [...landmark.querySelectorAll("a[href]")] : [...document.body.querySelectorAll("a[href]")]),
          ];
          const pageTitle = (document.title || "").replace(/\s+/g, " ").trim().toLowerCase();
          for (const el of candidates) {
            if (el.closest(skip)) continue;
            const href = el.getAttribute("href") ?? "";
            if (!href || href === "/" || href.startsWith("#") || href.startsWith("javascript:")) continue;
            // A card whose title is cut off by CSS keeps the full text in its
            // own title attribute. Read the label, not the crop.
            const label = (el.getAttribute("title") ?? el.getAttribute("aria-label") ?? "").replace(/\s+/g, " ").trim();
            const text = ((el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim();
            const pick = label.length >= 8 ? label : text;
            if (pick.length < 15 || pick.length > 170) continue;
            if (pick.toLowerCase() === pageTitle) continue;
            return { label: pick, seen: text };
          }
          return null;
        })
        .catch(() => null);
      if (item) return { text: item.label.slice(0, 240), from: "first item in the content", evidence: item.seen.slice(0, 240) };
    }
    const heading = await page
      .evaluate(() => {
        const pageTitle = (document.title || "").replace(/\s+/g, " ").trim();
        const h1 = document.querySelector("h1");
        const text = ((h1 as HTMLElement | null)?.innerText ?? "").replace(/\s+/g, " ").trim();
        // A breadcrumb ("Computer Science > Computation and Language") is not a
        // title. Fall back to the document title with a leading [id] removed.
        const breadcrumb = /[>»|]|\//.test(text) || text.length < 6;
        if (text && !breadcrumb) return text;
        return pageTitle.replace(/^\[[^\]]{1,30}\]\s*/, "");
      })
      .catch(() => "");
    if (heading) return { text: heading.slice(0, 240), from: "page heading" };
  }

  if (/status|running|kahan|late|delay|platform|seat/.test(ask)) {
    const lines = whole.split("\n");
    // Strong status shapes first. "Train Running Status" is a menu item, and a
    // menu item is not a status.
    const line =
      lines.find((l) => /(yet to start|has reached|reached |departed|running late|late by \d|on time|platform no|platform:)/i.test(l)) ??
      lines.find((l) => /(cnf|wl\/\d|rac\d|chart prepared|chart not prepared)/i.test(l)) ??
      lines.find((l) => /(running|status)/i.test(l) && l.length > 25);
    if (line) return { text: line.slice(0, 240), from: "status line" };
  }

  if (/price|amount|kitna|rupees|₹|cost|fare/.test(ask)) {
    const line = whole.split("\n").find((l) => /(₹|rs\.?\s?\d|inr)/i.test(l));
    if (line) return { text: line.slice(0, 240), from: "price line" };
  }

  if (/description|about|summary/.test(ask)) {
    const meta = await page
      .evaluate(() => {
        const og = document.querySelector<HTMLMetaElement>('meta[property="og:description"]');
        const plain = document.querySelector<HTMLMetaElement>('meta[name="description"]');
        return og?.content || plain?.content || "";
      })
      .catch(() => "");
    if (meta && meta.length > 10) return { text: firstSentence(meta), from: "meta description" };
  }

  if (/description|about|summary|what is|kya hai|batao/.test(ask)) {
    const source = paragraphs[0] ?? body;
    return { text: firstSentence(source), from: "description paragraph" };
  }

  if (/date|time|when|kab|deadline/.test(ask)) {
    const line = whole.split("\n").find((l) => /\b\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*|\d{1,2}:\d{2}/i.test(l));
    if (line) return { text: line.slice(0, 240), from: "date line" };
  }

  const source = paragraphs[0] ?? body;
  return { text: firstSentence(source), from: "first paragraph" };
}
