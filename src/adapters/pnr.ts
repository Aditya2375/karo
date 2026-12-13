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

/** A line that carries an actual status, not a page that merely mentions PNRs. */
const STATUS_LINE = /\b(CNF|CONFIRMED|WL|W\/L|RAC|CAN|Flushed|Booking Status)\b|\b[BS]\d\/\d|\bChart (prepared|not prepared)\b/i;
/** A line where the site refuses the number: still an answer, in the site's words. */
const REFUSAL_LINE = /not valid|invalid|not found|no record|does not exist|wrong PNR/i;

export function meaningfulLines(body: string): string[] {
  return body
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 0)
    // A line with no letter and no digit is a glyph or a chevron, not an answer.
    .filter((l) => /[a-z0-9]/i.test(l))
    .filter((l) => !NAV_JUNK.some((junk) => l.startsWith(junk)));
}

/** Picks the lines worth reading aloud out of whatever the site returned. */
export function summarize(lines: string[]): string {
  const dropped = lines.filter((l) => !/^PNR\s*:/i.test(l));
  const train = dropped.find((l) => /train|exp\b|sf\b|rajdhani|express/i.test(l));
  const seat = dropped.find((l) => /\b(CNF|CONFIRM|WL|RAC|CAN)\b|B\d\/\d|S\d\/\d/i.test(l));
  const chart = dropped.find((l) => /chart prepared|chart not prepared/i.test(l));
  const platform = dropped.find((l) => /platform/i.test(l));
  const fallback = dropped.find((l) => /not yet|flushed|invalid|not valid|not found|wrong/i.test(l));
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
  // The site answers with a status, with a refusal, or not at all. A refusal
  // ("PNR No. is not valid") counts as an answer: it is what the page said, and
  // waiting the full 20s for a status that is never coming reads as a hang.
  await page.waitForBodyText(
    "PNR not yet|Flushed|CNF|WL|RAC|Booking Status|Passenger|not valid|Invalid|not found|no record|Something went wrong",
    20_000,
  );
  const body = await page.bodyText();
  const lines = meaningfulLines(body);
  // Only a line that is shaped like a status counts. The page's own marketing
  // copy talks about "chart preparation" and "PNR status" too, so a loose
  // match would read the page's advertisement back as if it were the answer.
  const statusLine =
    lines.find((l) => STATUS_LINE.test(l)) ?? lines.find((l) => REFUSAL_LINE.test(l)) ?? "";
  if (!statusLine) {
    emit({ type: "step", label: "Checking the status", status: "fail", detail: "the page never showed a status" });
    emit({
      type: "error",
      message: "The PNR page did not show a status.",
      recovery: "The site may be slow, or the box may have moved. Ask again, or check it once by hand.",
    });
    return { ok: false, summary: "" };
  }
  // What the page actually said, in a few words, so the row shows evidence
  // rather than repeating its own label.
  emit({ type: "step", label: "Checking the status", status: "done", detail: statusLine.slice(0, 70) });

  const summary = summarize(lines) || statusLine.slice(0, 140);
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
