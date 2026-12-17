// 2-B5-03: one time budget for every model call a request makes.
//
// The report route may run for 180 s (its `maxDuration`) and the reader gives
// up at 200 s. A provider that times out on its own fixed number (15 s, 20 s,
// or 120 s per attempt across a four-model chain) either cuts a long answer
// short or runs the route past its deadline. Here the route says how long the
// whole request may take, and each model attempt asks for its own timeout:
// the provider's cap, or what is left of the budget minus a safety margin,
// whichever is smaller. Outside a budget (key checks, the digest) nothing
// changes: callers keep their own short caps.
import { AsyncLocalStorage } from "node:async_hooks";

/** Left unspent so the route can still write the failure and close the stream. */
export const BUDGET_SAFETY_MARGIN_MS = 10_000;
/** An attempt with less time than this cannot finish a real answer; do not start it. */
export const MIN_ATTEMPT_MS = 3_000;

export class BudgetExhaustedError extends Error {
  constructor() {
    super("The request's time budget is spent");
    this.name = "BudgetExhaustedError";
  }
}

type Budget = { deadlineAt: number; clock: () => number };
const store = new AsyncLocalStorage<Budget>();

/** Run `fn` with a budget of `totalMs` from now; model calls inside read it. */
export function runWithCallBudget<T>(totalMs: number, fn: () => T, clock: () => number = Date.now): T {
  return store.run({ deadlineAt: clock() + totalMs, clock }, fn);
}

/** Milliseconds left in the budget, or null when no budget is active. */
export function budgetRemainingMs(): number | null {
  const b = store.getStore();
  return b ? b.deadlineAt - b.clock() : null;
}

/**
 * The timeout for one attempt. `shortCapMs` is the provider's own cap, used
 * outside a budget; `longCapMs` (default: none) bounds an attempt inside one.
 * Throws BudgetExhaustedError when too little time is left to start.
 */
export function attemptTimeoutMs(shortCapMs: number, longCapMs: number = Number.POSITIVE_INFINITY): number {
  const left = budgetRemainingMs();
  if (left === null) return shortCapMs;
  const usable = left - BUDGET_SAFETY_MARGIN_MS;
  if (usable < MIN_ATTEMPT_MS) throw new BudgetExhaustedError();
  return Math.floor(Math.min(longCapMs, usable));
}

/** What a failed attempt says in the log: a kind and an HTTP status, never a message. */
export function outcomeLabel(err: unknown): string {
  if (err instanceof BudgetExhaustedError) return "budget-spent";
  const name = err instanceof Error ? err.name : "";
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  const message = err instanceof Error ? err.message : "";
  const carried = (err as { status?: unknown } | null)?.status;
  const status =
    typeof carried === "number" && carried >= 100 && carried <= 599
      ? carried
      : Number(/API error (\d{3})/.exec(message)?.[1]);
  if (Number.isInteger(status) && status >= 100) return `http ${status}`;
  if (/timeout|timed out|deadline/i.test(message)) return "timeout";
  return "error";
}

/** 2-B5-01: how a failed model call is told to the reader. A time-out is a time-out; any other error is the provider's. */
export function failureOf(err: unknown): "timeout" | "provider_error" {
  const label = outcomeLabel(err);
  return label === "timeout" || label === "budget-spent" ? "timeout" : "provider_error";
}
