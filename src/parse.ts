import type { Plan } from "./types.js";

/** Words people actually say in Hinglish when they mean yes or no. */
const YES = [
  "yes", "yeah", "yep", "yup", "haan", "han", "ha", "haa", "haanji", "hanji",
  "theek hai", "thik hai", "theek", "ok", "okay", "okey", "karo", "kar do",
  "bhar do", "pay kar", "confirm", "sahi hai", "bilkul", "chalega", "go ahead",
];
const NO = [
  "no", "nahi", "nhi", "na", "naa", "nahin", "cancel", "mat karo", "ruko",
  "ruk jao", "stop", "band karo", "galat hai", "don't", "dont",
];

const HINDI_DIGITS: Record<string, string> = {
  "शून्य": "0", "एक": "1", "दो": "2", "तीन": "3", "चार": "4",
  "पांच": "5", "पाँच": "5", "छह": "6", "सात": "7", "आठ": "8", "नौ": "9",
};

/** Politeness is not part of the instruction. Strip it before matching. */
const POLITE_HEAD = /^(please|pls|can you|could you|would you|will you|can u|kya aap|kripya|kindly|hey|ok|okay|so)\s+/i;
const POLITE_TAIL = /\s+(please|plz)$/i;

export function stripPoliteness(text: string): string {
  let out = text.trim();
  for (;;) {
    const next = out.replace(POLITE_HEAD, "").replace(POLITE_TAIL, "").trim();
    if (next === out) return out;
    out = next;
  }
}

export function normalize(text: string): string {
  let out = text.toLowerCase().trim();
  for (const [word, digit] of Object.entries(HINDI_DIGITS)) out = out.split(word).join(digit);
  // speech engines often split a number into digit words
  out = out
    .replace(/\b(zero|oh)\b/g, "0")
    .replace(/\bone\b/g, "1").replace(/\btwo\b/g, "2").replace(/\bthree\b/g, "3")
    .replace(/\bfour\b/g, "4").replace(/\bfive\b/g, "5").replace(/\bsix\b/g, "6")
    .replace(/\bseven\b/g, "7").replace(/\beight\b/g, "8").replace(/\bnine\b/g, "9");
  return out.replace(/\s+/g, " ").trim();
}

/** The first 10 digit run in a sentence, spaces and dashes allowed. */
export function extractPnr(text: string): string | null {
  const match = normalize(text).replace(/[\s-]/g, "").match(/\d{10}/);
  return match ? match[0] : null;
}

export type Answer = "yes" | "no" | "unclear";

/** Reads a spoken reply to the confirm gate. Anything that is not a clear yes is not a yes. */
export function interpretAnswer(raw: string): Answer {
  const text = normalize(raw).replace(/[.,!?]/g, " ");
  const words = ` ${text} `;
  const has = (list: string[]) => list.some((w) => words.includes(` ${w} `) || text === w);
  if (has(NO)) return "no";
  if (has(YES)) return "yes";
  return "unclear";
}

/** Digits as a person says them, with spaces or dashes, joined into one number. */
function digitsOf(text: string): string[] {
  return (text.match(/\d[\d\s-]{5,}\d/g) ?? []).map((d) => d.replace(/[\s-]/g, ""));
}

const PNR_WORDS = ["pnr", "ticket status", "ticket check", "seat confirm", "seat status", "booking status"];
const TRAIN_WORDS = ["train", "kahan hai", "kaha hai", "running status", "live status", "kahan pahunchi"];
const BILL_WORDS = ["bill", "bijli", "electricity", "light bill", "paani", "water bill", "bharna", "bhar do", "pay", "payment"];

function hasAny(text: string, words: string[]): boolean {
  return words.some((w) => text.includes(w));
}

function amountOf(text: string): number | undefined {
  const withUnit = text.match(/(\d[\d,]*)\s*(?:rupees?|rupaye|rupay|rs\.?|inr|₹)/);
  const bare = text.match(/(?:₹|rs\.?|rupees?|rupaye|rupay)\s*(\d[\d,]*)/);
  const raw = withUnit?.[1] ?? bare?.[1];
  if (raw) return Number(raw.replace(/,/g, ""));
  return undefined;
}

/**
 * Rule-based planner. It is the default and it never needs a network call,
 * which is what keeps the demo alive when the venue wifi is not.
 */
export function planFromRules(raw: string): Plan {
  const text = stripPoliteness(normalize(raw));
  const numbers = digitsOf(text);

  // "search for X", "type X in the search box", "X dhoondo": a search, run by
  // the engine with its own selector list. No model, so no invented selectors.
  const searchMatch =
    text.match(/^search\s+(?:for\s+)?(.+)$/i) ??
    text.match(/^google\s+(.+)$/i) ??
    text.match(/^type\s+(.+?)\s+in\s+the\s+search\s+(?:box|field|bar)$/i) ??
    text.match(/^(.+?)\s+search\s+(?:karo|kar do|kardo)$/i) ??
    text.match(/^(.+?)\s+(?:dhoondo|dhundo|khojo)$/i);
  if (searchMatch) {
    const query = cleanTarget(searchMatch[1]);
    if (query) return { intent: "search", query, say: `Searching for ${query}.`, source: "rules" };
  }

  // "open X", "go to X", "X khol do", "take me to X": a destination, not a search.
  const openMatch =
    text.match(/^(?:open|goto|go to|launch|visit|navigate to|take me to|bring up)\s+(.+)$/i) ??
    text.match(/^(.+?)\s+(?:khol do|kholo|khol de|kholo na|khol)$/i) ??
    text.match(/^(.+?)\s+(?:khol|open)\s*(?:do|karo)?$/i);
  const openTarget = openMatch ? cleanTarget(openMatch[1]) : "";

  // A destination that is spelled as an address is unambiguous: "open
  // confirmtkt.com/pnr-status" is a page to open, even though it says PNR.
  if (openTarget && /[./]/.test(openTarget)) {
    return { intent: "open", target: openTarget, say: `Opening ${openTarget}.`, source: "rules" };
  }
  // A bare address on its own: "amazon.com", "X.com".
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(text)) {
    return { intent: "open", target: text, say: `Opening ${text}.`, source: "rules" };
  }

  if (hasAny(text, PNR_WORDS) || (numbers[0]?.length === 10 && !hasAny(text, BILL_WORDS))) {
    const pnr = numbers.find((n) => n.length === 10) ?? numbers[0];
    if (pnr) {
      return {
        intent: "pnr",
        pnr,
        say: `Checking PNR ${pnr}.`,
        source: "rules",
      };
    }
    return { intent: "pnr", say: "I need a 10 digit PNR.", source: "rules" };
  }

  if (hasAny(text, BILL_WORDS)) {
    const amount = amountOf(text);
    return {
      intent: "bill",
      amount,
      say: amount ? `Paying ₹${amount}.` : "How much is the bill?",
      source: "rules",
    };
  }

  const trainNo = text.match(/\b(\d{4,5})\b/)?.[1];
  if (hasAny(text, TRAIN_WORDS) && trainNo) {
    return {
      intent: "train",
      train: trainNo,
      say: `Looking up train ${trainNo}.`,
      source: "rules",
    };
  }

  if (numbers[0]?.length === 10) {
    return { intent: "pnr", pnr: numbers[0], say: `Checking PNR ${numbers[0]}.`, source: "rules" };
  }

  if (openTarget) {
    return { intent: "open", target: openTarget, say: `Opening ${openTarget}.`, source: "rules" };
  }

  return {
    intent: "unknown",
    say: "I can check a PNR, look up a train, or pay a bill.",
    source: "rules",
  };
}

/**
 * What is left of a destination once the politeness and any trailing clause are
 * gone: "wikipedia.org and search for mango" is a page, not a page name.
 */
function cleanTarget(raw: string): string {
  const trimmed = raw.trim();
  const isAddress = /[./]/.test(trimmed);
  const stripped = isAddress
    ? trimmed
    : trimmed.replace(/\b(please|plz|karo|kar do|na)\b/gi, "");
  const target = stripped
    // "open X and do Y" / "X par Y karo": the destination is the first part.
    .replace(/\s+(?:and|then|par|pe|mein|me)\s+.*$/i, "")
    .replace(/[?.!,]+$/, "")
    .trim();
  // A pronoun is not a destination: "open it" must not become it.com.
  if (/^(it|this|that|there|page|the page|that page|the site)$/i.test(target)) return "";
  return target;
}
