import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import WebSocket from "ws";

// Ask the OS for a free port, then release it, so two tests in one file can
// never collide and a stale server from an earlier run cannot answer for this one.
async function freePort(): Promise<number> {
  const { createServer } = await import("node:net");
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => (port ? resolve(port) : reject(new Error("no port"))));
    });
    srv.on("error", reject);
  });
}

async function boot(port: number): Promise<ChildProcess> {
  const child = spawn("./node_modules/.bin/tsx", ["src/server.ts"], {
    env: { ...process.env, PORT: String(port), KARO_HEADLESS: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (d) => {
    if (String(d).includes("Karo is up")) return;
  });
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://localhost:${port}/api/health`);
      if (res.ok) return child;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("server did not start");
}

function client(port: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`);
    ws.on("open", () => resolve(ws));
    ws.on("error", reject);
  });
}

/** Collects events until one of the wanted types arrives. */
function waitFor(ws: WebSocket, types: string[], ms = 60_000): Promise<{ seen: any[]; match: any }> {
  const seen: any[] = [];
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => {
      ws.off("message", onMessage);
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(
      () => done(() => reject(new Error(`timeout waiting for ${types.join(",")}; saw ${JSON.stringify(seen)}`))),
      ms,
    );
    function onMessage(raw: WebSocket.RawData) {
      const msg = JSON.parse(String(raw));
      seen.push(msg);
      if (types.includes(msg.type)) done(() => resolve({ seen, match: msg }));
    }
    ws.on("message", onMessage);
  });
}

function stop(child: ChildProcess): void {
  // Kill the server's own children first, then the wrapper. Killing the whole
  // process group would take the test runner with it when spawn is not detached.
  try {
    execSync(`pkill -P ${child.pid} || true`);
  } catch {
    /* nothing to kill */
  }
  child.kill("SIGKILL");
}

test("bill payment only completes after an explicit yes", async () => {
  const port = await freePort();
  const server = await boot(port);
  try {
    const ws = await client(port);

    // 1. No confirm -> no payment.
    let waiting = waitFor(ws, ["confirm_request"]);
    ws.send(JSON.stringify({ type: "say", text: "bijli ka bill bhar do, 840 rupaye" }));
    await waiting;
    ws.send(JSON.stringify({ type: "confirm", decision: "no" }));
    const refused = await waitFor(ws, ["result"]);
    assert.equal(refused.match.ok, false);
    assert.match(refused.match.summary, /cancel|nahi/i);

    // 2. An explicit yes -> payment goes through and a receipt comes back.
    waiting = waitFor(ws, ["confirm_request"]);
    ws.send(JSON.stringify({ type: "say", text: "bijli ka bill bhar do, 840 rupaye" }));
    await waiting;
    ws.send(JSON.stringify({ type: "confirm", decision: "yes" }));
    const paid = await waitFor(ws, ["result"]);
    assert.equal(paid.match.ok, true);
    assert.match(paid.match.summary, /receipt/i);

    ws.close();
  } finally {
    stop(server);
  }
});

test("a wrong amount stops before the gate", async () => {
  const port = await freePort();
  const server = await boot(port);
  try {
    const ws = await client(port);
    const seen = waitFor(ws, ["error"]);
    ws.send(JSON.stringify({ type: "say", text: "bijli ka bill bhar do, 900 rupaye" }));
    const { seen: events, match: error } = await seen;
    assert.match(error.message, /840/);
    assert.ok(!events.some((e) => e.type === "confirm_request"), "gate must not open for a mismatched amount");
    ws.close();
  } finally {
    stop(server);
  }
});

test("a payment without a gate token is rejected by the bill service", async () => {
  const port = await freePort();
  const server = await boot(port);
  try {
    const res = await fetch(`http://localhost:${port}/mock/pay`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account: "447100238891", amount: 840 }),
    });
    assert.equal(res.status, 403);
  } finally {
    stop(server);
  }
});
