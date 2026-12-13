/**
 * The general path through the page contract: a free-form instruction that is
 * none of the three built-in tasks, planned by the model, executed step by step.
 * Needs KARO_LLM_* set.
 */
import { spawn } from "node:child_process";
import WebSocket from "ws";

const PORT = 8851;
const server = spawn("./node_modules/.bin/tsx", ["src/server.ts"], {
  env: { ...process.env, PORT: String(PORT), KARO_HEADLESS: "1" },
  stdio: "ignore",
  detached: true,
});
for (let i = 0; i < 80; i += 1) {
  try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 250));
}

const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
await new Promise<void>((r) => ws.on("open", () => r()));

const frames: any[] = [];
ws.on("message", (raw) => frames.push(JSON.parse(String(raw))));

ws.send(JSON.stringify({ type: "task.submit", text: "Wikipedia khol do", source: "typed" }));
await new Promise((r) => setTimeout(r, 20000));

const steps = frames.filter((f) => f.type === "step.start" || f.type === "step.verify");
const done = frames.find((f) => f.type === "done");
const error = frames.find((f) => f.type === "error");
console.log(JSON.stringify({
  steps: steps.map((s) => `${s.type === "step.start" ? "start" : s.ok ? "ok" : "FAIL"} ${s.label ?? s.id}`),
  done: done ? { ok: done.ok, summary: String(done.summary).slice(0, 120) } : null,
  error: error ? error.message : null,
}, null, 2));

ws.close();
try { process.kill(-server.pid!, "SIGKILL"); } catch { server.kill("SIGKILL"); }
