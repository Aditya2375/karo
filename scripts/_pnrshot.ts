import { spawn } from "node:child_process";
import { chromium } from "playwright-core";
const PORT = 8832;
const server = spawn("./node_modules/.bin/tsx", ["src/server.ts"], { env: { ...process.env, PORT: String(PORT), KARO_HEADLESS: "1" }, stdio: "ignore", detached: true });
for (let i = 0; i < 60; i += 1) { try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--no-sandbox"] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto(`http://127.0.0.1:${PORT}/?live=ws://127.0.0.1:${PORT}/ws`, { waitUntil: "networkidle" });
await p.click("#type-toggle").catch(() => {});
await p.fill("#typed-input", "PNR check kar do, 4447617577");
await p.click("#typed-run");
await p.waitForTimeout(2000);
await p.click("#gate-confirm").catch(() => {});
await p.waitForTimeout(9000);
await p.screenshot({ path: "artifacts/ui-pnr-done.png" });
await b.close();
try { process.kill(-server.pid!, "SIGKILL"); } catch { server.kill("SIGKILL"); }
