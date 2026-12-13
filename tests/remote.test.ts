/**
 * The extension hook, proven without the extension.
 *
 * A fake extension client answers `step.exec` frames by acting on a real page,
 * exactly as the Chrome extension does. The engine is told the task targets a
 * tab, so it drives that page through the socket instead of launching Chrome.
 * If this passes, the adapters and the gate are unchanged by the switch.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { chromium, type Page } from "playwright-core";
import WebSocket from "ws";

async function freePort(): Promise<number> {
  const { createServer: net } = await import("node:net");
  void net;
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
    stdio: "ignore",
    detached: true,
  });
  for (let i = 0; i < 60; i += 1) {
    try {
      if ((await fetch(`http://localhost:${port}/api/health`)).ok) return child;
    } catch {
      /* wait */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("server did not start");
}

function stop(child: ChildProcess): void {
  try {
    execSync(`pkill -P ${child.pid} || true`);
  } catch {
    /* nothing */
  }
  child.kill("SIGKILL");
}

/** A stand-in for the extension: it owns a page and answers every step.exec. */
function fakeExtension(ws: WebSocket, page: Page, decision: "confirmed" | "cancelled") {
  ws.on("message", async (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.type === "gate.open") {
      setTimeout(() => ws.send(JSON.stringify({ type: "gate.decision", id: msg.gate.id, decision })), 120);
      return;
    }
    if (msg.type !== "step.exec") return;
    const { id, action, args = {} } = msg;
    try {
      let value: unknown = null;
      if (action === "goto") {
        await page.goto(args.url, { waitUntil: "domcontentloaded", timeout: msg.timeout ?? 20_000 });
        value = { url: page.url(), title: await page.title(), ready: true };
      } else if (action === "url") {
        value = { url: page.url(), title: await page.title(), ready: true };
      } else if (action === "find") {
        const el = await page.$(args.selector);
        value = { found: el !== null };
      } else if (action === "fill") {
        await page.fill(args.selector, args.value, { timeout: 8_000 });
        value = await page.inputValue(args.selector);
      } else if (action === "click") {
        await page.click(args.selector, { timeout: 8_000 });
        value = { clicked: args.selector };
      } else if (action === "text") {
        value = args.selector
          ? ((await page.textContent(args.selector, { timeout: 5_000 })) ?? "").trim()
          : await page.evaluate(() => document.body.innerText);
      } else if (action === "eval") {
        value = await page.evaluate(args.expr);
      } else if (action === "sleep") {
        await page.waitForTimeout(args.ms);
        value = args.ms;
      } else if (action === "waitForSelector") {
        await page.waitForSelector(args.selector, { timeout: msg.timeout ?? 10_000 });
        value = true;
      } else if (action === "waitForText") {
        await page.waitForFunction(
          (src: string) => new RegExp(src, "i").test(document.body.innerText),
          args.pattern,
          { timeout: msg.timeout ?? 10_000, polling: 300 },
        );
        value = true;
      } else {
        throw new Error(`unsupported action ${action}`);
      }
      ws.send(JSON.stringify({ type: "step.result", id, ok: true, value, evidence: `${action} ok` }));
    } catch (err) {
      ws.send(JSON.stringify({
        type: "step.result",
        id,
        ok: false,
        error: err instanceof Error ? err.message.slice(0, 160) : String(err),
        evidence: `${action} failed`,
      }));
    }
  });
}

test("the engine drives a tab through the socket, and the gate still holds", async () => {
  const port = await freePort();
  const server = await boot(port);
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--no-sandbox"] });
  try {
    // 1. A refused gate: nothing is paid.
    const pageA = await browser.newPage();
    const wsA = new WebSocket(`ws://localhost:${port}/ws`);
    await new Promise<void>((r) => wsA.on("open", () => r()));
    fakeExtension(wsA, pageA, "cancelled");
    const refused = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no done for the cancelled run")), 60_000);
      wsA.on("message", (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === "done") {
          clearTimeout(timer);
          resolve(msg);
        }
      });
    });
    wsA.send(JSON.stringify({
      type: "task.submit",
      text: "bijli ka bill bhar do, 840 rupaye",
      target: { kind: "tab", tabId: 1 },
    }));
    const refusedResult = await refused;
    assert.equal(refusedResult.ok, false, "a cancelled gate must not pay");
    assert.match(refusedResult.summary, /cancel|nahi/i);
    wsA.close();

    // 2. A confirmed gate: the payment goes through, driven in that tab.
    const pageB = await browser.newPage();
    const wsB = new WebSocket(`ws://localhost:${port}/ws`);
    await new Promise<void>((r) => wsB.on("open", () => r()));
    fakeExtension(wsB, pageB, "confirmed");
    const paid = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no done for the paid run")), 60_000);
      wsB.on("message", (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === "done") {
          clearTimeout(timer);
          resolve(msg);
        }
      });
    });
    wsB.send(JSON.stringify({
      type: "task.submit",
      text: "bijli ka bill bhar do, 840 rupaye",
      target: { kind: "tab", tabId: 2 },
    }));
    const paidResult = await paid;
    assert.equal(paidResult.ok, true, `expected a receipt, got: ${paidResult.summary}`);
    assert.match(paidResult.summary, /receipt/i);
    wsB.close();
  } finally {
    await browser.close();
    stop(server);
  }
});
