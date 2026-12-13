import type { RemotePage } from "../page.js";
import type { Emit } from "../types.js";
import type { ConfirmGate } from "../gate.js";

export interface BillProfile {
  provider: string;
  account: string;
  due: number;
}

export async function runBill(
  page: RemotePage,
  baseUrl: string,
  profile: BillProfile,
  gate: ConfirmGate,
  emit: Emit,
  amount?: number,
): Promise<{ ok: boolean; summary: string }> {
  emit({ type: "step", label: "Opening the bill page", status: "start" });
  await page.goto(`${baseUrl}/mock/bill.html`, 20_000);
  emit({ type: "step", label: "Opening the bill page", status: "done", detail: await page.currentUrl() });

  emit({ type: "step", label: "Typing the account number", status: "start", detail: profile.account });
  if (!(await page.exists("#account"))) {
    emit({ type: "step", label: "Typing the account number", status: "fail", detail: "form not found" });
    emit({ type: "error", message: "The bill form was not on the page.", recovery: "Reload the page and ask again." });
    return { ok: false, summary: "" };
  }
  await page.fill("#account", profile.account);
  await page.click("#fetch");
  await page.waitForSelector("#bill-details:not([hidden])", 10_000);
  emit({ type: "step", label: "Typing the account number", status: "done", detail: profile.account });

  const dueText = await page.text("#due");
  const due = Number(dueText.replace(/[^\d.]/g, "")) || profile.due;
  emit({ type: "step", label: "Got the bill", status: "done", detail: `${profile.provider} due ₹${due}` });

  const target = amount ?? due;
  if (amount !== undefined && Math.round(amount) !== Math.round(due)) {
    emit({
      type: "step",
      label: "The amount does not match",
      status: "warn",
      detail: `aapne ₹${amount} bole, bill ₹${due} hai`,
    });
    emit({
      type: "error",
      message: `The bill is ₹${due}, you said ₹${amount}. The payment is stopped.`,
      recovery: `Say the right amount, or say "pay the bill" and I will pay ₹${due}.`,
    });
    return { ok: false, summary: "" };
  }

  emit({ type: "step", label: "Typing the amount", status: "start", detail: `₹${target}` });
  await page.fill("#amount", String(target));
  await page.wait(400);
  emit({ type: "step", label: "Typing the amount", status: "done", detail: `₹${target}` });

  const summary = `${profile.provider} bill, account ${profile.account}, ₹${target}. This cannot be undone.`;
  emit({ type: "speak", text: `The ${profile.provider} bill is ₹${target}. I need your confirmation before paying.` });
  emit({ type: "confirm_request", summary, kind: "payment", amount: target, account: profile.account });

  const decision = await gate.ask(summary);
  if (decision !== "yes") {
    emit({
      type: "step",
      label: "Not confirmed. Payment stopped",
      status: "warn",
      detail: decision === "timeout" ? "no answer" : "you said no",
    });
    emit({ type: "speak", text: "Okay, nothing was paid." });
    return { ok: false, summary: "Cancelled. Nothing was paid." };
  }

  emit({ type: "step", label: "You said yes. Sending the payment", status: "start" });
  const token = gate.mintToken();
  await page.evaluate(`window.__karoToken = ${JSON.stringify(token)}`);
  await page.click("#pay");
  await page.waitForBodyText("Payment successful|confirm required|Payment failed", 15_000);
  const receipt = await page.text("#receipt-no");
  if (!receipt || receipt === "—") {
    emit({ type: "step", label: "No receipt came back", status: "fail" });
    emit({ type: "error", message: "The payment did not confirm.", recovery: "Check the bill page for an error, then ask again." });
    return { ok: false, summary: "" };
  }
  emit({ type: "step", label: "Payment done", status: "done", detail: receipt });

  return { ok: true, summary: `Paid. Receipt ${receipt}. ₹${target} to ${profile.provider}.` };
}
