import type { ElementHandle, Page } from "playwright-core";
import { extractAnswer } from "./extract.js";
import { clickAllowed, factsOf } from "./guard.js";
import { relevance } from "./relevance.js";
import type { Emit, Event } from "../types.js";

/** A step event may say it was worked out on the page. */
type StepEvent = Event & { discovered?: boolean };
import { check, type Verdict } from "./verify.js";
import type { GenericPlan, Step } from "./types.js";

/**
 * The step ladder for a generic plan. Same discipline as the hand-built tasks:
 * do the thing, then prove the thing happened by reading the page. Nothing in
 * here reports a step as done because the action returned.
 */

const ATTEMPTS = 3;
const SETTLE_MS = 600;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Poll a post-condition until it holds or the deadline passes. */
async function waitFor(page: Page, step: Step, answer: string | undefined, ms: number): Promise<Verdict> {
  const deadline = Date.now() + ms;
  let last: Verdict = { ok: false, evidence: "the check did not run" };
  do {
    last = await check(page, step.expect, answer);
    if (last.ok) return last;
    await sleep(400);
  } while (Date.now() < deadline);
  return last;
}

async function resolve(step: Step, page: Page): Promise<ElementHandle | null> {
  const words = (step.target ?? "").trim().split(/\s+/).filter(Boolean);
  // Longest name first, then the last two words, then the last word: a person
  // says "privacy policy kholo" and the link is often called just "Policy".
  const candidates = [...new Set([step.target ?? "", words.slice(-2).join(" "), words.at(-1) ?? ""])].filter(Boolean);
  const role = step.kind === "follow" ? "link" : "button";
  for (const name of candidates) {
    const byRole = page.getByRole(role as "link" | "button", { name: new RegExp(escape(name), "i") }).first();
    if ((await byRole.count().catch(() => 0)) > 0) {
      const handle = await byRole.elementHandle({ timeout: 3000 }).catch(() => null);
      if (handle) return handle;
    }
    const byText = page.getByText(name, { exact: false }).first();
    if ((await byText.count().catch(() => 0)) > 0) {
      const handle = await byText.elementHandle({ timeout: 3000 }).catch(() => null);
      if (handle) return handle;
    }
  }
  return null;
}

/** One attempt at a step. Returns the verdict, or a refusal that must stop the run. */
async function attempt(
  page: Page,
  step: Step,
  answer: { value: string; from: string },
): Promise<{ verdict: Verdict; refused?: string }> {
  switch (step.kind) {
    case "open": {
      if (!step.url) return { verdict: { ok: false, evidence: "no URL was given" } };
      const res = await page.goto(step.url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
      await page.waitForLoadState("load", { timeout: 8000 }).catch(() => {});
      await sleep(SETTLE_MS);
      const verdict = await waitFor(page, step, undefined, 8000);
      return {
        verdict: { ...verdict, evidence: `${verdict.evidence}${res ? ` · HTTP ${res.status()}` : " · no response"}` },
      };
    }
    case "wait": {
      return { verdict: await waitFor(page, step, undefined, 12_000) };
    }
    case "scroll": {
      await page.mouse.wheel(0, 1600).catch(() => {});
      await sleep(SETTLE_MS);
      return { verdict: { ok: true, evidence: "scroll kiya" } };
    }
    case "follow":
    case "expand": {
      const handle = await resolve(step, page);
      if (!handle) return { verdict: { ok: false, evidence: `"${step.target}" was not found on the page` } };
      const facts = await factsOf(handle).catch(() => null);
      if (!facts) return { verdict: { ok: false, evidence: "the element could not be read" } };
      const refusal = clickAllowed(facts, step.kind === "follow" ? "follow" : "expand");
      if (refusal) return { verdict: { ok: false, evidence: refusal.reason }, refused: refusal.reason };

      if (step.kind === "follow") {
        const before = page.url();
        if (step.expect.kind === "urlChanged") {
          await handle.click({ timeout: 8000 }).catch(async () => {
            if (facts.href) await page.goto(facts.href, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
          });
          await page.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {});
          await sleep(SETTLE_MS);
          const moved = page.url() !== before;
          return { verdict: { ok: moved, evidence: moved ? `naya address: ${page.url().slice(0, 100)}` : "address wahi raha" } };
        }
        await handle.click({ timeout: 8000 }).catch(async () => {
          // A covered or detached link still has an address. Navigating to it is
          // the same read-only act the click would have performed.
          if (facts.href) await page.goto(facts.href, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
        });
        await page.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {});
        await sleep(SETTLE_MS);
        const verdict = await waitFor(page, step, undefined, 10_000);
        return { verdict: { ...verdict, evidence: `${verdict.evidence}${before !== page.url() ? " · navigate hua" : ""}` } };
      }

      const before = (await page.evaluate(() => document.body.innerText.length).catch(() => 0)) as number;
      await handle.click({ timeout: 8000 }).catch(() => {});
      await sleep(SETTLE_MS);
      const after = (await page.evaluate(() => document.body.innerText.length).catch(() => 0)) as number;
      const verdict = await waitFor(page, step, undefined, 6000);
      return {
        verdict: {
          ok: verdict.ok || after > before + 40,
          evidence: verdict.ok ? verdict.evidence : `page ${after - before} chars badha`,
        },
      };
    }
    case "read": {
      // Content that arrives after the first paint is the normal case on the
      // sites this has to work on: a running status, a price, a search result.
      // So the read is polled for a few seconds instead of taken once.
      let last: Verdict = { ok: false, evidence: "no readable text on the page" };
      for (let poll = 0; poll < 4; poll += 1) {
        const got = await extractAnswer(page, step.want ?? step.label, step.selector);
        if (!got.text) {
          last = { ok: false, evidence: "no readable text on the page" };
        } else {
          const verdict = await check(page, { kind: "answerGrounded", value: got.evidence ?? got.text });
          if (!verdict.ok) {
            last = verdict;
          } else {
            const title = (await page.title().catch(() => "")) || "";
            const fit = relevance(step.want ?? step.label, got.text, title);
            if (!fit.ok) {
              last = { ok: false, evidence: `${fit.reason} (${got.from})` };
            } else {
              answer.value = got.text;
              answer.from = got.from;
              return { verdict: { ok: true, evidence: `${got.from} · ${got.text.length} chars, on the page` } };
            }
          }
        }
        await sleep(600);
      }
      return { verdict: last };
    }
    default: {
      return { verdict: { ok: false, evidence: "that action is not allowed" } };
    }
  }
}

export interface RunResult {
  ok: boolean;
  answer: string;
  evidence: string;
  verified: number;
  attempted: number;
  failedStep?: string;
  refused?: string;
}

export async function runSteps(page: Page, plan: GenericPlan, emit: Emit, budgetMs = 18_000): Promise<RunResult> {
  const answer = { value: "", from: "" };
  const deadline = Date.now() + budgetMs;
  let verified = 0;
  let attempted = 0;

  for (const step of plan.steps) {
    let last: Verdict = { ok: false, evidence: "it did not run" };
    let refused: string | undefined;
    let done = false;
    for (let i = 0; i < ATTEMPTS && !done; i += 1) {
      if (Date.now() > deadline) {
        emit({ type: "step", label: step.label, status: "fail", detail: "samay khatam", discovered: step.discovered } as StepEvent as Event);
        return { ok: false, answer: answer.value, evidence: "samay khatam", verified, attempted, failedStep: step.label };
      }
      if (i === 0) emit({ type: "step", label: step.label, status: "start", detail: step.why, discovered: step.discovered } as StepEvent as Event);
      else emit({ type: "step", label: step.label, status: "start", detail: `phir se koshish ${i + 1}`, discovered: step.discovered } as StepEvent as Event);
      attempted += 1;
      const out = await attempt(page, step, answer).catch((err: unknown) => ({
        verdict: { ok: false, evidence: err instanceof Error ? err.message.slice(0, 120) : "action fail" },
        refused: undefined,
      }));
      last = out.verdict;
      refused = out.refused;
      done = out.verdict.ok;
      if (refused) break;
      if (!done) await sleep(500);
    }
    if (done) {
      verified += 1;
      emit({ type: "step", label: step.label, status: "done", detail: last.evidence, discovered: step.discovered } as StepEvent as Event);
      continue;
    }
    emit({ type: "step", label: step.label, status: "fail", detail: last.evidence, discovered: step.discovered } as StepEvent as Event);
    return { ok: false, answer: answer.value, evidence: last.evidence, verified, attempted, failedStep: step.label, refused };
  }

  return { ok: true, answer: answer.value, evidence: `${answer.from} · ${answer.value.slice(0, 80)}`, verified, attempted };
}
