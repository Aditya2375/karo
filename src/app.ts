import express from "express";
import type { Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Agent } from "./agent.js";
import { llmEnabled } from "./llm.js";
import type { Profile } from "./config.js";
import type { Event } from "./types.js";
import { Protocol } from "./protocol.js";
import { maybeRunGeneric } from "./generic/index.js";
import { SocketRemotePage } from "./remote.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function buildApp(agent: Agent, profile: Profile): express.Express {
  const app = express();
  app.use(express.json());

  const uiDir = existsSync(join(root, "web", "index.html")) ? join(root, "web") : join(root, "public");
  app.use(express.static(uiDir));
  app.use("/mock", express.static(join(root, "mock")));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, planner: llmEnabled() ? "llm" : "rules", provider: profile.electricity.provider });
  });

  app.get("/api/bill", (req, res) => {
    const account = String(req.query.account ?? "").replace(/\s/g, "");
    if (account !== profile.electricity.account.replace(/\s/g, "")) {
      res.status(404).json({ error: "account not found" });
      return;
    }
    res.json({
      provider: profile.electricity.provider,
      account: profile.electricity.account,
      due: profile.electricity.due,
      billNo: "B-8841-2207",
      dueDate: "20 Dec 2026",
    });
  });

  /**
   * The local bill service refuses any payment without a token minted by the
   * confirm gate after an explicit yes, so the gate is enforced here and not
   * only by the button in the page.
   */
  app.post("/mock/pay", (req, res) => {
    if (!agent.gate.spendToken(req.header("x-karo-confirm-token"))) {
      res.status(403).json({ error: "confirm required: this payment was not approved" });
      return;
    }
    const { account, amount } = req.body ?? {};
    if (String(account).replace(/\s/g, "") !== profile.electricity.account.replace(/\s/g, "")) {
      res.status(400).json({ error: "unknown account" });
      return;
    }
    const receipt = `BES-${randomUUID().slice(0, 8).toUpperCase()}`;
    mkdirSync(join(root, "data"), { recursive: true });
    appendFileSync(
      join(root, "data", "payments.log"),
      `${new Date().toISOString()}\t${receipt}\t${account}\t${amount}\n`,
    );
    res.json({ ok: true, receipt, amount, paidAt: new Date().toISOString() });
  });

  return app;
}

export function attachSocket(server: Server, agent: Agent): WebSocketServer {
  const wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (socket: WebSocket) => {
    const protocol = new Protocol((frame) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(frame));
    });
    // Emit the page frames and, while the older scripts and tests still speak
    // the internal vocabulary, the internal event too. The page ignores any
    // type it does not know, so this is safe on the wire.
    const emit = (event: Event) => {
      protocol.emit(event);
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
    };
    protocol.hello();
    if (llmEnabled()) {
      protocol.emit({ type: "step", label: "Planner", status: "done", detail: "model" });
    }

    socket.on("message", async (raw) => {
      let msg: { type?: string; text?: string; decision?: string };
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      // The page contract: task.submit, gate.decision, cancel. The older
      // say / confirm / stop frames still work so scripts and tests keep running.
      if (msg.type === "step.result") {
        agent.remoteResolve(msg as { id?: string; ok?: boolean; value?: unknown; error?: string });
        return;
      }
      if ((msg.type === "task.submit" || msg.type === "say") && msg.text) {
        const target = (msg as { target?: { kind?: string; url?: string; tabId?: number } }).target;

        // A sentence that arrives while the gate is open is an answer to the
        // gate, not a new task. This is checked before the busy guard because
        // the task that owns the gate is, by definition, still running.
        if (agent.gate.waiting) {
          if (await agent.answer(msg.text)) return;
          emit({ type: "step", label: "Waiting for your answer", status: "start" });
          emit({ type: "step", label: "Waiting for your answer", status: "warn", detail: "say yes or no" });
          return;
        }

        // One task at a time. Refused here, before the remote page is swapped:
        // swapping it would take the step channel away from the task that is
        // already running and leave it waiting for answers that never arrive.
        if (agent.working) {
          emit({ type: "error", message: "One task is already running.", recovery: "Wait for it to finish, or press Escape first." });
          return;
        }

        if (target?.kind === "tab") {
          // The person's own Chrome, through the extension. The adapters do not
          // know the difference: they see the same nine calls.
          agent.setRemote(new SocketRemotePage((frame) => {
            if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(frame));
          }));
          protocol.beginTask(msg.text);
          try {
            await agent.handle(msg.text, emit);
          } finally {
            agent.clearRemote();
          }
          return;
        }
        const url = target?.kind === "url" && target.url ? target.url : null;
        if (url) {
          protocol.beginTask(msg.text);
          if (await maybeRunGeneric(await agent.page(), msg.text, emit, { url })) return;
        }
        protocol.beginTask(msg.text);
        await agent.handle(msg.text, emit);
        return;
      }
      if (msg.type === "gate.decision") {
        const decision = msg.decision === "confirmed" || msg.decision === "yes" ? "yes" : "no";
        if (agent.click(decision)) protocol.gateClosed(msg.decision === "confirmed" ? "confirmed" : "cancelled");
        return;
      }
      if (msg.type === "confirm" && (msg.decision === "yes" || msg.decision === "no")) {
        if (agent.click(msg.decision)) protocol.gateClosed(msg.decision === "yes" ? "confirmed" : "cancelled");
        return;
      }
      if (msg.type === "cancel" || msg.type === "stop") {
        agent.stop();
        protocol.gateClosed("cancelled");
        emit({ type: "step", label: "Roka gaya", status: "warn" });
      }
    });
  });
  return wss;
}
