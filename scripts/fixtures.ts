/** Saves the real pages the agent drives, so tests can run without the network. */
import { writeFileSync } from "node:fs";
import { BrowserBox } from "../src/browser.js";

const box = new BrowserBox({ headless: true });
const page = await box.page();

await page.goto("https://www.confirmtkt.com/pnr-status", { waitUntil: "domcontentloaded", timeout: 30_000 });
await page.waitForTimeout(1500);
writeFileSync("fixtures/pnr-search.html", await page.content());

await page.fill("#pnr-input-desktop", "4658384611");
await page.click("#pnr-btn-desktop");
await page.waitForTimeout(6000);
writeFileSync("fixtures/pnr-result.html", await page.content());
writeFileSync("fixtures/pnr-result.txt", await page.evaluate(() => document.body.innerText));

await page.goto("https://www.confirmtkt.com/train-running-status/12951", { waitUntil: "domcontentloaded", timeout: 30_000 });
await page.waitForTimeout(4000);
writeFileSync("fixtures/train-result.html", await page.content());
writeFileSync("fixtures/train-result.txt", await page.evaluate(() => document.body.innerText));

await box.close();
console.log("fixtures written");
