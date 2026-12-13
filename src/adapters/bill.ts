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
  emit({ type: "step", label: `${profile.provider} ka bill page khol raha hoon`, status: "start" });
  await page.goto(`${baseUrl}/mock/bill.html`, 20_000);
  emit({ type: "step", label: `${profile.provider} ka bill page khol raha hoon`, status: "done", detail: await page.currentUrl() });

  emit({ type: "step", label: "Account daal raha hoon", status: "start", detail: profile.account });
  if (!(await page.exists("#account"))) {
    emit({ type: "step", label: "Account daal raha hoon", status: "fail", detail: "form not found" });
    emit({ type: "error", message: "Bill page ka form nahi mila.", recovery: "Page reload karke dobara bolen." });
    return { ok: false, summary: "" };
  }
  await page.fill("#account", profile.account);
  await page.click("#fetch");
  await page.waitForSelector("#bill-details:not([hidden])", 10_000);
  emit({ type: "step", label: "Account daal raha hoon", status: "done", detail: profile.account });

  const dueText = await page.text("#due");
  const due = Number(dueText.replace(/[^\d.]/g, "")) || profile.due;
  emit({ type: "step", label: "Bill mil gaya", status: "done", detail: `${profile.provider} due ₹${due}` });

  const target = amount ?? due;
  if (amount !== undefined && Math.round(amount) !== Math.round(due)) {
    emit({
      type: "step",
      label: "Amount match nahi kar raha",
      status: "warn",
      detail: `aapne ₹${amount} bole, bill ₹${due} hai`,
    });
    emit({
      type: "error",
      message: `Bill ₹${due} ka hai, aapne ₹${amount} bola. Payment roka hua hai.`,
      recovery: `Sahi amount bataiye, ya "bill bhar do" bolen to poora ₹${due} bhar dunga.`,
    });
    return { ok: false, summary: "" };
  }

  emit({ type: "step", label: "Amount daal raha hoon", status: "start", detail: `₹${target}` });
  await page.fill("#amount", String(target));
  await page.wait(400);
  emit({ type: "step", label: "Amount daal raha hoon", status: "done", detail: `₹${target}` });

  const summary = `${profile.provider} bill, account ${profile.account}, ₹${target}. Yeh payment wapas nahi hoga.`;
  emit({ type: "speak", text: `${profile.provider} bill ${target} rupaye ka hai. Payment karne se pehle aapka confirmation chahiye.` });
  emit({ type: "confirm_request", summary, kind: "payment", amount: target, account: profile.account });

  const decision = await gate.ask(summary);
  if (decision !== "yes") {
    emit({
      type: "step",
      label: "Confirm nahi mila, payment roka",
      status: "warn",
      detail: decision === "timeout" ? "koi jawab nahi aaya" : "aapne mana kiya",
    });
    emit({ type: "speak", text: "Theek hai, payment nahi kiya. Kuch nahi hua." });
    return { ok: false, summary: "Payment cancel. Kuch nahi hua." };
  }

  emit({ type: "step", label: "Aapne haan kaha, payment bhej raha hoon", status: "start" });
  const token = gate.mintToken();
  await page.evaluate(`window.__karoToken = ${JSON.stringify(token)}`);
  await page.click("#pay");
  await page.waitForBodyText("Payment successful|confirm required|Payment failed", 15_000);
  const receipt = await page.text("#receipt-no");
  if (!receipt || receipt === "—") {
    emit({ type: "step", label: "Receipt nahi aaya", status: "fail" });
    emit({ type: "error", message: "Payment confirm nahi hua.", recovery: "Bill page par error dekhein, phir dobara bolen." });
    return { ok: false, summary: "" };
  }
  emit({ type: "step", label: "Payment ho gaya", status: "done", detail: receipt });

  return { ok: true, summary: `Payment ho gaya. Receipt ${receipt}. ₹${target} ${profile.provider} ko.` };
}
