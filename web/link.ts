/**
 * Two implementations of EngineLink: the real WebSocket to the local engine, and
 * a scripted mock that speaks the same contract. The page cannot tell them apart,
 * which is the point: the mock is the reference implementation of the contract.
 */
import type { ClientCommand, EngineLink, LinkStatus, ServerEvent } from "./contract";
import { parseServerEvent } from "./contract";

export class SocketLink implements EngineLink {
  private socket: WebSocket | null = null;
  private eventFn: (event: ServerEvent) => void = () => {};
  private statusFn: (status: LinkStatus, detail?: string) => void = () => {};
  private retry = 0;
  private timer: number | null = null;
  private closedByUs = false;

  constructor(private readonly url: string) {
    this.open();
  }

  private open(): void {
    this.statusFn("connecting");
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.scheduleRetry("bad address");
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      this.retry = 0;
      this.statusFn("open");
    };
    socket.onmessage = (message) => {
      if (typeof message.data !== "string") return;
      const event = parseServerEvent(message.data);
      if (event) this.eventFn(event);
    };
    socket.onclose = () => {
      this.socket = null;
      if (this.closedByUs) return;
      this.statusFn("closed");
      this.scheduleRetry("engine stopped answering");
    };
    socket.onerror = () => {
      /* onclose always follows; keep one path for recovery */
    };
  }

  private scheduleRetry(reason: string): void {
    if (this.closedByUs) return;
    this.retry = Math.min(this.retry + 1, 6);
    const wait = Math.min(1000 * 2 ** (this.retry - 1), 15000);
    this.statusFn("closed", `${reason} · retrying in ${Math.round(wait / 1000)}s`);
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.open(), wait);
  }

  send(cmd: ClientCommand): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(cmd));
    }
  }

  onEvent(fn: (event: ServerEvent) => void): void {
    this.eventFn = fn;
  }

  onStatus(fn: (status: LinkStatus, detail?: string) => void): void {
    this.statusFn = fn;
  }

  close(): void {
    this.closedByUs = true;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.socket?.close();
  }
}

/**
 * The mock engine. It plays a written script of server events at human pace and
 * waits at the gate for the page's decision, exactly as the engine does. Swap it
 * for SocketLink and the page behaves the same.
 */
export interface Script {
  name: string;
  /** Events fired after the task text arrives. */
  run: (send: (event: ServerEvent) => void, ctx: MockContext) => Promise<void>;
}

export interface MockContext {
  /** Resolves with the decision the page sends. Rejects if the page cancels. */
  awaitGate: (gate: Extract<ServerEvent, { type: "gate.open" }>["gate"]) => Promise<"confirmed" | "refused">;
  wait: (ms: number) => Promise<void>;
}

export class MockLink implements EngineLink {
  private eventFn: (event: ServerEvent) => void = () => {};
  private statusFn: (status: LinkStatus, detail?: string) => void = () => {};
  private gateResolve: ((decision: "confirmed" | "refused") => void) | null = null;
  private stopped = false;
  private started = false;

  constructor(private readonly script: Script) {
    window.setTimeout(() => this.statusFn("open"), 120);
  }

  private emit = (event: ServerEvent): void => {
    if (this.stopped) return;
    this.eventFn(event);
  };

  private wait = (ms: number): Promise<void> =>
    new Promise((resolve) => window.setTimeout(resolve, ms));

  private awaitGate: MockContext["awaitGate"] = (gate) =>
    new Promise((resolve) => {
      this.gateResolve = resolve;
      this.emit({ type: "gate.open", gate });
    });

  send(cmd: ClientCommand): void {
    if (this.stopped) return;
    if (cmd.type === "task.submit" && !this.started) {
      this.started = true;
      void this.script
        .run(this.emit, { awaitGate: this.awaitGate, wait: this.wait })
        .catch(() => {});
      return;
    }
    if (cmd.type === "gate.decision" && this.gateResolve) {
      const resolve = this.gateResolve;
      this.gateResolve = null;
      resolve(cmd.decision);
    }
  }

  onEvent(fn: (event: ServerEvent) => void): void {
    this.eventFn = fn;
  }

  onStatus(fn: (status: LinkStatus, detail?: string) => void): void {
    this.statusFn = fn;
  }

  close(): void {
    this.stopped = true;
  }
}

/** Pushes the link offline for a while, so the dead-network state is real
 *  rather than painted: the page loses its engine and has to say so. */
export class FlakyLink implements EngineLink {
  private inner: EngineLink;
  private eventFn: (event: ServerEvent) => void = () => {};
  private statusFn: (status: LinkStatus, detail?: string) => void = () => {};
  private timer: number | null = null;

  constructor(inner: EngineLink, private readonly dropAfterMs: number) {
    this.inner = inner;
    this.inner.onEvent((event) => this.eventFn(event));
    this.inner.onStatus((status, detail) => {
      if (status === "open" && this.timer === null) {
        this.timer = window.setTimeout(() => this.drop(), this.dropAfterMs);
      }
      this.statusFn(status, detail);
    });
  }

  drop(): void {
    this.statusFn("closed", "engine stopped answering · retrying in 4s");
    window.setTimeout(() => this.statusFn("open"), 4000);
  }

  send(cmd: ClientCommand): void {
    this.inner.send(cmd);
  }

  onEvent(fn: (event: ServerEvent) => void): void {
    this.eventFn = fn;
  }

  onStatus(fn: (status: LinkStatus, detail?: string) => void): void {
    this.statusFn = fn;
  }

  close(): void {
    this.inner.close();
  }
}
