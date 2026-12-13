import type { Page } from "playwright-core";
import { looksIrreversible, planIsReadOnly } from "./guard.js";
import { snapshot } from "./snapshot.js";
import type { ActionKind, GenericPlan, Step } from "./types.js";

/**
 * One model call per task. It sees the instruction and a reduced picture of the
 * page, and it returns a short plan plus the post-condition for each step.
 *
 * The model is an upgrade, never a dependency: no key, a slow reply, malformed
 * JSON, or a plan that reaches outside the read-only vocabulary all fall back
 * to the rule planner, which is what runs when the venue wifi is not.
 */

const SYSTEM = `You plan a read-only browsing task and reply with JSON only, no prose and no markdown fences.

You may use exactly these actions and nothing else:
- "open": go to a URL. Needs "url".
- "follow": click a link by its visible text. Needs "target".
- "expand": open a disclosure that reveals content in place. Needs "target".
- "scroll": scroll the page. No target.
- "wait": wait for the page to settle. No target.
- "read": pull the answer out of the page. Needs "want" (what to read, in words) and optionally "selector" (a CSS selector you are confident about).

You never type into a field, never submit a form, never pay, book, post or send. If the instruction needs any of those, return a refusal instead of a plan.

Every step needs a post-condition in "expect", and it must be checkable on the page:
{"kind":"urlMatches","value":"regex"} | {"kind":"titleMatches","value":"regex"} | {"kind":"textPresent","value":"exact text that must appear"} | {"kind":"countAtLeast","value":"css selector","min":1} | {"kind":"rolePresent","value":"text in the accessibility tree"}

Schema:
{"goal":"one line","refusal":null|{"reason":"what you will not do, in Hinglish","because":"which part of the instruction asked for it"},
 "steps":[{"kind":"open","label":"short Hinglish line for the log","url":"https://...","expect":{"kind":"urlMatches","value":"example.com"},"why":"one clause"}]}

Rules:
- Three to five steps. Start with "open" unless the page is already the right one.
- Never invent a URL. Use the one given, or one you can see in the page's links.
- The last step is the "read" that produces the answer.
- "label" is short Hinglish, like the rest of the app ("Page khol raha hoon", "Jawab padh raha hoon").
- If the answer is not plausibly on this page, still plan, and let the verification fail honestly.`;

const KINDS = new Set<ActionKind>(["open", "follow", "read", "scroll", "expand", "wait"]);
const EXPECTS = new Set(["urlMatches", "titleMatches", "textPresent", "countAtLeast", "rolePresent", "answerGrounded"]);

function config() {
  return {
    base: (process.env.KARO_LLM_BASE_URL ?? "https://openrouter.ai/api/v1").replace(/\/$/, ""),
    model: process.env.KARO_GENERIC_MODEL || process.env.KARO_LLM_MODEL || "",
    key: process.env.KARO_LLM_KEY ?? "",
  };
}

export function plannerName(): "model" | "rules" {
  const { key, model } = config();
  return key && model ? "model" : "rules";
}

/** The URL a spoken instruction carries, if it carries one. */
export function urlFrom(text: string): string | null {
  const explicit = text.match(/https?:\/\/[^\s"'<>]+/i);
  if (explicit) return explicit[0].replace(/[),.]+$/, "");
  const bare = text.match(/\b((?:[a-z0-9-]+\.)+(?:com|in|org|net|io|dev|co|ai|edu|gov|app|me|info)(?:\/[^\s"'<>]*)?)/i);
  if (!bare) return null;
  return `https://${bare[1].replace(/[),.]+$/, "")}`;
}

function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The deterministic plan: open the page, let it settle, read it. */
export function planFromRules(instruction: string, url: string | null, skipOpen = false): GenericPlan {
  const site = url ? host(url) : "(no url)";
  const refusal = looksIrreversible(instruction);
  if (refusal) {
    return { goal: instruction, site, steps: [], refusal, source: "rules" };
  }
  const steps: Step[] = [];
  if (url && !skipOpen) {
    steps.push({
      kind: "open",
      label: `${site} khol raha hoon`,
      url,
      expect: { kind: "urlMatches", value: host(url).replace(/\./g, "\\.") },
      why: "the page the instruction named",
    });
  }
  steps.push({
    kind: "wait",
    label: "Page load hone ka intezaar",
    expect: { kind: "textLongerThan", value: "", min: 200 },
    why: "content has to exist before it can be read",
  });

  // "X kholo" is a navigation, and navigation is read-only. The link is named
  // by the last words before the verb, because that is how people say it.
  const nav = instruction.match(/([a-z0-9][a-z0-9\s.'-]{2,40}?)\s+(?:kholo|khol do|kholiye|open karo|open it)\b/i);
  if (nav) {
    const words = nav[1].trim().split(/\s+/).filter((w) => !/^(ke|ka|ki|the|a|is|us|uska|uske)$/i.test(w));
    const target = words.slice(-2).join(" ");
    if (target) {
      steps.push({
        kind: "follow",
        label: `"${target}" khol raha hoon`,
        target,
        expect: { kind: "urlChanged", value: "" },
        why: "the instruction named a link to open",
      });
    }
  }
  steps.push({
    kind: "read",
    label: "Jawab padh raha hoon",
    want: instruction,
    expect: { kind: "answerGrounded", value: instruction },
    why: "the answer must be text that is actually on the page",
    discovered: true,
  });
  return { goal: instruction, site, steps, source: "rules" };
}

function validStep(raw: unknown): Step | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const kind = String(s.kind ?? "") as ActionKind;
  if (!KINDS.has(kind)) return null;
  const expect = s.expect as Record<string, unknown> | undefined;
  if (!expect || !EXPECTS.has(String(expect.kind))) return null;
  const value = String(expect.value ?? "");
  if (!value) return null;
  const step: Step = {
    kind,
    label: String(s.label ?? kind).slice(0, 80),
    expect: { kind: expect.kind as Step["expect"]["kind"], value: value.slice(0, 200) },
    why: typeof s.why === "string" ? s.why.slice(0, 160) : undefined,
  };
  if (typeof expect.min === "number") step.expect.min = expect.min;
  if (typeof s.url === "string" && /^https?:\/\//i.test(s.url)) step.url = s.url;
  if (typeof s.target === "string") step.target = s.target.slice(0, 120);
  if (typeof s.want === "string") step.want = s.want.slice(0, 300);
  if (typeof s.selector === "string") step.selector = s.selector.slice(0, 200);
  if (kind === "open" && !step.url) return null;
  if ((kind === "follow" || kind === "expand") && !step.target) return null;
  return step;
}

async function planWithModel(page: Page, instruction: string, url: string | null): Promise<GenericPlan | null> {
  const { base, model, key } = config();
  if (!key || !model) return null;
  const view = await snapshot(page);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 700,
        messages: [
          { role: "system", content: SYSTEM },
          {
            role: "user",
            content: [
              `Instruction: ${instruction}`,
              url ? `Page to start from: ${url}` : `Page to start from: (none given)`,
              `Current page: ${view.url}`,
              `Title: ${view.title}`,
              `Headings: ${view.headings.slice(0, 12).join(" | ")}`,
              `Accessibility tree:\n${view.aria}`,
              `Visible text:\n${view.text.slice(0, 2500)}`,
            ].join("\n\n"),
          },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content ?? "";
    const json = JSON.parse(content.replace(/```json|```/g, "").trim()) as Record<string, unknown>;
    const site = url ? host(url) : host(view.url);
    if (json.refusal && typeof json.refusal === "object") {
      const r = json.refusal as Record<string, unknown>;
      return {
        goal: String(json.goal ?? instruction).slice(0, 200),
        site,
        steps: [],
        refusal: {
          reason: String(r.reason ?? "Yeh kaam allowed nahi hai.").slice(0, 200),
          because: String(r.because ?? instruction).slice(0, 200),
        },
        source: "model",
      };
    }
    const steps = Array.isArray(json.steps) ? json.steps.map(validStep).filter((s): s is Step => s !== null) : [];
    if (steps.length < 1 || !steps.some((s) => s.kind === "read")) return null;
    const plan: GenericPlan = { goal: String(json.goal ?? instruction).slice(0, 200), site, steps: steps.slice(0, 6), source: "model" };
    if (planIsReadOnly(plan)) return null;
    return plan;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** One call at most: model if configured, rules otherwise. */
export async function planGeneric(
  page: Page,
  instruction: string,
  opts: { url?: string | null; skipOpen?: boolean } = {},
): Promise<GenericPlan> {
  const url = opts.url ?? urlFrom(instruction);
  const fallback = planFromRules(instruction, url, opts.skipOpen);
  if (fallback.refusal) return fallback;
  const planned = await planWithModel(page, instruction, url);
  if (!planned) return fallback;
  // A model plan that silently drops the page we were told to open is not a plan.
  if (url && !opts.skipOpen && !planned.steps.some((s) => s.kind === "open") && fallback.steps[0]) {
    planned.steps.unshift(fallback.steps[0]);
  }
  // Everything the planner decided while looking at the real page came from the
  // page. The open step, if any, was known before it opened.
  for (const step of planned.steps) if (step.kind !== "open") step.discovered = true;
  return planned;
}
