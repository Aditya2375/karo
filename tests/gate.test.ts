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
