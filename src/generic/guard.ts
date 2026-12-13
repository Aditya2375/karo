import type { ElementHandle } from "playwright-core";
import type { ActionKind, GenericPlan, Refusal } from "./types.js";

/**
 * The read-only boundary.
 *
 * This file is the reason the mode can exist at all. It works in two layers:
 *
 *  1. The plan. Only six action kinds exist, and none of them types into a
 *     field, submits a form, or spends anything. A plan that needs any other
 *     action is refused before the page is touched.
 *  2. The element. When a click is about to happen, the element is inspected
 *     first. A link is a link. A button, an input, a select, a file picker, or
 *     anything inside a <form> is refused at that moment, whatever the plan
 *     said. A model cannot talk its way past this, and neither can a page whose
 *     markup changed under us.
 */

export const ALLOWED: ReadonlySet<ActionKind> = new Set<ActionKind>(["open", "follow", "read", "scroll", "expand", "wait"]);

/**
 * The shapes that ask for a change on the site. Patterns, not bare words: a
 * person asking to read "the first book's title" is not asking to book
 * anything, and a mode that refuses to read a page about books is useless.
 * Every pattern below needs an action shape (a verb with an object, or a verb
 * in the imperative), so a noun that happens to be on the list does not trip it.
 */
const IRREVERSIBLE: { pattern: RegExp; reason: string }[] = [
  // money
  { pattern: /\bpay\s*(kar|karo|karna|kar do|kijiye|now)?\b/, reason: "pay karna" },
  { pattern: /\b(bill|amount|payment|paise)\s+(bhar|bharo|bhardo|kar do|de do)/, reason: "bill bharna" },
  { pattern: /\b(bhar|bharo|bhardo)\s+do\b/, reason: "payment karna" },
  { pattern: /\b(checkout|purchase|buy)\s*(kar|karo|kar do|now|it)?\b/, reason: "khareedna" },
  { pattern: /\b(transfer|recharge|top ?up)\s*(kar|karo|kar do|kijiye)?\b/, reason: "paisa transfer karna" },
  // commitments
  { pattern: /\b(book|reserve)\s+(a|an|the)?\s*(ticket|room|table|flight|seat|cab|hotel|train|bus|ticket)/, reason: "booking karna" },
  { pattern: /\b(ticket|room|table|flight|seat|cab|hotel|train|bus)\s+(book|reserve)/, reason: "booking karna" },
  { pattern: /\b(book|reserve)\s+(kar|karo|kar do|kijiye)\b/, reason: "booking karna" },
  { pattern: /\border\s+(kar|karo|kar do|place)\b/, reason: "order karna" },
  { pattern: /\badd to cart\b|\bcart me (daal|add)\b/, reason: "cart mein daalna" },
  // accounts and identity
  { pattern: /\b(sign ?up|register|apply)\s*(kar|karo|kar do|kijiye|for)?\b/, reason: "account banana ya apply karna" },
  { pattern: /\b(log ?in|sign in|login)\s*(kar|karo|karna|kar do)?\b/, reason: "login karna" },
  { pattern: /\bsubmit\b/, reason: "form submit karna" },
  { pattern: /\bform\s+(bhar|fill|submit)/, reason: "form bharna" },
  // publishing
  { pattern: /\b(send|post|tweet|publish|comment|reply)\s+(kar|karo|kar do|kijiye|it)\b/, reason: "kuch bhejna ya post karna" },
  { pattern: /\b(email|message|mail)\s+(kar|karo|bhej|bhejo)/, reason: "message bhejna" },
  // destructive
  { pattern: /\b(delete|remove|cancel|unsubscribe|deactivate)\s*(kar|karo|kar do|kijiye|it)?\b/, reason: "kuch delete ya cancel karna" },
];

/** Phrasings that only look like the list above. Stripped before the test. */
const HARMLESS = [
  "order status", "booking status", "pnr status", "payment status", "transaction status",
  "cancellation policy", "return policy", "refund policy", "how to cancel", "how to book",
  "how to pay", "login page", "sign in page", "signup page", "check status", "status check",
];

/** True when the words ask for something the mode must not do. */
export function looksIrreversible(instruction: string): Refusal | null {
  let text = ` ${instruction.toLowerCase().replace(/\s+/g, " ")} `;
  for (const phrase of HARMLESS) text = text.split(phrase).join(" ");
  for (const { pattern, reason } of IRREVERSIBLE) {
    if (pattern.test(text)) {
      return { reason: `"${instruction.trim().slice(0, 60)}" mein ${reason} shaamil hai, aur generic mode site par kuch badalta nahi.`, because: instruction.trim() };
    }
  }
  return null;
}

/** The plan-level check: every step must be one of the six read-only actions. */
export function planIsReadOnly(plan: GenericPlan): Refusal | null {
  for (const step of plan.steps) {
    if (!ALLOWED.has(step.kind)) {
      return { reason: `Plan mein "${step.kind}" hai, jo allowed nahi hai.`, because: step.label };
    }
  }
  return null;
}

export interface TargetFacts {
  tag: string;
  type: string;
  inForm: boolean;
  href: string;
  ariaExpanded: string | null;
  name: string;
  download: boolean;
}

export async function factsOf(handle: ElementHandle): Promise<TargetFacts> {
  return handle.evaluate((node) => {
    const el = node as HTMLElement;
    const anchor = el.closest("a") as HTMLAnchorElement | null;
    return {
      tag: el.tagName.toLowerCase(),
      type: ((el as HTMLInputElement).type ?? "").toLowerCase(),
      inForm: Boolean(el.closest("form")),
      href: anchor?.href ?? "",
      ariaExpanded: el.getAttribute("aria-expanded"),
      name: (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 120),
      download: el.hasAttribute("download") || (anchor?.hasAttribute("download") ?? false),
    };
  });
}

/** A click is allowed only on a plain link, or on a disclosure that opens in place. */
export function clickAllowed(facts: TargetFacts, purpose: "follow" | "expand"): Refusal | null {
  if (facts.inForm) {
    return { reason: `"${facts.name}" ek form ke andar hai, isliye main use nahi dabata.`, because: "form ke andar ka control" };
  }
  if (purpose === "follow") {
    if (facts.tag !== "a") {
      return { reason: `"${facts.name}" ek link nahi hai (${facts.tag}), isliye navigate nahi kar sakta.`, because: facts.name };
    }
    if (!/^https?:/i.test(facts.href)) {
      return { reason: `"${facts.name}" ka address http nahi hai.`, because: facts.href || "(no href)" };
    }
    if (facts.download) {
      return { reason: `"${facts.name}" ek download hai, main files nahi utaarta.`, because: facts.name };
    }
    return null;
  }
  // expand: a disclosure that reveals content in place. Never a submit control.
  if (facts.tag === "button" && facts.type !== "submit" && facts.ariaExpanded === "false") return null;
  if (facts.tag === "a" && facts.ariaExpanded === "false") return null;
  return { reason: `"${facts.name}" kholne wala control nahi lagta, isliye main use nahi dabata.`, because: facts.name };
}
