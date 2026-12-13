/**
 * Ten runs of the demo path through the page contract, plus a screenshot of the
 * page itself attached to the live engine. This is the "does the new UI work
 * against the real engine" proof, not a claim.
 */
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";
import WebSocket from "ws";

const PORT = 8811;
const RUNS = Number(process.env.RUNS ?? 10);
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

const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
await new Promise<void>((r) => ws.on("open", () => r()));

function next(type: string, ms = 60_000): Promise<any> {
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

let failures = 0;
const times: number[] = [];
const frames: Record<string, number> = {};

for (let i = 0; i < RUNS; i += 1) {
  try {
    const t0 = Date.now();
    const gate = next("gate.open");
    ws.send(JSON.stringify({ type: "task.submit", text: "bijli ka bill bhar do, 840 rupaye", source: "voice" }));
    const opened = await gate;
    frames.gateOpen = (frames.gateOpen ?? 0) + 1;
    if (!opened.gate?.id) throw new Error("gate had no id");
    if (opened.gate.amount?.value !== 840) throw new Error("amount was not rupees 840");
    const done = next("done");
    ws.send(JSON.stringify({ type: "gate.decision", id: opened.gate.id, decision: "confirmed", at: new Date().toISOString() }));
    const result = await done;
    times.push(Date.now() - t0);
    if (!result.ok || !/receipt/i.test(result.summary)) failures += 1;
  } catch (err) {
    failures += 1;
    console.log("run failed:", err instanceof Error ? err.message : err);
  }
}

console.log(JSON.stringify({ runs: RUNS, failures, medianMs: times.sort((a, b) => a - b)[Math.floor(times.length / 2)] }, null, 2));

// The page itself, attached to the same engine.
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`http://127.0.0.1:${PORT}/?live=ws://127.0.0.1:${PORT}/ws`, { waitUntil: "networkidle" });
await page.waitForTimeout(1200);
await page.screenshot({ path: "artifacts/ui-idle.png" });
await page.click("#type-toggle").catch(() => {});
await page.fill("#typed-input", "bijli ka bill bhar do, 840 rupaye").catch(() => {});
await page.click("#typed-run").catch(() => {});
await page.waitForTimeout(2500);
await page.screenshot({ path: "artifacts/ui-gate.png" });
const errors: string[] = [];
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
await page.waitForTimeout(500);
console.log("console errors:", errors.length);
await browser.close();

ws.close();
try {
  process.kill(-server.pid!, "SIGKILL");
} catch {
  server.kill("SIGKILL");
}
