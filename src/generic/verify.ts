import type { Page } from "playwright-core";
import { flat, pageText } from "./snapshot.js";
import type { Expect } from "./types.js";

/**
 * Post-conditions. Every one of these reads the page as it is right now, after
 * the action, and returns the evidence it used. A step that cannot be checked
 * is a failed step: there is no "probably worked" branch anywhere in this file.
 */
export interface Verdict {
  ok: boolean;
  evidence: string;
}

const MATCH = (pattern: string, text: string): boolean => {
  try {
    return new RegExp(pattern, "i").test(text);
  } catch {
    return text.toLowerCase().includes(pattern.toLowerCase());
  }
};

export async function check(page: Page, expect: Expect, answer?: string): Promise<Verdict> {
  switch (expect.kind) {
    case "urlMatches": {
      const url = page.url();
      const ok = MATCH(expect.value, url);
      return { ok, evidence: `address ${ok ? "match" : "nahi match"}: ${url.slice(0, 120)}` };
    }
    case "titleMatches": {
      const title = (await page.title().catch(() => "")) || "";
      const ok = MATCH(expect.value, title);
      return { ok, evidence: `title ${ok ? "match" : "nahi match"}: ${title.slice(0, 120)}` };
    }
    case "textPresent": {
      const text = await pageText(page);
      const ok = text.toLowerCase().includes(flat(expect.value).toLowerCase());
      return { ok, evidence: ok ? `found on the page: "${expect.value.slice(0, 80)}"` : `not on the page: "${expect.value.slice(0, 80)}"` };
    }
    case "countAtLeast": {
      const count = await page.locator(expect.value).count().catch(() => 0);
      const min = expect.min ?? 1;
      return { ok: count >= min, evidence: `${count} elements, ${min} needed` };
    }
    case "rolePresent": {
      const aria = await page
        .locator("body")
        .ariaSnapshot({ timeout: 6000 })
        .catch(() => "");
      const ok = MATCH(expect.value, aria);
      return { ok, evidence: ok ? `found in the accessibility tree: ${expect.value}` : `not in the accessibility tree: ${expect.value}` };
    }
    case "answerGrounded": {
      // The answer is only an answer if the page says it. This is the check that
      // stops the mode from ever reading back something it inferred.
      const text = await pageText(page);
      const needle = flat(answer ?? expect.value);
      const ok = needle.length > 0 && text.toLowerCase().includes(needle.toLowerCase());
      return { ok, evidence: ok ? `the answer is on the page (${needle.length} chars)` : `the answer is not on the page` };
    }
    case "textLongerThan": {
      // "The page has rendered something" without naming a tag. A news list has
      // no <p> and no <main>, so a tag-based settle check would wait forever on
      // a page that is plainly ready.
      const text = await pageText(page);
      const min = expect.min ?? 200;
      return { ok: text.length >= min, evidence: `${text.length} chars on the page, ${min} needed` };
    }
    default: {
      return { ok: false, evidence: "unknown check" };
    }
  }
}
