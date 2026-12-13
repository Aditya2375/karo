/**
 * Runs the generic mode on its own, without the server or the front end.
 *
 *   npx tsx src/generic/cli.ts --url https://news.ycombinator.com \
 *     --task "top story ka title padho"
 *
 * --headless for the measurement, headed (default) to watch it work.
 */
import { BrowserBox } from "../browser.js";
import { loadEnv } from "../config.js";
import type { Event } from "../types.js";
import { runGeneric } from "./index.js";

function arg(name: string, fallback = ""): string {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : (process.argv[i + 1] ?? fallback);
}

loadEnv();

const url = arg("url");
const task = arg("task");
const headless = process.argv.includes("--headless");
const json = process.argv.includes("--json");

if (!task) {
  console.error('usage: tsx src/generic/cli.ts --url <url> --task "<instruction>" [--headless] [--json]');
  process.exit(2);
}

const events: Event[] = [];
const t0 = Date.now();
const emit = (event: Event) => {
  events.push(event);
  if (json) return;
  const stamp = `+${String(Date.now() - t0).padStart(5)}ms`;
  if (event.type === "step") console.log(`${stamp} [${event.status}] ${event.label}${event.detail ? ` — ${event.detail}` : ""}`);
  else if (event.type === "speak") console.log(`  ~ ${event.text}`);
  else if (event.type === "result") console.log(`  = ${event.summary}`);
  else if (event.type === "error") console.log(`  ! ${event.message}${event.recovery ? ` | ${event.recovery}` : ""}`);
};

const box = new BrowserBox({ headless });
const started = Date.now();
let outcome;
try {
  const page = await box.page();
  outcome = await runGeneric(page, task, emit, { url });
} finally {
  await box.close();
}

const summary = { url, task, headless, ms: Date.now() - started, ...outcome, events };
if (json) console.log(JSON.stringify(summary, null, 2));
else console.log(`\n${outcome.ok ? "OK" : "FAIL"} · ${outcome.verified}/${outcome.attempted} steps verified · ${summary.ms} ms`);
process.exit(outcome.ok ? 0 : 1);
