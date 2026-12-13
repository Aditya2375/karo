/**
 * Records the demo path as a video, so a dead venue network cannot end the pitch.
 * Writes artifacts/recording/*.webm, then the README points at the mp4 built from it.
 */
import { chromium } from "playwright-core";
import { mkdirSync, rmSync } from "node:fs";
import { ConfirmGate } from "../src/gate.js";
import { runPnr } from "../src/adapters/pnr.js";
import { runTrain } from "../src/adapters/train.js";
import { runBill } from "../src/adapters/bill.js";
import { loadEnv, loadProfile } from "../src/config.js";
import { PlaywrightPage } from "../src/page.js";
import { createServer } from "node:http";
import { Agent } from "../src/agent.js";
import { attachSocket, buildApp } from "../src/app.js";
import type { Event } from "../src/types.js";

loadEnv();
const PORT = 5180;
const dir = "artifacts/recording";
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--no-sandbox"] });
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  locale: "en-IN",
  timezoneId: "Asia/Kolkata",
  recordVideo: { dir, size: { width: 1280, height: 800 } },
});
const rawPage = await context.newPage();
const page = new PlaywrightPage(rawPage);

let currentCaption = "";
setInterval(() => {
  if (currentCaption) void rawPage.evaluate(injectCaption, currentCaption).catch(() => {});
}, 500);

function injectCaption(t: string) {
  let bar = document.getElementById("karo-caption");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "karo-caption";
    Object.assign(bar.style, {
      position: "fixed", left: "0", right: "0", bottom: "0", zIndex: "2147483647",
      background: "rgba(10,11,13,.92)", color: "#eceae5", padding: "14px 22px",
      font: "500 16px ui-sans-serif, system-ui, sans-serif", letterSpacing: ".2px",
      borderTop: "1px solid #2b2f38",
    });
    document.body.appendChild(bar);
  }
  bar.textContent = t;
}

async function caption(text: string) {
  currentCaption = text;
  await rawPage
    .evaluate((t: string) => {
      let bar = document.getElementById("karo-caption");
      if (!bar) {
        bar = document.createElement("div");
        bar.id = "karo-caption";
        Object.assign(bar.style, {
          position: "fixed", left: "0", right: "0", bottom: "0", zIndex: "2147483647",
          background: "rgba(10,11,13,.92)", color: "#eceae5", padding: "14px 22px",
          font: "500 16px ui-sans-serif, system-ui, sans-serif", letterSpacing: ".2px",
          borderTop: "1px solid #2b2f38",
        });
        document.body.appendChild(bar);
      }
      bar.textContent = t;
    }, text)
    .catch(() => {});
}

const emit = (e: Event) => {
  if (e.type === "step") void caption(`Karo · ${e.label}${e.detail ? ` — ${e.detail}` : ""}`);
  if (e.type === "speak") void caption(`Karo bolta hai: ${e.text}`);
  if (e.type === "confirm_request") void caption(`CONFIRM GATE · ${e.summary} — "haan" bolo ya button dabao`);
  if (e.type === "result") void caption(`Ho gaya · ${e.summary}`);
  if (e.type === "error") void caption(`Ruka · ${e.message}`);
  if (e.type !== "step") console.log(e.type, "::", "summary" in e ? e.summary : "text" in e ? e.text : "");
};

const profile = loadProfile();
// Run the bill service in this process so the recording uses the same confirm
// gate the demo does. A token minted anywhere else would (correctly) 403.
const agent = new Agent({ baseUrl: `http://localhost:${PORT}`, headless: true, profile: profile.electricity });
const local = createServer(buildApp(agent, profile));
attachSocket(local, agent);
await new Promise<void>((resolve) => local.listen(PORT, resolve));
const gate = agent.gate;
const autoYes = (g: ConfirmGate) => (e: Event) => {
  emit(e);
  if (e.type === "confirm_request") setTimeout(() => g.click("yes"), 900);
};

const hold = (ms: number) => rawPage.waitForTimeout(ms);

await caption("Karo · bolo, ho jayega. You say the task in Hinglish. A real Chrome window does it.");
await rawPage.goto("data:text/html,<body style='margin:0;background:%230a0b0d'></body>");
await hold(2600);

await caption("Task 1 · \"12951 train kahan hai\" — a real site, live data, no login, no account");
await hold(2200);
console.log("== train");
await runTrain(page, "12951", autoYes(gate));
await caption("Karo reads it back in Hinglish. Nothing was typed by a human.");
await hold(3000);

await caption("Task 2 · \"bijli ka bill bhar do, 840 rupaye\" — the money path, and the gate");
await hold(2200);
console.log("== bill");
await runBill(page, `http://localhost:${PORT}`, profile.electricity, gate, autoYes(gate), 840);
await caption("The gate is not a dialog. A yes mints a single-use token, and the biller refuses a payment without one.");
await hold(3400);

await caption("Task 3 · \"PNR check kar do\" — the number is read back digit by digit before the site is touched");
await hold(2200);
console.log("== pnr");
await runPnr(page, "4658384611", autoYes(gate));
await caption("Karo · reads real sites, never books, never pays a real biller. github.com/Aditya2375/karo");
await hold(3400);

await context.close();
await browser.close();
await agent.close();
local.close();
console.log("video in", dir);
