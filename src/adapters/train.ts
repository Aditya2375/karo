import type { Page } from "playwright-core";
import type { Emit } from "../types.js";
import { meaningfulLines } from "./pnr.js";

export async function runTrain(page: Page, train: string, emit: Emit): Promise<{ ok: boolean; summary: string }> {
  emit({ type: "step", label: `Train ${train} ka live status`, status: "start" });
  await page.goto(`https://www.confirmtkt.com/train-running-status/${train}`, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  const deadline = Date.now() + 20_000;
  let body = "";
  while (Date.now() < deadline) {
    await page.waitForTimeout(800);
    body = await page.evaluate(() => document.body.innerText);
    if (/Yet to start|Running|Reached|Last Updated|Departed/i.test(body)) break;
  }
  emit({ type: "step", label: `Train ${train} ka live status`, status: "done" });

  const lines = meaningfulLines(body);
  const running = lines.find((l) => /^(Yet to start|Running|Reached|Departed|Not started)/i.test(l) || /Late by \d/i.test(l));
  const updated = lines.find((l) => /^Last Updated/i.test(l));
  const station = lines.find((l) => /^Station$/i.test(l));
  const summary =
    [running, updated?.replace(/\s*,\s*\(Disclaimer.*$/i, "")].filter(Boolean).join(". ") ||
    (station ? station.slice(0, 120) : "");
  if (!summary) {
    emit({ type: "error", message: "Train ka status nahi mila.", recovery: "Train number check karke dobara bolen." });
    return { ok: false, summary: "" };
  }
  return { ok: true, summary };
}
