/**
 * The task registry. Three built-in tasks ship today. An experimental
 * "try any page" task may register itself here, and it is never the default
 * and never on the demo path: the front end lists it as experimental and the
 * planner only routes to it when the person asks for it by name.
 */
export interface TaskEntry {
  id: "pnr" | "train" | "bill" | string;
  label: string;
  experimental: boolean;
  readOnly: boolean;
  /** Sentence the planner matches against, in Hinglish. */
  example: string;
}

const builtIn: TaskEntry[] = [
  { id: "pnr", label: "PNR status", experimental: false, readOnly: true, example: "PNR check kar do" },
  { id: "train", label: "Train running status", experimental: false, readOnly: true, example: "12951 kahan hai" },
  { id: "bill", label: "Bill payment (local, gated)", experimental: false, readOnly: false, example: "bijli ka bill bhar do" },
];

const extra: TaskEntry[] = [];

/** Called by an experimental task at import time. */
export function register(task: TaskEntry): void {
  if (task.id === "pnr" || task.id === "train" || task.id === "bill") return;
  extra.push({ ...task, experimental: true });
}

export function listTasks(): TaskEntry[] {
  return [...builtIn, ...extra];
}

/** Loads an experimental task if one is present. It must never throw. */
export async function loadOptionalTasks(): Promise<void> {
  try {
    const path = "./generic/index.js";
    await import(path);
  } catch {
    /* no experimental task installed */
  }
}
