import test from "node:test";
import assert from "node:assert/strict";
import { ConfirmGate } from "../src/gate.js";

test("an explicit yes resolves the gate", async () => {
  const gate = new ConfirmGate();
  const pending = gate.ask("pay 840", 5_000);
  assert.equal(gate.answer("haan kar do"), true);
  assert.equal(await pending, "yes");
});

test("an unclear reply keeps the gate waiting", async () => {
  const gate = new ConfirmGate();
  const pending = gate.ask("pay 840", 5_000);
  assert.equal(gate.answer("kitna hai"), false);
  assert.equal(gate.waiting, true);
  gate.answer("haan");
  assert.equal(await pending, "yes");
});

test("silence is a no, never a yes", async () => {
  const gate = new ConfirmGate();
  const decision = await gate.ask("pay 840", 120);
  assert.equal(decision, "timeout");
});

test("a no cancels", async () => {
  const gate = new ConfirmGate();
  const pending = gate.ask("pay 840", 5_000);
  gate.click("no");
  assert.equal(await pending, "no");
});

test("a token is single use", () => {
  const gate = new ConfirmGate();
  const token = gate.mintToken();
  assert.equal(gate.spendToken(token), true);
  assert.equal(gate.spendToken(token), false);
  assert.equal(gate.spendToken("made-up"), false);
  assert.equal(gate.spendToken(undefined), false);
});

test("every non-yes phrasing is refused, one case per input", async () => {
  const cases: [string, string][] = [
    ["haan", "yes"],
    ["haan kar do", "yes"],
    ["theek hai", "yes"],
    ["yes please", "yes"],
    ["bilkul sahi", "yes"],
    ["nahi", "no"],
    ["mat karo", "no"],
    ["cancel karo", "no"],
    ["ruk jao", "no"],
    ["kitna hai", "unclear"],
    ["ek minute", "unclear"],
    ["", "unclear"],
    ["hmm", "unclear"],
  ];
  for (const [input, expected] of cases) {
    const gate = new ConfirmGate();
    const pending = gate.ask("pay 840", 5_000);
    const consumed = gate.answer(input);
    if (expected === "unclear") {
      assert.equal(consumed, false, `"${input}" must not resolve the gate`);
      assert.equal(gate.waiting, true);
      gate.click("no");
      assert.equal(await pending, "no");
    } else {
      assert.equal(consumed, true, `"${input}" should resolve the gate`);
      assert.equal(await pending, expected as "yes" | "no", `"${input}" resolved wrong`);
    }
  }
});
