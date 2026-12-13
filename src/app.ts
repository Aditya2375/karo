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
    const emit = (event: Event) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
    };
    emit({ type: "step", label: "Karo ready hai", status: "done", detail: llmEnabled() ? "planner: model" : "planner: rules" });

    socket.on("message", async (raw) => {
      let msg: { type?: string; text?: string; decision?: string };
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.type === "say" && msg.text) {
        if (agent.gate.waiting) {
          if (await agent.answer(msg.text)) return;
          emit({ type: "step", label: "Confirm chahiye", status: "warn", detail: "haan ya nahi bolen" });
          return;
        }
        await agent.handle(msg.text, emit);
        return;
      }
      if (msg.type === "confirm" && (msg.decision === "yes" || msg.decision === "no")) {
        if (!agent.click(msg.decision)) emit({ type: "step", label: "Koi confirm pending nahi", status: "warn" });
        return;
      }
      if (msg.type === "stop") {
        agent.stop();
        emit({ type: "step", label: "Roka gaya", status: "warn" });
      }
    });
  });
  return wss;
}
