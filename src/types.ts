export type IntentName = "pnr" | "train" | "bill" | "open" | "search" | "unknown";

export interface Plan {
  intent: IntentName;
  pnr?: string;
  train?: string;
  amount?: number;
  /** What to open, when the instruction is "open X". */
  target?: string;
  /** What to look for, when the instruction is "search for X". */
  query?: string;
  /** Short Hinglish line the agent says before it starts working. */
  say: string;
  /** Where the plan came from. Shown in the step log so the demo is honest. */
  source: "rules" | "llm";
}

export type Event =
  | { type: "heard"; text: string }
  | { type: "plan"; plan: Plan }
  | { type: "step"; label: string; status: "start" | "done" | "warn" | "fail"; detail?: string }
  | { type: "speak"; text: string }
  | { type: "confirm_request"; summary: string; kind?: "pnr" | "payment"; amount?: number; account?: string }
  | { type: "result"; ok: boolean; summary: string }
  | { type: "error"; message: string; recovery?: string };

export type Emit = (event: Event) => void;
