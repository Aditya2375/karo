/**
 * The wire contract between the Karo page and the local engine.
 *
 * One WebSocket, JSON text frames. The page owns the microphone, the transcript
 * and every pixel. The engine owns Chrome, the step ladder and the gate.
 * Nothing else crosses: the engine never renders, the page never drives Chrome.
 *
 * Prose version and open questions: CONTRACT-NEEDED.md.
 */

export type Phase = "idle" | "listening" | "thinking" | "acting" | "speaking" | "done" | "error";

export interface StepSpec {
  id: string;
  label: string;
}

export interface GateAmount {
  value: number;
  currency: "INR";
}

export interface GateFact {
  label: string;
  value: string;
}

export interface GateRequest {
  id: string;
  /** The question, in the user's own terms: "Pay the BESCOM bill?" */
  title: string;
  /** Present only when money leaves the account. The card prints it large. */
  amount?: GateAmount;
  /** What happens, where, and what it costs to undo. Three rows read best. */
  facts: GateFact[];
  confirmLabel: string;
  cancelLabel: string;
  expiresAt?: string;
  irreversible?: boolean;
}

export type GateDecision = "confirmed" | "refused" | "expired";

export type ServerEvent =
  | { type: "hello"; sessionId: string; engine: string }
  | { type: "phase"; phase: Phase; note?: string }
  | { type: "plan"; taskId: string; steps: StepSpec[] }
  | { type: "step.start"; id: string; label?: string; detail?: string; at?: string }
  | { type: "step.verify"; id: string; ok: boolean; evidence?: string; at?: string }
  | { type: "step.retry"; id: string; attempt: number; of: number; reason: string }
  | { type: "step.skip"; id: string; reason: string }
  | { type: "gate.open"; gate: GateRequest }
  | { type: "gate.close"; id: string; decision: GateDecision; at?: string }
  | { type: "speech.start" }
  | { type: "speech.end" }
  | { type: "notice"; level: "info" | "warn"; message: string }
  | { type: "error"; code: string; message: string; recoverable: boolean }
  | { type: "done"; summary: string; ok: boolean };

export type ClientCommand =
  | { type: "task.submit"; text: string; source: "voice" | "typed" }
  | { type: "gate.decision"; id: string; decision: "confirmed" | "refused"; at: string }
  | { type: "cancel" };

export type LinkStatus = "connecting" | "open" | "closed";

export interface EngineLink {
  send(cmd: ClientCommand): void;
  onEvent(fn: (event: ServerEvent) => void): void;
  onStatus(fn: (status: LinkStatus, detail?: string) => void): void;
  close(): void;
}

export interface FinalMeta {
  /** What the recogniser first heard, when the engine read the number back and
   *  corrected it. Shown under the line, quietly. */
  correctedFrom?: string;
  confidence?: number;
}

export type RecognizerError =
  | "denied"
  | "unsupported"
  | "no-speech"
  | "network"
  | "other";

export interface Recognizer {
  start(): void;
  stop(): void;
  onPartial(fn: (text: string) => void): void;
  onFinal(fn: (text: string, meta?: FinalMeta) => void): void;
  /** 0..1 loudness, for the meter under the mic. Optional in practice. */
  onLevel(fn: (level: number) => void): void;
  onError(fn: (code: RecognizerError, message: string) => void): void;
  onEnd(fn: () => void): void;
}

const SERVER_TYPES = new Set<string>([
  "hello",
  "phase",
  "plan",
  "step.start",
  "step.verify",
  "step.retry",
  "step.skip",
  "gate.open",
  "gate.close",
  "speech.start",
  "speech.end",
  "notice",
  "error",
  "done",
]);

/** Unknown frame types are dropped rather than rendered, so the engine can add
 *  events without breaking an older page. */
export function parseServerEvent(raw: string): ServerEvent | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const type = (data as { type?: unknown }).type;
  if (typeof type !== "string" || !SERVER_TYPES.has(type)) return null;
  return data as ServerEvent;
}
