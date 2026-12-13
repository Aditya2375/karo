import { planFromRules, normalize } from "./parse.js";
import type { Plan } from "./types.js";

const SYSTEM = `You turn one spoken Hinglish sentence into a JSON task for a browser agent.
Reply with JSON only, no prose, no markdown fences.
Schema: {"intent":"pnr"|"train"|"bill"|"unknown","pnr":"10 digit string","train":"train number","amount":number,"say":"one short Hinglish sentence"}
Rules:
- "pnr" when the person wants a ticket or PNR status. pnr must be exactly 10 digits.
- "train" when they ask where a train is or its running status. train is the train number.
- "bill" when they want a bill paid. amount is rupees, a number, no symbols.
- "unknown" when it is none of these. Never invent a PNR or an amount.
- say is what the assistant tells the user before starting, in Hinglish, under 12 words.`;

const INTENTS = new Set(["pnr", "train", "bill", "unknown"]);

/**
 * Evidence a sentence must carry before a task may claim it. The model is good
 * at language and bad at knowing what it is allowed to decide.
 */
function supported(intent: Plan["intent"], said: string): Plan["intent"] | null {
  if (intent === "unknown") return "unknown";
  if (intent === "pnr") {
    const words = /pnr|ticket|booking status|seat status|chart/;
    return words.test(said) || /\d{10}/.test(said) ? "pnr" : null;
  }
  if (intent === "train") {
    return /train|running status|live status|kahan hai|kaha hai/.test(said) ? "train" : null;
  }
  if (intent === "bill") {
    return /bill|bijli|electricity|water bill|pay|payment|rupaye|rupees|rs\b/.test(said) ? "bill" : null;
  }
  return null;
}

function config() {
  return {
    base: (process.env.KARO_LLM_BASE_URL ?? "https://openrouter.ai/api/v1").replace(/\/$/, ""),
    model: process.env.KARO_LLM_MODEL ?? "",
    key: process.env.KARO_LLM_KEY ?? "",
  };
}

export function llmEnabled(): boolean {
  const { key, model } = config();
  return Boolean(key && model);
}

/**
 * The planner. The model is an upgrade, never a dependency: any failure,
 * slow reply or malformed JSON falls back to the rule planner, so the demo
 * cannot be broken by a bad network.
 */
export async function plan(raw: string): Promise<Plan> {
  const fallback = planFromRules(raw);

  // Fast path. When the rules already know the shape of the job, no model call
  // is made at all: the three built-in tasks never pay model latency, because
  // a rule that is already right cannot be improved by asking a model.
  if (fallback.intent !== "unknown") return fallback;
  if (!llmEnabled()) return fallback;

  const { base, model, key } = config();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 200,
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: normalize(raw) },
        ],
      }),
    });
    if (!res.ok) throw new Error(`planner HTTP ${res.status}`);
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content ?? "";
    const json = JSON.parse(content.replace(/```json|```/g, "").trim()) as Partial<Plan>;
    if (!json.intent || !INTENTS.has(json.intent)) throw new Error("planner returned no intent");

    // The model may not invent a PNR or an amount that the person did not say.
    const said = normalize(raw).replace(/[\s-]/g, "");
    const pnr = typeof json.pnr === "string" && /^\d{10}$/.test(json.pnr) && said.includes(json.pnr) ? json.pnr : fallback.pnr;
    const amount = typeof json.amount === "number" && said.includes(String(json.amount)) ? json.amount : fallback.amount;
    const train = typeof json.train === "string" && /^\d{1,5}$/.test(json.train) && said.includes(json.train) ? json.train : fallback.train;

    // The model must not force an unrelated sentence into a task. An intent is
    // accepted only when the words in the sentence actually support it;
    // otherwise the sentence is unknown and falls through to the general path.
    const intent = supported(json.intent as Plan["intent"], said);
    if (!intent) return fallback;

    return {
      intent,
      pnr,
      amount,
      train,
      say: typeof json.say === "string" && json.say.trim() ? json.say.trim() : fallback.say,
      source: "llm",
    };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

/** One JSON reply from the model, or null. Used by the general instruction path. */
export async function chatJSON(system: string, user: string, timeoutMs = 9000): Promise<unknown | null> {
  if (!llmEnabled()) return null;
  const first = await chatOnce(system, user, timeoutMs);
  if (first !== null) return first;
  // One retry: a single slow or dropped reply should not become "I could not
  // work that out" in front of a judge.
  return chatOnce(system, user, timeoutMs);
}

async function chatOnce(system: string, user: string, timeoutMs: number): Promise<unknown | null> {
  const { base, model, key } = config();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 900,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    if (!res.ok) {
      if (process.env.KARO_DEBUG === "1") console.error("[llm] http", res.status, (await res.text()).slice(0, 160));
      // 429 is a queue, not a failure: wait for the window and try once more.
      if (res.status === 429) await new Promise((r) => setTimeout(r, 3000));
      return null;
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const raw = (data.choices?.[0]?.message?.content ?? "").replace(/```json|```/g, "").trim();
    // Take the outermost object: a model sometimes wraps JSON in a sentence or
    // a list, and a truncated tail should not throw away a usable head.
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    const slice = start >= 0 && end > start ? raw.slice(start, end + 1) : raw;
    if (process.env.KARO_DEBUG === "1") console.error("[llm] raw:", raw.slice(0, 500));
    return JSON.parse(slice);
  } catch (err) {
    if (process.env.KARO_DEBUG === "1") console.error("[llm] error", String(err).slice(0, 200));
    return null;
  } finally {
    clearTimeout(timer);
  }
}
