/**
 * Records the demo path against the real page, side by side with the Chrome
 * window the engine is driving. Two videos, stitched into one.
 */
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { mkdirSync, rmSync } from "node:fs";
import { Agent } from "../src/agent.js";
import { attachSocket, buildApp } from "../src/app.js";
import { loadEnv, loadProfile } from "../src/config.js";

loadEnv();
const PORT = 8812;
const dir = "artifacts/recording2";
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const profile = loadProfile();
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--no-sandbox"] });

// Two contexts, so each surface records its own video.
const uiCtx = await browser.newContext({ viewport: { width: 1000, height: 800 }, recordVideo: { dir: `${dir}/ui`, size: { width: 1000, height: 800 } } });
const agentCtx = await browser.newContext({ viewport: { width: 1000, height: 800 }, recordVideo: { dir: `${dir}/agent`, size: { width: 1000, height: 800 } } });
const agentPage = await agentCtx.newPage();
const uiPage = await uiCtx.newPage();

const agent = new Agent({ baseUrl: `http://127.0.0.1:${PORT}`, headless: true, profile: profile.electricity, page: agentPage });
const server = createServer(buildApp(agent, profile));
attachSocket(server, agent);
await new Promise<void>((r) => server.listen(PORT, r));

const hold = (ms: number) => uiPage.waitForTimeout(ms);

await uiPage.goto(`http://127.0.0.1:${PORT}/?live=ws://127.0.0.1:${PORT}/ws`, { waitUntil: "networkidle" });
await hold(2500);

async function run(text: string, waitMs = 9000) {
  await uiPage.click("#type-toggle", { timeout: 4000 }).catch(() => {});
  await uiPage.fill("#typed-input", text, { timeout: 4000 }).catch(() => {});
  await uiPage.click("#typed-run", { timeout: 4000 }).catch(() => {});
  await hold(waitMs);
}

async function confirmAtGate(waitMs: number) {
  await uiPage.waitForSelector("#gate-layer:not([hidden])", { timeout: 15000 }).catch(() => {});
  await hold(1200);
  await uiPage.click("#gate-confirm", { timeout: 6000 }).catch((e) => console.log("gate click:", String(e).slice(0, 80)));
  await hold(waitMs);
}

// 1. train status on the real site
await run("12951 train kahan hai", 11000);
await hold(1500);

// 2. the money path, gate and all
await run("bijli ka bill bhar do, 840 rupaye", 7000);
await confirmAtGate(7000);

// 3. PNR
await run("PNR check kar do, 4447617577", 6000);
await confirmAtGate(9000);

await uiCtx.close().catch(() => {});
await agentCtx.close().catch(() => {});
await browser.close().catch(() => {});
server.close();
console.log("recorded into", dir);
