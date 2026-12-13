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
    emit({ type: "step", label: "Generic mode ne yeh kaam mana kar diya", status: "warn", detail: refusalPlan.refusal.reason, discovered: false } as StepEvent as Event);
    emit({
      type: "error",
      message: `Yeh main nahi karunga. ${refusalPlan.refusal.reason}`,
      recovery: "Generic mode sirf padhta hai: page kholna, navigate karna, jawab dena. Kuch badalna ho to Karo ke teen tasks use karein.",
    });
    return { ok: false, summary: `Refused: ${refusalPlan.refusal.reason}`, verified: 0, attempted: 0 };
  }

  if (!url) {
    emit({ type: "step", label: "URL nahi mila", status: "fail", detail: "instruction mein address nahi tha", discovered: false } as StepEvent as Event);
    emit({
      type: "error",
      message: "Kaun si site kholni hai, woh nahi mila.",
      recovery: "URL box mein site ka address daalein, phir kaam bataen.",
    });
    return { ok: false, summary: "No URL in the instruction.", verified: 0, attempted: 0 };
  }

  // Phase one: open the page. This step was known before the page existed.
  const openStep = planFromRules(text, url, false).steps.find((s) => s.kind === "open") as Step;
  const opened = await runSteps(page, { goal: text, site, steps: [openStep], source: "rules" }, emit, 20_000);
  if (!opened.ok) {
    emit({
      type: "error",
      message: `${site} khul hi nahi raha.`,
      recovery: `Address check karein. ${opened.evidence}`,
    });
    return { ok: false, summary: `Could not open ${url}: ${opened.evidence}`, verified: 0, attempted: opened.attempted, failedStep: openStep.label };
  }

  // Phase two: plan against the page that is actually there.
  const plan = await planGeneric(page, text, { url, skipOpen: true });
  if (plan.refusal) {
    emit({ type: "step", label: "Page dekh kar mana kar diya", status: "warn", detail: plan.refusal.reason, discovered: true } as StepEvent as Event);
    emit({ type: "error", message: `Yeh main nahi karunga. ${plan.refusal.reason}`, recovery: "Generic mode sirf padhta hai." });
    return { ok: false, summary: `Refused on the page: ${plan.refusal.reason}`, verified: 1, attempted: 1 };
  }

  const violation = planIsReadOnly(plan);
  if (violation) {
    emit({ type: "step", label: "Plan allowed nahi tha", status: "fail", detail: violation.reason, discovered: true } as StepEvent as Event);
    emit({ type: "error", message: violation.reason, recovery: "Generic mode sirf read-only kaam karta hai." });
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
    emit({ type: "step", label: "Samay khatam", status: "fail", detail: `${Math.round(budgetMs / 1000)}s se zyada lag gaya`, discovered: false } as StepEvent as Event);
    emit({
      type: "error",
      message: `${site} par kaam ${Math.round(budgetMs / 1000)} second mein poora nahi hua, isliye main ruk gaya.`,
      recovery: "Yeh page generic mode ke liye slow ya mushkil hai. Karo ke teen tasks wahan pakke hain.",
    });
    return { ok: false, summary: `Timed out after ${budgetMs} ms`, verified: 1, attempted: 1 };
  }

  const verified = run.verified + 1;
  const attempted = run.attempted + 1;

  if (run.refused) {
    emit({
      type: "error",
      message: `Ruk gaya: ${run.refused}`,
      recovery: "Generic mode form, button ya kisi bhi badlav wale control ko nahi dabata.",
    });
    return { ok: false, summary: `Refused at ${run.failedStep}: ${run.refused}`, verified, attempted, failedStep: run.failedStep };
  }

  if (!run.ok) {
    emit({
      type: "error",
      message: `${site} par jawab verify nahi hua.`,
      recovery: `Step "${run.failedStep}" page par confirm nahi hua, isliye maine kuch bataya nahi. Generic mode wahi bolta hai jo page par likha ho.`,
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
