/**
 * Live test: the full PNR path through the WebSocket, against the real site.
 * Needs the network, so it runs on its own: `npm run test:live`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import WebSocket from "ws";

const PORT = 5201;
const PNR = process.env.KARO_TEST_PNR ?? "4658384611";

async function boot(): Promise<ChildProcess> {
  const child = spawn("../node_modules/.bin/tsx", ["src/server.ts"], {
    env: { ...process.env, PORT: String(PORT), KARO_HEADLESS: "1" },
    stdio: "ignore",
    detached: true,
  });
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://localhost:${PORT}/api/health`);
      if (res.ok) return child;
    } catch {
      /* keep waiting */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("server did not start");
}

function stop(child: ChildProcess): void {
  try {
    process.kill(-child.pid!, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

test("a spoken PNR is read back, confirmed, then checked on the real site", async () => {
  const server = await boot();
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const events: any[] = [];
  const seen = (type: string) =>
    new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}: ${JSON.stringify(events)}`)), 90_000);
      const onMessage = (raw: WebSocket.RawData) => {
        const msg = JSON.parse(String(raw));
        events.push(msg);
        if (msg.type === type) {
          clearTimeout(timer);
          ws.off("message", onMessage);
          resolve(msg);
        }
      };
      ws.on("message", onMessage);
    });

  try {
    await new Promise<void>((resolve) => ws.on("open", () => resolve()));

    // 1. The agent must ask before it touches the site, and read digits back.
    const ask = seen("confirm_request");
    ws.send(JSON.stringify({ type: "say", text: `PNR check kar do, ${PNR}` }));
    const gate = await ask;
    assert.equal(gate.kind, "pnr");
    assert.match(gate.summary, /PNR( \d){10}/, "the PNR must be read back digit by digit");
    assert.ok(!events.some((e) => e.type === "step" && /page khol/.test(e.label)), "site must not be touched before the confirm");

    // 2. A yes releases the site visit.
    const result = seen("result");
    ws.send(JSON.stringify({ type: "confirm", decision: "yes" }));
    const done = await result;
    assert.ok(done.summary.length > 0, "nothing was read back from the site");
    console.log("\n  readback:", done.summary, "\n");
  } finally {
    ws.close();
    stop(server);
  }
});
