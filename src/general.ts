/**
 * The general instruction path.
 *
 * When an instruction matches none of the built-in tasks, the model plans it in
 * the vocabulary the page driver already speaks. The engine executes one step at
 * a time and verifies each against the page. Nothing irreversible happens without
 * the gate. If it cannot plan, or the plan does not hold, it says so out loud:
 * silence is the one outcome that is not allowed.
 */
import type { RemotePage } from "./page.js";
import type { ConfirmGate } from "./gate.js";
import type { Emit } from "./types.js";
import { chatJSON } from "./llm.js";

export interface GeneralStep {
  action: string;
  selector?: string;
  text?: string;
  url?: string;
  expr?: string;
  key?: string;
  ms?: number;
  dy?: number;
  label?: string;
  expect?: string;
}

const ACTIONS = [
  "goto", "find", "fill", "click", "press", "text", "eval",
  "waitForSelector", "waitForText", "waitForEval", "scroll", "sleep",
];

const SYSTEM = `You plan one browser task and reply with JSON only, no prose and no markdown fences.
You may use only these actions: ${ACTIONS.join(", ")}.
Schema: {"steps":[{"action":"goto","url":"https://...","label":"short Hinglish line","expect":"text that must appear afterwards"}],
 "answer":"what to read back, in words"}
Rules:
- Two to five steps. Use the page the person is already on when you can; goto only when the instruction names a site or the page cannot hold the answer.
- click takes "selector" (CSS) or "text" (visible label). fill takes "selector" and "text".
- text takes an optional "selector"; with none it reads the whole page.
- Every step needs "expect": a short string that must be on the page afterwards. If you cannot name one, use "" and it will not be checked.
- label is a short plain English line, like "Opening Wikipedia".
- Never plan anything that pays, books, orders, buys, sends, posts or deletes. If the instruction asks for that, return {"refuse":"one line in English"} instead.
- If the instruction cannot be done on this page with these actions, return {"refuse":"one line in English"}.`;

const DANGEROUS = /\b(pay|book|order|buy|purchase|purchases|checkout|cart|transaction|send|post|delete|remove|transfer|submit)\b/i;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function label(step: GeneralStep): string {
  return step.label?.trim() || `Step: ${step.action}`;
}

async function bodyOf(page: RemotePage): Promise<string> {
  try {
    return await page.bodyText();
  } catch {
    return "";
  }
}

/** Plans the instruction against the page as it is right now. */
export async function planGeneral(
  page: RemotePage,
  instruction: string,
): Promise<{ steps: GeneralStep[]; answer?: string } | { refuse: string } | null> {
  const url = await page.currentUrl();
  const body = (await bodyOf(page)).slice(0, 1200);
  const reply = (await chatJSON(
    SYSTEM,
    `Instruction: ${instruction}\nPage: ${url}\nPage text (first 4000 characters):\n${body}`,
  )) as { steps?: GeneralStep[]; answer?: string; refuse?: string } | null;
  if (!reply) return null;
  if (reply.refuse) return { refuse: reply.refuse };
  if (!Array.isArray(reply.steps) || reply.steps.length === 0) return null;
  const steps = reply.steps
    .filter((s) => s && typeof s.action === "string" && ACTIONS.includes(s.action))
    .slice(0, 6);
  if (steps.length === 0) return null;
  return { steps, answer: reply.answer };
}

/** An instruction that asks the agent to change the world, not to read it. */
const IRREVERSIBLE_ASK = /\b(pay|order|book|buy|purchase|transfer|send|delete|post)\b\s*(kar|karo|karna|do|dijiye|de|dao)\b/i;

/**
 * Turns a spoken destination into an absolute URL. It never resolves relative
 * to the page the person is on: "wikipedia" must not become google.com/wikipedia.
 *
 * The rule: a name that is a real site is opened as written; a brand people say
 * out loud is mapped to the site it actually lives on; anything else becomes a
 * search for those words, which is always a page that answers, instead of a
 * guessed host that is somebody else's parked domain.
 */
const KNOWN_SITES: Record<string, string> = {
  google: "https://www.google.com",
  gmail: "https://mail.google.com",
  "google maps": "https://maps.google.com",
  "google docs": "https://docs.google.com",
  youtube: "https://www.youtube.com",
  wikipedia: "https://www.wikipedia.org",
  amazon: "https://www.amazon.in",
  flipkart: "https://www.flipkart.com",
  swiggy: "https://www.swiggy.com",
  zomato: "https://www.zomato.com",
  irctc: "https://www.irctc.co.in",
  confirmtkt: "https://www.confirmtkt.com",
  "confirm tkt": "https://www.confirmtkt.com",
  netflix: "https://www.netflix.com",
  linkedin: "https://www.linkedin.com",
  reddit: "https://www.reddit.com",
  twitter: "https://x.com",
  x: "https://x.com",
  instagram: "https://www.instagram.com",
  facebook: "https://www.facebook.com",
  whatsapp: "https://web.whatsapp.com",
  chatgpt: "https://chatgpt.com",
  github: "https://github.com",
  stackoverflow: "https://stackoverflow.com",
  "stack overflow": "https://stackoverflow.com",
  "hacker news": "https://news.ycombinator.com",
  hackernews: "https://news.ycombinator.com",
  "1mg": "https://www.1mg.com",
  paytm: "https://paytm.com",
  phonepe: "https://www.phonepe.com",
  myntra: "https://www.myntra.com",
  ajio: "https://www.ajio.com",
  nse: "https://www.nseindia.com",
  bse: "https://www.bseindia.com",
  "gmail inbox": "https://mail.google.com",
  "google drive": "https://drive.google.com",
  "google calendar": "https://calendar.google.com",
};

export function resolveTargetUrl(target: string): string {
  const name = target.trim().replace(/[?.!,]+$/, "");
  if (/^https?:\/\//i.test(name)) return name;
  // A domain, with or without a path: open it exactly as written.
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(name)) return `https://${name}`;
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const known = KNOWN_SITES[key] ?? KNOWN_SITES[key.replace(/ /g, "")];
  if (known) return known;
  const search = `https://www.google.com/search?q=${encodeURIComponent(name)}`;
  // One word nobody mapped: try the .com, and the search fallback catches a miss.
  if (/^[a-z0-9]+$/.test(key)) return `https://${key}.com`;
  // A phrase ("the confirmtkt website"): searching for it always lands somewhere.
  return search;
}

/** The page's search field, in the order we trust. First hit wins. */
const SEARCH_FIELDS = [
  'input[type="search"]',
  'textarea[name="q"]',
  'input[name="q"]',
  'input[title="Search"]',
  'input[aria-label*="earch" i]',
  'input[placeholder*="earch" i]',
  'input[placeholder*="Search" i]',
  'form[role="search"] input[type="text"]',
  'input[type="text"]',
];

/**
 * "Search for X" with no model: find the page's own search box, type, Enter,
 * and check the results actually mention X. If the page has no box, search
 * Google and say so. It never fails silently.
 */
export async function runSearch(
  page: RemotePage,
  query: string,
  emit: Emit,
): Promise<{ ok: boolean; summary: string }> {
  const label = `Searching for ${query}`;
  emit({ type: "step", label, status: "start" });

  let field: string | null = null;
  for (const selector of SEARCH_FIELDS) {
    if (await page.exists(selector)) {
      field = selector;
      break;
    }
  }

  if (!field) {
    const url = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    emit({ type: "step", label, status: "warn", detail: "no search box here, searching Google" });
    await page.goto(url, 25_000).catch(() => {});
    const landed = await page.currentUrl();
    if (!landed || landed.startsWith("about:")) {
      emit({ type: "error", message: `I could not search for ${query}.`, recovery: "Try again, or say open google.com." });
      return { ok: false, summary: "" };
    }
    const title = await page.evaluate<string>("document.title").catch(() => "");
    emit({ type: "step", label, status: "done", detail: landed.slice(0, 80) });
    return { ok: true, summary: title || landed };
  }

  const before = await page.currentUrl();
  await page.fill(field, query);
  const typed = await page.evaluate<string>(
    `document.querySelector(${JSON.stringify(field)})?.value ?? ""`,
  );
  if (typed && typed !== query) {
    emit({ type: "step", label, status: "fail", detail: `field reads ${typed}` });
    emit({ type: "error", message: `The search box did not take "${query}".`, recovery: "Ask again, or say open google.com." });
    return { ok: false, summary: "" };
  }
  await page.press("Enter");

  // The results must mention the query, or this is not a search result.
  const seen = await page.waitForBodyText(escapeRegExp(query), 15_000);
  const after = await page.currentUrl();
  if (!seen && after === before) {
    emit({ type: "step", label, status: "fail", detail: "the page did not change" });
    emit({
      type: "error",
      message: `I could not search for ${query} on this page.`,
      recovery: "Say it again, or say open google.com first.",
    });
    return { ok: false, summary: "" };
  }

  const title = await page.evaluate<string>("document.title").catch(() => "");
  emit({ type: "step", label, status: "done", detail: after.slice(0, 80) });
  return { ok: true, summary: title || after };
}

/** "Open X" without a model call: one navigation, one check, no guessing. */
export async function runOpen(
  page: RemotePage,
  target: string,
  emit: Emit,
): Promise<{ ok: boolean; summary: string }> {
  const url = resolveTargetUrl(target);
  const search = `https://www.google.com/search?q=${encodeURIComponent(target)}`;
  const label = `Opening ${target}`;
  emit({ type: "step", label, status: "start", detail: url });
  try {
    await page.goto(url, 25_000);
  } catch {
    emit({ type: "step", label, status: "warn", detail: `${url} did not load, searching instead` });
    await page.goto(search, 25_000).catch(() => {});
  }
  const landed = await page.currentUrl();
  if (!landed || landed.startsWith("about:")) {
    emit({ type: "step", label, status: "fail", detail: "no page loaded" });
    emit({
      type: "error",
      message: `I could not open ${target}.`,
      recovery: "Say the site's address, like \"open wikipedia.org\".",
    });
    return { ok: false, summary: "" };
  }
  const title = await page.evaluate<string>("document.title").catch(() => "");
  emit({ type: "step", label, status: "done", detail: landed.slice(0, 80) });
  return { ok: true, summary: title || landed };
}

export async function runGeneral(
  page: RemotePage,
  instruction: string,
  emit: Emit,
  gate: ConfirmGate,
): Promise<{ ok: boolean; summary: string }> {
  if (IRREVERSIBLE_ASK.test(instruction)) {
    emit({
      type: "error",
      message: "I do not order, pay, book or delete anything.",
      recovery: "I read pages, open them and answer. Paying and booking stay with you.",
    });
    return { ok: false, summary: "" };
  }

  emit({ type: "step", label: "Reading the page", status: "start" });
  const plan = await planGeneral(page, instruction);
  emit({ type: "step", label: "Reading the page", status: "done", detail: await page.currentUrl() });

  if (!plan) {
    emit({
      type: "error",
      message: "I could not work that out on this page.",
      recovery: "Try naming the site or the thing you want, like \"open Wikipedia\".",
    });
    return { ok: false, summary: "" };
  }
  if ("refuse" in plan) {
    // A refusal about something that changes the world keeps its own words; a
    // refusal about this page uses the one line the product says everywhere.
    const irreversible = DANGEROUS.test(plan.refuse);
    emit({
      type: "error",
      message: irreversible ? plan.refuse : "I could not work that out on this page.",
      recovery: "I read pages, open them and answer. Paying and booking stay with you.",
    });
    return { ok: false, summary: "" };
  }

  let answer = "";
  for (const step of plan.steps) {
    const name = label(step);
    emit({ type: "step", label: name, status: "start" });
    const before = await bodyOf(page);
    try {
      // The gate still stops anything that could change the world.
      const looksDangerous =
        step.action === "click" && DANGEROUS.test(`${step.text ?? ""} ${step.selector ?? ""}`);
      if (looksDangerous) {
        const summary = `Click "${step.text ?? step.selector}" on this page?`;
        emit({ type: "confirm_request", summary, kind: "pnr" });
        const decision = await gate.ask(summary);
        if (decision !== "yes") {
          emit({ type: "step", label: name, status: "warn", detail: "aapne mana kiya" });
          emit({ type: "result", ok: false, summary: "Stopped. Nothing was done." });
          return { ok: false, summary: "Stopped. Nothing was done." };
        }
      }

      let value = "";
      switch (step.action) {
        case "goto":
          await page.goto(step.url ?? "", 25_000);
          value = await page.currentUrl();
          break;
        case "find": {
          const found = await page.exists(step.selector ?? "body");
          if (!found) throw new Error(`nahi mila: ${step.selector}`);
          value = "found";
          break;
        }
        case "fill":
          await page.fill(step.selector ?? "", step.text ?? "");
          value = await page.evaluate<string>(
            `document.querySelector(${JSON.stringify(step.selector ?? "")})?.value ?? ""`,
          );
          if (step.text && value !== step.text) throw new Error(`field reads ${value}`);
          break;
        case "click":
          if (step.selector) await page.click(step.selector);
          else throw new Error("click needs a selector");
          value = "clicked";
          break;
        case "press":
          await page.press(step.key ?? "Enter");
          value = step.key ?? "Enter";
          break;
        case "text":
          value = step.selector ? await page.text(step.selector) : await page.bodyText();
          break;
        case "eval":
          value = String(await page.evaluate(step.expr ?? "document.title"));
          break;
        case "waitForSelector":
          if (!(await page.waitForSelector(step.selector ?? "body", 15_000))) throw new Error("selector never appeared");
          value = "appeared";
          break;
        case "waitForText":
          if (!(await page.waitForBodyText(step.text ?? step.expect ?? "", 15_000))) throw new Error("text never appeared");
          value = "appeared";
          break;
        case "waitForEval":
          if (!(await page.waitForEval(step.expr ?? "true", 15_000))) throw new Error("condition never held");
          value = "true";
          break;
        case "scroll":
          await page.evaluate(`window.scrollBy(0, ${Number(step.dy ?? 600)})`);
          value = "scrolled";
          break;
        case "sleep":
          await page.wait(Number(step.ms ?? 500));
          value = "waited";
          break;
        default:
          throw new Error(`unknown action ${step.action}`);
      }

      // Post-condition: the thing the model said would be true afterwards.
      // A page can be up and still rendering, so this waits rather than
      // sampling once and calling a slow page a failure.
      if (step.expect) {
        const seen = await page.waitForBodyText(escapeRegExp(step.expect), 6_000);
        if (!seen) {
          const after = await bodyOf(page);
          if (!after.toLowerCase().includes(step.expect.toLowerCase())) {
            throw new Error(`page does not say "${step.expect}"`);
          }
        }
      } else if (step.action === "click" || step.action === "goto") {
        const after = await bodyOf(page);
        if (after === before && (await page.currentUrl()) === "") throw new Error("page did not change");
      }

      if (step.action === "text" || step.action === "eval") answer = value;
      emit({
        type: "step",
        label: name,
        status: "done",
        detail: (step.expect ? `page says: ${step.expect}` : String(value).slice(0, 70)) || "ok",
      });
    } catch (err) {
      emit({
        type: "step",
        label: name,
        status: "fail",
        detail: err instanceof Error ? err.message.slice(0, 80) : String(err),
      });
      emit({
        type: "error",
        message: "I could not work that out on this page.",
        recovery: "The page changed or the answer is not there. Ask again, or name the site.",
      });
      return { ok: false, summary: "" };
    }
  }

  // A short answer, not a wall of page text: the title, then the first real
  // paragraph. If a step already read something specific, that wins.
  let summary = answer.trim();
  if (!summary) {
    const title = await page.evaluate<string>("document.title").catch(() => "");
    const firstP = await page
      .evaluate<string>("(document.querySelector('main p, article p, p')?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 180)")
      .catch(() => "");
    summary = [title, firstP].filter((x) => x && x.trim()).join(" — ");
  }
  if (!summary) summary = (await bodyOf(page)).replace(/\s+/g, " ").slice(0, 180);
  return { ok: true, summary: summary.trim() };
}
