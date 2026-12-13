/**
 * Snapshot tests. The real pages the agent drives are saved in fixtures/, so a
 * site change shows up here as a failing test instead of a failing demo.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BrowserBox } from "../src/browser.js";
import { firstMatch, INPUT_LADDER, BUTTON_LADDER, meaningfulLines, summarize } from "../src/adapters/pnr.js";
import { PlaywrightPage } from "../src/page.js";

const read = (name: string) => readFileSync(`fixtures/${name}`, "utf8");

test("the PNR search page still has an input and a submit the ladder can find", async () => {
  const box = new BrowserBox({ headless: true });
  const raw = await box.page();
  await raw.setContent(read("pnr-search.html"), { waitUntil: "domcontentloaded" });
  const page = new PlaywrightPage(raw);
  const input = await firstMatch(page, INPUT_LADDER);
  const button = await firstMatch(page, BUTTON_LADDER);
  assert.ok(input, "PNR input not found by any rung of the ladder");
  assert.ok(button, "submit button not found by any rung of the ladder");
  const placeholder = await raw.getAttribute(input!, "placeholder");
  assert.match(placeholder ?? "", /PNR/i);
  await box.close();
});

test("a result page is read back without navigation junk", () => {
  const lines = meaningfulLines(read("pnr-result.txt"));
  const summary = summarize(lines);
  assert.ok(summary.length > 0, "nothing was read back");
  assert.ok(!/DOWNLOAD APP|Privacy Policy|ixigo/.test(summary), `junk leaked into the readback: ${summary}`);
  assert.match(summary, /PNR|train|Flushed|Chart/i);
});

test("a train status page reads back the running line, not the page title", () => {
  const body = read("train-result.txt");
  const lines = meaningfulLines(body);
  const running = lines.find((l) => /^(Yet to start|Running|Reached|Departed|Not started)/i.test(l) || /Late by \d/i.test(l));
  assert.ok(running, "running-status line not found in the saved page");
  assert.ok(!/^12951 Train running status/i.test(running!), "the page title must never be read back as the status");
});
