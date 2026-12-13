/**
 * The verifier has to fail when it should. This runs the money path against a
 * page whose Pay button does nothing: the agent must refuse to report success.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { BrowserBox } from "../src/browser.js";
import { ConfirmGate } from "../src/gate.js";
import { runBill } from "../src/adapters/bill.js";
import { PlaywrightPage } from "../src/page.js";
import type { Event } from "../src/types.js";

const PAGE = `<!doctype html><html><body>
<input id="account" /><button id="fetch">Get bill</button>
<div id="bill-details" hidden><b id="due">840</b>
<input id="amount" /><button id="pay">Pay now</button></div>
<div id="receipt" hidden><b id="receipt-no"></b></div>
<script>
document.getElementById('fetch').onclick = () => {
  document.getElementById('bill-details').hidden = false;
};
// The Pay button deliberately does nothing: no receipt ever appears.
</script></body></html>`;

test("a payment that produces no receipt is a failure, not a success", async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(PAGE);
  });
  await new Promise<void>((resolve) => server.listen(5301, resolve));

  const box = new BrowserBox({ headless: true });
  const page = await box.page();
  const gate = new ConfirmGate();
  const events: Event[] = [];
  const emit = (e: Event) => {
    events.push(e);
    if (e.type === "confirm_request") setTimeout(() => gate.click("yes"), 50);
  };

  try {
    const out = await runBill(new PlaywrightPage(page), "http://localhost:5301", { provider: "BESCOM", account: "447100238891", due: 840 }, gate, emit, 840);
    assert.equal(out.ok, false, "the agent must not report success without a receipt");
    assert.ok(events.some((e) => e.type === "error" && /did not confirm|confirm/i.test(e.message)));
  } finally {
    await box.close();
    server.close();
  }
});
