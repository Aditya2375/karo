import test from "node:test";
import assert from "node:assert/strict";
import { planFromRules, interpretAnswer, extractPnr } from "../src/parse.js";

test("reads a PNR spoken with a filler sentence", () => {
  const plan = planFromRules("PNR check kar do, 4658384611");
  assert.equal(plan.intent, "pnr");
  assert.equal(plan.pnr, "4658384611");
});

test("reads a PNR spoken as spaced digits", () => {
  const plan = planFromRules("mera pnr 4 6 5 8 3 8 4 6 1 1 hai");
  assert.equal(plan.intent, "pnr");
  assert.equal(plan.pnr, "4658384611");
});

test("reads a bill amount in rupaye", () => {
  const plan = planFromRules("bijli ka bill bhar do, 840 rupaye");
  assert.equal(plan.intent, "bill");
  assert.equal(plan.amount, 840);
});

test("does not mistake a bill for a PNR", () => {
  const plan = planFromRules("electricity bill 840 rupees pay karo");
  assert.equal(plan.intent, "bill");
});

test("reads a train number", () => {
  const plan = planFromRules("12951 train kahan hai");
  assert.equal(plan.intent, "train");
  assert.equal(plan.train, "12951");
});

test("says so when it does not understand", () => {
  const plan = planFromRules("kal mausam kaisa rahega");
  assert.equal(plan.intent, "unknown");
});

test("only a clear yes is a yes", () => {
  assert.equal(interpretAnswer("haan"), "yes");
  assert.equal(interpretAnswer("Haan kar do"), "yes");
  assert.equal(interpretAnswer("theek hai"), "yes");
  assert.equal(interpretAnswer("yes please"), "yes");
  assert.equal(interpretAnswer("nahi"), "no");
  assert.equal(interpretAnswer("mat karo"), "no");
  assert.equal(interpretAnswer("kitna hai"), "unclear");
  assert.equal(interpretAnswer(""), "unclear");
});

test("a spoken correction carries a new number", () => {
  assert.equal(extractPnr("nahi, 4 6 5 8 3 8 4 6 1 2"), "4658384612");
  assert.equal(extractPnr("haan sahi hai"), null);
  assert.equal(extractPnr("do hai, aakhri digit"), null);
});

test("a search instruction is a search, not a task", () => {
  assert.equal(planFromRules("search for bread").intent, "search");
  assert.equal(planFromRules("search for bread").query, "bread");
  assert.equal(planFromRules("type climate change in the search box").query, "climate change");
  assert.equal(planFromRules("bread dhoondo").query, "bread");
  assert.equal(planFromRules("open wikipedia").intent, "open");
});
