import type { RemotePage } from "../page.js";
import type { Emit } from "../types.js";
import { meaningfulLines } from "./pnr.js";

export async function runTrain(page: RemotePage, train: string, emit: Emit): Promise<{ ok: boolean; summary: string }> {
  emit({ type: "step", label: "Checking the live train status", status: "start", detail: train });
  await page.goto(`https://www.confirmtkt.com/train-running-status/${train}`, 30_000);
  await page.waitForBodyText("Yet to start|Running|Reached|Last Updated|Departed", 20_000);
  emit({ type: "step", label: "Checking the live train status", status: "done", detail: train });

  const lines = meaningfulLines(await page.bodyText());
  const running = lines.find((l) => /^(Yet to start|Running|Reached|Departed|Not started)/i.test(l) || /Late by \d/i.test(l));
  const updated = lines.find((l) => /^Last Updated/i.test(l));
  const station = lines.find((l) => /^Station$/i.test(l));
  const summary =
    [running, updated?.replace(/\s*,\s*\(Disclaimer.*$/i, "")].filter(Boolean).join(". ") ||
    (station ? station.slice(0, 120) : "");
  if (!summary) {
    emit({ type: "error", message: "I could not get the train status.", recovery: "Check the train number and ask again." });
    return { ok: false, summary: "" };
  }
  return { ok: true, summary };
}
