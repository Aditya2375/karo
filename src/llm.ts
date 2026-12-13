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

    return {
      intent: json.intent as Plan["intent"],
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
