/**
 * Measures the generic mode on sites it has never seen.
 *
 *   tsx src/generic/measure.ts --runs 3 --sites 0,1,2,3
 *
 * For every run it records two independent verdicts:
 *   - what the mode claimed (result ok)
 *   - what is actually true, checked by a plain Playwright query written here in
 *     the harness and never used by the mode
 * A run counts as a success only when both are true. The gap between the two
 * columns is the honest number.
 */
import { chromium, type Page } from "playwright-core";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import type { Event } from "../types.js";
import { runGeneric } from "./index.js";

interface Site {
  kind: string;
  url: string;
  task: string;
  truth: (page: Page) => Promise<string>;
}

const flat = (s: string) => s.replace(/\s+/g, " ").trim();

const firstParagraph = (page: Page, min = 60) =>
  page.evaluate((n) => {
    const p = [...document.querySelectorAll("p")].find((el) => (el as HTMLElement).innerText.trim().length > n);
    return (p as HTMLElement | undefined)?.innerText ?? "";
  }, min).then(flat);

const SITES: Site[] = [
  {
    kind: "news",
    url: "https://news.ycombinator.com",
    task: "top story ka title padho",
    truth: async (page) => page.evaluate(() => document.querySelector(".titleline a")?.textContent ?? "").then(flat),
  },
  {
    kind: "encyclopedia",
    url: "https://en.wikipedia.org/wiki/Indian_Railways",
    task: "pehla sentence padho",
    truth: async (page) =>
      page
        .evaluate(() => {
          const p = [...document.querySelectorAll("#mw-content-text p")].find((el) => (el as HTMLElement).innerText.trim().length > 80);
          const text = (p as HTMLElement | undefined)?.innerText ?? "";
          const sentence = text.match(/^(.{20,320}?[.!?])(\s|$)/);
          return sentence?.[1] ?? text.slice(0, 200);
        })
        .then(flat),
  },
  { kind: "government", url: "https://mausam.imd.gov.in", task: "page ka pehla sentence padho", truth: async (page) => firstParagraph(page) },
  {
    kind: "booking",
    url: "https://www.confirmtkt.com/train-running-status/12951",
    task: "train ka running status padho",
    truth: async (page) =>
      page
        .evaluate(() => {
          const text = (document.body?.innerText ?? "").replace(/[ \t]+/g, " ");
          const line = text
            .split("\n")
            .map((l) => l.trim())
            .find((l) => /(yet to start|has reached|reached |departed|running late|late by \d)/i.test(l));
          return line ?? "";
        })
        .then(flat),
  },
  {
    kind: "shop",
    url: "https://books.toscrape.com",
    task: "pehli book ka title padho",
    truth: async (page) =>
      page
        .evaluate(() => {
          const a = document.querySelector(".product_pod h3 a");
          return a?.getAttribute("title") ?? a?.textContent ?? "";
        })
        .then(flat),
  },
  {
    kind: "bank",
    url: "https://www.rbi.org.in",
    task: "page par likha aaj ka date padho",
    truth: async (page) =>
      page
        .evaluate(() => {
          const text = (document.body?.innerText ?? "").replace(/[ \t]+/g, " ");
          const line = text
            .split("\n")
            .map((l) => l.trim())
            .find((l) => /\d{1,2}:\d{2}:\d{2}\s*(AM|PM)/i.test(l) || /\b\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(l));
          return line ?? "";
        })
        .then(flat),
  },
  {
    kind: "blog",
    url: "https://simonwillison.net",
    task: "latest post ka title padho",
    truth: async (page) =>
      page
        .evaluate(() => {
          const titled = document.querySelector(".entry-title a, h2.entry-title a, h3 a");
          if (titled) return titled.textContent ?? "";
          const links = [...document.querySelectorAll("a")].filter((a) => !a.closest("nav, header, footer, aside"));
          const hit = links.find((a) => (a.textContent ?? "").trim().length > 20);
          return hit?.textContent ?? "";
        })
        .then(flat),
  },
  {
    kind: "paper",
    url: "https://arxiv.org/abs/1706.03762",
    task: "paper ka title padho",
    truth: async (page) => page.evaluate(() => (document.querySelector("h1.title")?.textContent ?? "").replace(/^Title:\s*/i, "")).then(flat),
  },
];

const arg = (name: string, fallback = "") => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : (process.argv[i + 1] ?? fallback);
};

const runs = Number(arg("runs", "3"));
const which = arg("sites", SITES.map((_, i) => i).join(",")).split(",").map(Number);
const out = arg("out", "artifacts/generic/measure.json");
mkdirSync("artifacts/generic", { recursive: true });

const norm = (s: string) => flat(s).toLowerCase().replace(/[’'`"“”]/g, "").replace(/\s+/g, " ");
const matches = (answer: string, truth: string) => {
  const a = norm(answer);
  const t = norm(truth);
  if (!a || !t || t.length < 8) return false;
  return a.includes(t) || t.includes(a) || a.slice(0, 40) === t.slice(0, 40);
};

const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ locale: "en-IN", timezoneId: "Asia/Kolkata", viewport: { width: 1280, height: 900 } });

const results: unknown[] = [];
for (const index of which) {
  const site = SITES[index];
  for (let run = 1; run <= runs; run += 1) {
    const page = await context.newPage();
    const events: Event[] = [];
    const started = Date.now();
    let outcome: { ok: boolean; summary: string; verified: number; attempted: number; failedStep?: string } = { ok: false, summary: "", verified: 0, attempted: 0 };
    try {
      outcome = await runGeneric(page, site.task, (e) => events.push(e), { url: site.url });
    } catch (err) {
      outcome = { ok: false, summary: `threw: ${err instanceof Error ? err.message : String(err)}`, verified: 0, attempted: 0 };
    }
    const ms = Date.now() - started;
    let truth = "";
    try {
      truth = await site.truth(page);
    } catch {
      truth = "";
    }
    const answer = outcome.ok ? outcome.summary.replace(/^[^:]+:\s*/, "") : "";
    const correct = outcome.ok && matches(answer, truth);
    const row = {
      site: index,
      kind: site.kind,
      url: site.url,
      task: site.task,
      run,
      engineSaysOk: outcome.ok,
      correct,
      ms,
      answer: answer.slice(0, 160),
      truth: truth.slice(0, 160),
      failedStep: outcome.failedStep ?? null,
      error: events.find((e) => e.type === "error")?.message ?? null,
    };
    results.push(row);
    console.log(`${correct ? "PASS" : outcome.ok ? "WRONG" : "FAIL"}  ${site.kind.padEnd(13)} run ${run}  ${String(ms).padStart(5)}ms  ${answer.slice(0, 70) || row.error || ""}`);
    await page.close();
  }
}

await browser.close();

let all: { generatedAt: string; runs: number; results: unknown[] } = { generatedAt: new Date().toISOString(), runs, results: [] };
if (existsSync(out)) {
  try {
    const prev = JSON.parse(readFileSync(out, "utf8")) as typeof all;
    all = { generatedAt: new Date().toISOString(), runs, results: [...prev.results, ...results] };
  } catch {
    all = { generatedAt: new Date().toISOString(), runs, results };
  }
} else {
  all = { generatedAt: new Date().toISOString(), runs, results };
}
writeFileSync(out, JSON.stringify(all, null, 2));
appendFileSync("artifacts/generic/measure.log", results.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log(`\n${results.length} runs written to ${out}`);
