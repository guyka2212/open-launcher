import type { Context } from "hono";

/** Keeps a promise alive after the response on Workers; just lets it run elsewhere (tests, Node). */
export function runInBackground(c: Context, p: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(p);
  } catch {
    // No ExecutionContext outside Workers: the getter throws. The promise still runs.
  }
}
