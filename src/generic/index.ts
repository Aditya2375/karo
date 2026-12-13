import type { Page } from "playwright-core";
import type { Emit, Event } from "../types.js";
import { planIsReadOnly } from "./guard.js";
import { runSteps } from "./execute.js";
import { planFromRules, planGeneric, plannerName, urlFrom } from "./planner.js";
import type { GenericOutcome, Step } from "./types.js";

export type { GenericPlan, GenericOutcome, Step } from "./types.js";
export { planGeneric, plannerName, urlFrom } from "./planner.js";
export { looksIrreversible } from "./guard.js";

type StepEvent = Event & { discovered?: boolean };

export interface GenericOptions {
  /** A URL handed over separately by the front end (task.submit target), instead of one spoken in the sentence. */
  url?: string | null;
}

/**
 * The experimental "try any page" mode.
 *
 * Two phases, and the split is the honest part:
 *  - the page is opened first, because the address came from the person;
 *  - the rest of the plan is decided while looking at the real page, so those
 *    steps are marked `discovered`, and the interface can show which steps were
 *    known in advance and which were worked out live.
 *
 * It never types, never submits, never pays, never books, never posts, never
 * sends. The action vocabulary has no way to express any of those.
 */
export async function runGeneric(page: Page, instruction: string, emit: Emit, opts: GenericOptions = {}): Promise<GenericOutcome> {
  const text = instruction.trim();
  const url = opts.url ?? urlFrom(text);
  const site = url ? safeHost(url) : "";

  // Phase zero: refuse before touching anything, when the words ask for a change.
  const refusalPlan = planFromRules(text, url, true);
  if (refusalPlan.refusal) {
    emit({ type: "step", label: "Refused before touching the page", status: "warn", detail: refusalPlan.refusal.reason, discovered: false } as StepEvent as Event);
    emit({
      type: "error",
      message: `I won't do that. ${refusalPlan.refusal.reason}`,
      recovery: "Read-only mode opens pages, navigates and answers. Nothing that changes a page.",
    });
    return { ok: false, summary: `Refused: ${refusalPlan.refusal.reason}`, verified: 0, attempted: 0 };
  }

  if (!url) {
    emit({ type: "step", label: "No address in the instruction", status: "fail", detail: "no address was said", discovered: false } as StepEvent as Event);
    emit({
      type: "error",
      message: "I did not catch which site to open.",
      recovery: "Say the address, like \"open wikipedia.org\".",
    });
    return { ok: false, summary: "No URL in the instruction.", verified: 0, attempted: 0 };
  }

  // Phase one: open the page. This step was known before the page existed.
  const openStep = planFromRules(text, url, false).steps.find((s) => s.kind === "open") as Step;
  const opened = await runSteps(page, { goal: text, site, steps: [openStep], source: "rules" }, emit, 20_000);
  if (!opened.ok) {
    emit({
      type: "error",
      message: `${site} did not load.`,
      recovery: `Check the address. ${opened.evidence}`,
    });
    return { ok: false, summary: `Could not open ${url}: ${opened.evidence}`, verified: 0, attempted: opened.attempted, failedStep: openStep.label };
  }

  // Phase two: plan against the page that is actually there.
  const plan = await planGeneric(page, text, { url, skipOpen: true });
  if (plan.refusal) {
    emit({ type: "step", label: "Refused after reading the page", status: "warn", detail: plan.refusal.reason, discovered: true } as StepEvent as Event);
    emit({ type: "error", message: `I won't do that. ${plan.refusal.reason}`, recovery: "Read-only mode never fills a form or presses a button." });
    return { ok: false, summary: `Refused on the page: ${plan.refusal.reason}`, verified: 1, attempted: 1 };
  }

  const violation = planIsReadOnly(plan);
  if (violation) {
    emit({ type: "step", label: "That plan was not allowed", status: "fail", detail: violation.reason, discovered: true } as StepEvent as Event);
    emit({ type: "error", message: violation.reason, recovery: "Read-only mode only opens pages and reads them." });
    return { ok: false, summary: violation.reason, verified: 1, attempted: 1 };
  }

  emit({
    type: "step",
    label: `Plan: ${plan.steps.length} steps`,
    status: "done",
    detail: `planner: ${plan.source} · ${site}`,
    discovered: plan.source === "model",
  } as StepEvent as Event);

  // A hard ceiling. If the page is slow, hostile or strange, the mode says one
  // sentence and stops instead of leaving a judge watching a spinner.
  const budgetMs = Number(process.env.KARO_GENERIC_DEADLINE_MS ?? 18_000);
  const run = await Promise.race([
    runSteps(page, plan, emit, budgetMs),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), budgetMs + 1500)),
  ]);

  if (!run) {
    emit({ type: "step", label: "Out of time", status: "fail", detail: `took longer than ${Math.round(budgetMs / 1000)}s`, discovered: false } as StepEvent as Event);
    emit({
      type: "error",
      message: `That took longer than ${Math.round(budgetMs / 1000)} seconds on ${site}, so I stopped.`,
      recovery: "This page is slow or hard for read-only mode. The three built-in tasks are the tested ones.",
    });
    return { ok: false, summary: `Timed out after ${budgetMs} ms`, verified: 1, attempted: 1 };
  }

  const verified = run.verified + 1;
  const attempted = run.attempted + 1;

  if (run.refused) {
    emit({
      type: "error",
      message: `Stopped: ${run.refused}`,
      recovery: "Read-only mode never fills a form or presses a button that changes something.",
    });
    return { ok: false, summary: `Refused at ${run.failedStep}: ${run.refused}`, verified, attempted, failedStep: run.failedStep };
  }

  if (!run.ok) {
    emit({
      type: "error",
      message: `I could not verify the answer on ${site}.`,
      recovery: `Step "${run.failedStep}" was not confirmed by the page, so I am not reporting it. Read-only mode only says what the page actually shows.`,
    });
    return { ok: false, summary: `Failed at ${run.failedStep}: ${run.evidence}`, verified, attempted, failedStep: run.failedStep };
  }

  const summary = `${site}: ${run.answer}`;
  emit({ type: "speak", text: summary });
  emit({ type: "result", ok: true, summary });
  return { ok: true, summary, verified, attempted, evidence: run.evidence };
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * The hook the task library calls. Returns false when the instruction carries no
 * address, so the caller can fall through to the three hand-built tasks.
 */
export async function maybeRunGeneric(page: Page, instruction: string, emit: Emit, opts: GenericOptions = {}): Promise<boolean> {
  const text = instruction.trim();
  const hasUrl = Boolean(opts.url ?? urlFrom(text));
  if (!hasUrl) return false;
  await runGeneric(page, text, emit, opts);
  return true;
}
