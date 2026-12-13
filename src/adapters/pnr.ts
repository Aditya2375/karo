import type { Page } from "playwright-core";
import type { Emit } from "../types.js";

const NAV_JUNK = [
  "TRAIN SEARCH", "PNR-STATUS", "MORE", "DOWNLOAD APP", "Confirmtkt.com is official partner",
  "Book", "IRCTC Tickets", "Flights", "Hotels", "Order Food on Train", "Features", "Train Running Status",
  "Train Schedule", "IRCTC Aadhaar Link", "About ConfirmTkt", "Contact Us", "Media Kit", "Alliances",
  "Partners", "ixigo", "abhibus", "Legal", "Privacy Policy", "Terms & Conditions", "Alternate Travel Plan",
  "Apps", "Follow us", "©", "CHANGE", "Go Back", "CHECK PNR STATUS",
];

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
  // De-duplicate: a line often matches more than one pattern.
  const unique = [...new Set(picked.map((l) => l.slice(0, 140)))];
  return unique.slice(0, 4).join(". ");
}

export async function findPnrInput(page: Page) {
  return (
    (await page.$("#pnr-input-desktop")) ??
    (await page.$("#pnr-input-mobile")) ??
    (await page.$('input[placeholder*="PNR" i]')) ??
    (await page.$('input[name*="pnr" i]'))
  );
}

export async function findPnrButton(page: Page) {
  return (
    (await page.$("#pnr-btn-desktop")) ??
    (await page.$("#pnr-btn-mobile")) ??
    (await page.$('button:has-text("Check PNR Status")')) ??
    (await page.$('button[type="submit"]'))
  );
}

export async function runPnr(page: Page, pnr: string, emit: Emit): Promise<{ ok: boolean; summary: string }> {
  emit({ type: "step", label: "Indian Railways PNR page khol raha hoon", status: "start" });
  await page.goto("https://www.confirmtkt.com/pnr-status", { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForTimeout(1200);
  emit({ type: "step", label: "Indian Railways PNR page khol raha hoon", status: "done", detail: page.url() });

  emit({ type: "step", label: `PNR ${pnr} likh raha hoon`, status: "start" });
  const input = await findPnrInput(page);
  if (!input) {
    emit({ type: "step", label: `PNR ${pnr} likh raha hoon`, status: "fail", detail: "input not found" });
    emit({
      type: "error",
      message: "Site ka PNR box nahi mila. Site badal gayi lagti hai.",
      recovery: "Bill demo chalu hai. Ya dobara bolen, main phir try karunga.",
    });
    return { ok: false, summary: "" };
  }
  await input.fill(pnr);
  emit({ type: "step", label: `PNR ${pnr} likh raha hoon`, status: "done" });

  emit({ type: "step", label: "Status check kar raha hoon", status: "start" });
  const button = await findPnrButton(page);
  if (button) await button.click().catch(() => {});
  else await page.keyboard.press("Enter");

  const deadline = Date.now() + 20_000;
  let body = "";
  while (Date.now() < deadline) {
    await page.waitForTimeout(700);
    body = await page.evaluate(() => document.body.innerText);
    if (/PNR not yet|Flushed|Chart|CNF|WL|RAC|Booking Status|Passenger/i.test(body)) break;
  }
  emit({ type: "step", label: "Status check kar raha hoon", status: "done" });

  const lines = meaningfulLines(body);
  const summary = summarize(lines);
  if (!summary) {
    emit({
      type: "error",
      message: "Site se jawab nahi aaya.",
      recovery: "Internet check karke dobara bolen.",
    });
    return { ok: false, summary: "" };
  }
  emit({ type: "step", label: "Jawab mil gaya", status: "done", detail: summary.slice(0, 90) });
  return { ok: true, summary };
}
