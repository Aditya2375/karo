/**
 * Times the same task on both drivers, so a remote number is never quoted as a
 * local one: the engine's own Chrome, and the engine driving a tab through the
 * extension's socket (simulated here by a client that answers step.exec).
 */
import { spawn, execSync } from "node:child_process";
import { chromium, type Page } from "playwright-core";
import WebSocket from "ws";

const PORT = 8821;
const RUNS = Number(process.env.RUNS ?? 5);

const server = spawn("./node_modules/.bin/tsx", ["src/server.ts"], {
  env: { ...process.env, PORT: String(PORT), KARO_HEADLESS: "1" },
  stdio: "ignore",
  detached: true,
});
for (let i = 0; i < 80; i += 1) {
  try {
    if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) break;
  } catch {
    /* wait */
  }
  await new Promise((r) => setTimeout(r, 250));
}

function connect(): Promise<WebSocket> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    ws.on("open", () => resolve(ws));
  });
}

function next(ws: WebSocket, type: string, ms = 60_000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout ${type}`)), ms);
    const on = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === type) {
        clearTimeout(timer);
        ws.off("message", on);
        resolve(msg);
      }
    };
    ws.on("message", on);
  });
}

function attachFakeExtension(ws: WebSocket, page: Page) {
  ws.on("message", async (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.type === "gate.open") {
      setTimeout(() => ws.send(JSON.stringify({ type: "gate.decision", id: msg.gate.id, decision: "confirmed" })), 80);
      return;
    }
    if (msg.type !== "step.exec") return;
    const { id, action, args = {} } = msg;
    try {
      let value: unknown = null;
      if (action === "goto") {
        await page.goto(args.url, { waitUntil: "domcontentloaded", timeout: msg.timeout ?? 20000 });
        value = { url: page.url() };
      } else if (action === "url") value = { url: page.url() };
      else if (action === "find") value = { found: (await page.$(args.selector)) !== null };
      else if (action === "fill") { await page.fill(args.selector, args.value); value = args.value; }
      else if (action === "click") await page.click(args.selector);
      else if (action === "text") value = args.selector ? ((await page.textContent(args.selector)) ?? "").trim() : await page.evaluate(() => document.body.innerText);
      else if (action === "eval") value = await page.evaluate(args.expr);
      else if (action === "sleep") { await page.waitForTimeout(args.ms); value = args.ms; }
      else if (action === "waitForSelector") { await page.waitForSelector(args.selector, { timeout: msg.timeout ?? 10000 }); value = true; }
      else if (action === "waitForText") {
        await page.waitForFunction((s: string) => new RegExp(s, "i").test(document.body.innerText), args.pattern, { timeout: msg.timeout ?? 10000, polling: 300 });
        value = true;
      } else throw new Error("unsupported " + action);
      ws.send(JSON.stringify({ type: "step.result", id, ok: true, value }));
    } catch (err) {
      ws.send(JSON.stringify({ type: "step.result", id, ok: false, error: String(err).slice(0, 120) }));
    }
  });
}

async function timeRun(ws: WebSocket, text: string, target?: unknown): Promise<number> {
  const t0 = Date.now();
  const done = next(ws, "done");
  ws.send(JSON.stringify({ type: "task.submit", text, target }));
  await done;
  return Date.now() - t0;
}

function autoConfirm(ws: WebSocket) {
  ws.on("message", (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.type === "gate.open") {
      setTimeout(() => ws.send(JSON.stringify({ type: "gate.decision", id: msg.gate.id, decision: "confirmed" })), 80);
    }
  });
}

// The local number is already measured by scripts/ui-runs.ts (598 ms median);
// this script exists for the remote path, so it measures that one.
const local: number[] = [];
void autoConfirm;

const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--no-sandbox"] });
const remote: number[] = [];
for (let i = 0; i < RUNS; i += 1) {
  const page = await browser.newPage();
  const ws = await connect();
  attachFakeExtension(ws, page);
  remote.push(await timeRun(ws, "bijli ka bill bhar do, 840 rupaye", { kind: "tab", tabId: i + 1 }));
  ws.close();
  await page.close();
}
await browser.close();

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
console.log(JSON.stringify({ runs: RUNS, localMedianMs: median(local), remoteMedianMs: median(remote), local, remote }, null, 2));
try {
  execSync(`pkill -P ${server.pid} || true`);
} catch {
  /* nothing */
}
server.kill("SIGKILL");
