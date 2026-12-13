import type { Page } from "playwright-core";
import { BrowserBox } from "./browser.js";
import { PlaywrightPage, type RemotePage } from "./page.js";
import { SocketRemotePage } from "./remote.js";
import { ConfirmGate } from "./gate.js";
import { plan as planTask } from "./llm.js";
import { planFromRules } from "./parse.js";
import { runPnr } from "./adapters/pnr.js";
import { runTrain } from "./adapters/train.js";
import { runBill, type BillProfile } from "./adapters/bill.js";
import type { Emit, Event, Plan } from "./types.js";
import { extractPnr } from "./parse.js";
import { maybeRunGeneric } from "./generic/index.js";

export interface AgentConfig {
  baseUrl: string;
  headless: boolean;
  profile: BillProfile;
  /** Optional page to drive instead of launching a browser (used by the recorder). */
  page?: Page;
}

export class Agent {
  readonly gate = new ConfirmGate();
  private box: BrowserBox;
  private busy = false;
  private remote: SocketRemotePage | null = null;
  private correction: string | null = null;

  constructor(private readonly config: AgentConfig) {
    this.box = new BrowserBox({ headless: config.headless });
  }

  async page(): Promise<Page> {
    if (this.config.page) return this.config.page;
    return this.box.page();
  }

  /**
   * The driver the adapters see. Today it wraps a Playwright page; the same
   * interface is what a browser already open on the desk would implement.
   */
  async driver(): Promise<RemotePage> {
    if (this.remote) return this.remote;
    return new PlaywrightPage(await this.page());
  }

  /** Drive the person's own tab through the extension instead of launching Chrome. */
  setRemote(remote: SocketRemotePage): void {
    this.remote = remote;
  }

  remoteResolve(frame: { id?: string; ok?: boolean; value?: unknown; error?: string; evidence?: string }): boolean {
    if (!this.remote) return false;
    this.remote.resolve(frame);
    return true;
  }

  clearRemote(): void {
    this.remote?.rejectAll();
    this.remote = null;
  }

  async close(): Promise<void> {
    await this.box.close();
  }

  get working(): boolean {
    return this.busy;
  }

  async handle(text: string, emit: Emit): Promise<void> {
    if (this.busy) {
      emit({ type: "error", message: "Ek kaam abhi chal raha hai.", recovery: "Uske khatam hone ka intezaar karein." });
      return;
    }
    this.busy = true;
    try {
      emit({ type: "heard", text });
      let plan: Plan;
      try {
        plan = await planTask(text);
      } catch {
        plan = planFromRules(text);
      }
      emit({ type: "plan", plan });
      emit({ type: "speak", text: plan.say });

      if (plan.intent === "unknown") {
        // Experimental: any URL plus one instruction, read-only. It returns
        // false when the instruction carries no address, so the three built-in
        // tasks are untouched and it is never on the demo path.
        if (await maybeRunGeneric(await this.page(), text, emit)) return;
        emit({
          type: "error",
          message: "Yeh kaam mujhe nahi aata.",
          recovery: "Do kaam aate hain: PNR check, aur bijli ka bill.",
        });
        return;
      }

      const driver = await this.driver();
      if (plan.intent === "pnr") {
        if (!plan.pnr) {
          emit({ type: "error", message: "PNR number nahi mila.", recovery: "10 digit PNR bolen." });
          return;
        }

        // Read the number back digit by digit before touching the site. At the
        // word error rates Hinglish actually gets, a silent digit is the most
        // likely way to do the wrong thing well.
        let pnr = plan.pnr;
        let confirmed = false;
        for (let attempt = 0; attempt < 3 && !confirmed; attempt += 1) {
          const spoken = pnr.split("").join(" ");
          const summary = `PNR ${spoken}. Sahi hai?`;
          emit({ type: "step", label: "PNR padh raha hoon", status: "done", detail: spoken });
          emit({ type: "speak", text: `${pnr.split("").join(", ")}. Sahi hai?` });
          emit({ type: "confirm_request", summary, kind: "pnr" } as Event);
          const decision = await this.gate.ask(summary);
          if (decision === "yes") {
            confirmed = true;
            break;
          }
          if (this.correction) {
            const fixed = this.correction;
            this.correction = null;
            emit({ type: "step", label: "Theek kiya", status: "done", detail: fixed.split("").join(" ") });
            emit({ type: "speak", text: `Theek hai, ${fixed.split("").join(", ")}.` });
            pnr = fixed;
            continue;
          }
          emit({ type: "speak", text: "Theek hai, ruk gaya." });
          emit({ type: "result", ok: false, summary: "PNR check cancel. Kuch nahi kiya." });
          return;
        }
        if (!confirmed) {
          emit({ type: "result", ok: false, summary: "PNR confirm nahi hua. Kuch nahi kiya." });
          return;
        }

        const out = await runPnr(driver, pnr, emit);
        if (out.ok) {
          emit({ type: "speak", text: out.summary });
          emit({ type: "result", ok: true, summary: out.summary });
        }
        return;
      }

      if (plan.intent === "train") {
        if (!plan.train) {
          emit({ type: "error", message: "Train number nahi mila.", recovery: "Train number bolen, jaise 12951." });
          return;
        }
        const out = await runTrain(driver, plan.train, emit);
        if (out.ok) {
          emit({ type: "speak", text: out.summary });
          emit({ type: "result", ok: true, summary: out.summary });
        }
        return;
      }

      if (plan.intent === "bill") {
        const out = await runBill(driver, this.config.baseUrl, this.config.profile, this.gate, emit, plan.amount);
        emit({ type: "result", ok: out.ok, summary: out.summary });
        return;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      emit({
        type: "error",
        message: `Kuch galat ho gaya: ${message.slice(0, 120)}`,
        recovery: "Dobara bolen. Agar phir bhi na ho, bill demo alag page par chalta hai.",
      });
    } finally {
      this.busy = false;
    }
  }

  /**
   * A spoken reply while the gate is open. If it carries a new number we treat
   * it as a correction to the readback, which is the whole point of reading
   * digits back: a misheard digit gets fixed by voice before anything happens.
   */
  async answer(text: string): Promise<boolean> {
    if (this.gate.waiting) {
      const digits = extractPnr(text);
      if (digits) {
        this.correction = digits;
        this.gate.click("no");
        return true;
      }
    }
    return this.gate.answer(text);
  }

  click(decision: "yes" | "no"): boolean {
    return this.gate.click(decision);
  }

  stop(): void {
    this.gate.cancel();
  }
}
