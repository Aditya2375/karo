/**
 * Measures the two numbers the deck is allowed to claim:
 *  - does the local demo path run ten times in a row without a failure
 *  - end of speech to first visible action, at the median
 */
import { spawn } from "node:child_process";
import WebSocket from "ws";

const PORT = 5202;
const RUNS = Number(process.env.RUNS ?? 10);

const server = spawn("./node_modules/.bin/tsx", ["src/server.ts"], {
  env: { ...process.env, PORT: String(PORT), KARO_HEADLESS: "1" },
  stdio: "ignore",
  detached: true,
});
for (let i = 0; i < 60; i += 1) {
  try {
    if ((await fetch(`http://localhost:${PORT}/api/health`)).ok) break;
  } catch {
    /* wait */
  }
  await new Promise((r) => setTimeout(r, 250));
}

const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
await new Promise<void>((r) => ws.on("open", () => r()));

function next(type: string, ms = 60_000): Promise<{ msg: any; at: number }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout ${type}`)), ms);
    const on = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === type) {
        clearTimeout(timer);
        ws.off("message", on);
        resolve({ msg, at: Date.now() });
      }
    };
    ws.on("message", on);
  });
}

/** The first step that actually changed the page: the browser has the site up. */
function nextStepDone(ms: number): Promise<{ msg: any; at: number }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout step done")), ms);
    const on = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "step" && msg.status === "done" && /page khol/.test(msg.label)) {
        clearTimeout(timer);
        ws.off("message", on);
        resolve({ msg, at: Date.now() });
      }
    };
    ws.on("message", on);
  });
}

const firstActions: number[] = [];
let failures = 0;

for (let i = 0; i < RUNS; i += 1) {
  try {
    const t0 = Date.now();
    const first = nextStepDone(20_000);
    ws.send(JSON.stringify({ type: "say", text: "bijli ka bill bhar do, 840 rupaye" }));
    const action = await first;
    firstActions.push(action.at - t0);
    await next("confirm_request");
    const result = next("result");
    ws.send(JSON.stringify({ type: "confirm", decision: "yes" }));
    const done = await result;
    if (!done.msg.ok || !/receipt/i.test(done.msg.summary)) failures += 1;
  } catch {
    failures += 1;
  }
}

const sorted = [...firstActions].sort((a, b) => a - b);
const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
console.log(JSON.stringify({
  runs: RUNS,
  failures,
  firstActionMs: { median, min: sorted[0], max: sorted.at(-1) },
}, null, 2));

ws.close();
try {
  process.kill(-server.pid!, "SIGKILL");
} catch {
  server.kill("SIGKILL");
}
