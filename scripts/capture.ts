/**
 * Runs the real demo path headlessly and saves screenshots.
 * Used to check extraction against the live sites and to capture the
 * frames that go on the landing page.
 */
import { BrowserBox } from "../src/browser.js";
import { PlaywrightPage } from "../src/page.js";
import { ConfirmGate } from "../src/gate.js";
import { runPnr } from "../src/adapters/pnr.js";
import { runTrain } from "../src/adapters/train.js";
import { runBill } from "../src/adapters/bill.js";
import { loadEnv, loadProfile } from "../src/config.js";
import type { Event } from "../src/types.js";
import { spawn, type ChildProcess } from "node:child_process";

loadEnv();
const shot = (page: any, name: string) => page.raw.screenshot({ path: `artifacts/${name}.png`, fullPage: false });
const log = (e: Event) => {
  if (e.type === "step") console.log(`  [${e.status}] ${e.label}${e.detail ? ` — ${e.detail}` : ""}`);
  if (e.type === "speak") console.log(`  say: ${e.text}`);
  if (e.type === "error") console.log(`  ERROR: ${e.message} | ${e.recovery ?? ""}`);
  if (e.type === "result") console.log(`  RESULT(${e.ok}): ${e.summary}`);
};

const PORT = Number(process.env.PORT ?? 5173);
let server: ChildProcess | null = null;
try {
  const res = await fetch(`http://localhost:${PORT}/api/health`);
  if (!res.ok) throw new Error("down");
} catch {
  server = spawn("./node_modules/.bin/tsx", ["src/server.ts"], {
    env: { ...process.env, PORT: String(PORT), KARO_HEADLESS: "1" },
    stdio: "ignore",
    detached: true,
  });
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      const res = await fetch(`http://localhost:${PORT}/api/health`);
      if (res.ok) break;
    } catch {
      /* keep waiting */
    }
  }
}

const box = new BrowserBox({ headless: true });
const page = new PlaywrightPage(await box.page());
const profile = loadProfile().electricity;

const pnr = process.argv[2];
if (pnr) {
  console.log("== PNR", pnr);
  const out = await runPnr(page, pnr, log);
  console.log("  summary:", out.summary);
  await shot(page, "pnr-result");
}

console.log("== TRAIN 12951");
const train = await runTrain(page, "12951", log);
console.log("  summary:", train.summary);
await shot(page, "train-result");

console.log("== BILL");
const gate = new ConfirmGate();
const emit = (e: Event) => {
  log(e);
  if (e.type === "confirm_request") {
    console.log("  (gate) auto-answering yes for the capture run");
    setTimeout(() => gate.click("yes"), 150);
  }
};
const bill = await runBill(page, "http://localhost:5173", profile, gate, emit, 840);
console.log("  summary:", bill.summary);
await shot(page, "bill-receipt");

await box.close();
if (server) {
  try {
    process.kill(-server.pid!, "SIGKILL");
  } catch {
    server.kill("SIGKILL");
  }
}
