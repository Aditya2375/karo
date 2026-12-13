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
  const text = normalize(raw);
  const numbers = digitsOf(text);

  if (hasAny(text, PNR_WORDS) || (numbers[0]?.length === 10 && !hasAny(text, BILL_WORDS))) {
    const pnr = numbers.find((n) => n.length === 10) ?? numbers[0];
    if (pnr) {
      return {
        intent: "pnr",
        pnr,
        say: `Theek hai, PNR ${pnr} check kar raha hoon.`,
        source: "rules",
      };
    }
    return { intent: "pnr", say: "PNR number chahiye, 10 digit.", source: "rules" };
  }

  if (hasAny(text, BILL_WORDS)) {
    const amount = amountOf(text);
    return {
      intent: "bill",
      amount,
      say: amount
        ? `Theek hai, ${amount} rupaye ka bill bhar raha hoon.`
        : "Bill bhar raha hoon, amount bata dijiye.",
      source: "rules",
    };
  }

  const trainNo = text.match(/\b(\d{4,5})\b/)?.[1];
  if (hasAny(text, TRAIN_WORDS) && trainNo) {
    return {
      intent: "train",
      train: trainNo,
      say: `Theek hai, train ${trainNo} kahan hai, dekhta hoon.`,
      source: "rules",
    };
  }

  if (numbers[0]?.length === 10) {
    return { intent: "pnr", pnr: numbers[0], say: `Theek hai, PNR ${numbers[0]} check kar raha hoon.`, source: "rules" };
  }

  return {
    intent: "unknown",
    say: "Samajh nahi aaya. PNR check kar sakta hoon, ya bijli ka bill bhar sakta hoon.",
    source: "rules",
  };
}
