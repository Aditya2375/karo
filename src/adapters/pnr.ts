import type { RemotePage } from "../page.js";
import type { Emit } from "../types.js";

const NAV_JUNK = [
  "TRAIN SEARCH", "PNR-STATUS", "MORE", "DOWNLOAD APP", "Confirmtkt.com is official partner",
  "Book", "IRCTC Tickets", "Flights", "Hotels", "Order Food on Train", "Features", "Train Running Status",
  "Train Schedule", "IRCTC Aadhaar Link", "About ConfirmTkt", "Contact Us", "Media Kit", "Alliances",
  "Partners", "ixigo", "abhibus", "Legal", "Privacy Policy", "Terms & Conditions", "Alternate Travel Plan",
  "Apps", "Follow us", "©", "CHANGE", "Go Back", "CHECK PNR STATUS",
];

export const INPUT_LADDER = ["#pnr-input-desktop", "#pnr-input-mobile", 'input[placeholder*="PNR" i]', 'input[name*="pnr" i]'];
export const BUTTON_LADDER = ["#pnr-btn-desktop", "#pnr-btn-mobile", 'button:has-text("Check PNR Status")', 'button[type="submit"]'];

export function meaningfulLines(body: string): string[] {
  return body
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 0)
    .filter((l) => !NAV_JUNK.some((junk) => l.startsWith(junk)));
}

/** Picks the lines worth reading aloud out of whatever the site returned. */
export function summarize(lines: string[]): string {
  const dropped = lines.filter((l) => !/^PNR\s*:/i.test(l));
  const train = dropped.find((l) => /train|exp\b|sf\b|rajdhani|express/i.test(l));
  const seat = dropped.find((l) => /\b(CNF|CONFIRM|WL|RAC|CAN)\b|B\d\/\d|S\d\/\d/i.test(l));
  const chart = dropped.find((l) => /chart prepared|chart not prepared/i.test(l));
  const platform = dropped.find((l) => /platform/i.test(l));
  const fallback = dropped.find((l) => /not yet|flushed|invalid/i.test(l));
  const bits = [train, seat, chart, platform, fallback].filter(Boolean) as string[];
  const picked = bits.length ? bits : dropped.slice(0, 2);
  const unique = [...new Set(picked.map((l) => l.slice(0, 140)))];
  return unique.slice(0, 4).join(". ");
}

/** Walks the selector ladder and returns the first rung the page answers to. */
export async function firstMatch(page: RemotePage, ladder: string[]): Promise<string | null> {
  for (const selector of ladder) {
    if (await page.exists(selector)) return selector;
  }
  return null;
}

export async function runPnr(page: RemotePage, pnr: string, emit: Emit): Promise<{ ok: boolean; summary: string }> {
  emit({ type: "step", label: "Opening the PNR page", status: "start" });
  await page.goto("https://www.confirmtkt.com/pnr-status", 30_000);
  await page.wait(1200);
  emit({ type: "step", label: "Opening the PNR page", status: "done", detail: await page.currentUrl() });

  emit({ type: "step", label: "Typing the PNR", status: "start", detail: pnr });
  const input = await firstMatch(page, INPUT_LADDER);
  if (!input) {
    emit({ type: "step", label: "Typing the PNR", status: "fail", detail: "input not found" });
    emit({
      type: "error",
      message: "The PNR box was not on the page.",
      recovery: "The site may have changed. Ask again, or use the bill demo.",
    });
    return { ok: false, summary: "" };
  }
  await page.fill(input, pnr);
  emit({ type: "step", label: "Typing the PNR", status: "done", detail: pnr });

  emit({ type: "step", label: "Checking the status", status: "start" });
  const button = await firstMatch(page, BUTTON_LADDER);
  if (button) await page.click(button).catch(() => {});
  await page.waitForBodyText("PNR not yet|Flushed|Chart|CNF|WL|RAC|Booking Status|Passenger", 20_000);
  const body = await page.bodyText();
  const lines = meaningfulLines(body);
  // What the page actually said, in a few words, so the row shows evidence
  // rather than repeating its own label.
  const evidenceLine = lines.find((l) => /\b(CNF|WL|RAC|Flushed|not yet|Chart)\b/i.test(l)) ?? lines[0] ?? "";
  emit({ type: "step", label: "Checking the status", status: "done", detail: evidenceLine.slice(0, 70) || "the page answered" });

  const summary = summarize(lines);
  if (!summary) {
    emit({
      type: "error",
      message: "The site did not answer.",
      recovery: "Check the connection and ask again.",
    });
    return { ok: false, summary: "" };
  }
  emit({ type: "step", label: "Got the answer", status: "done", detail: summary.slice(0, 90) });
  return { ok: true, summary };
}
