/**
 * Types for the experimental "try any page" mode.
 *
 * The shape of a generic run is deliberately the same shape as the three
 * hand-built tasks: a short list of steps, each with a post-condition that is
 * checked against the page, and one closing result. The difference is that the
 * steps are decided per page instead of being written by hand, so the mode can
 * only be trusted if every step is verified and the action vocabulary is small
 * enough to prove read-only.
 */

/** The only actions the mode is allowed to take. Nothing here changes state on a site. */
export type ActionKind = "open" | "follow" | "read" | "scroll" | "expand" | "wait";

/** A post-condition, checked against the live page rather than against the plan. */
export interface Expect {
  kind: "urlMatches" | "titleMatches" | "textPresent" | "countAtLeast" | "rolePresent" | "answerGrounded" | "urlChanged" | "textLongerThan";
  /** Pattern for the two match kinds, text for the rest, selector for countAtLeast. */
  value: string;
  /** countAtLeast only. */
  min?: number;
}

export interface Step {
  kind: ActionKind;
  /** Shown in the step log, Hinglish, short. */
  label: string;
  /** open: absolute URL. */
  url?: string;
  /** follow / expand: accessible name or visible text of the element. */
  target?: string;
  /** read: what to pull out of the page, in words. */
  want?: string;
  /** read: optional CSS selector the planner believes holds the answer. */
  selector?: string;
  expect: Expect;
  /** Why this step exists. Kept for the log, never shown as a claim. */
  why?: string;
  /**
   * True when this step was worked out from the page itself, after it opened.
   * The page renders these differently, so the audience can see which steps were
   * known in advance and which were figured out live.
   */
  discovered?: boolean;
}

export interface Refusal {
  /** What the mode will not do. */
  reason: string;
  /** Which part of the instruction asked for it. */
  because: string;
}

export interface GenericPlan {
  goal: string;
  site: string;
  steps: Step[];
  /** Set when the instruction needs a state change on a site we have no adapter for. */
  refusal?: Refusal;
  source: "model" | "rules";
}

export interface GenericOutcome {
  ok: boolean;
  summary: string;
  /** The steps that verified, and the one that did not. Used by the measurement. */
  verified: number;
  attempted: number;
  failedStep?: string;
  /** Where the answer came from, so a reader can check it on the page. */
  evidence?: string;
}
