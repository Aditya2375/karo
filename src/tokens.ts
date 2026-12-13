/**
 * Single-use approval tokens for irreversible steps.
 *
 * Process wide on purpose: any confirm gate in this process mints into the same
 * registry, so a script that drives the engine directly still has to pass the
 * same gate the server does. A token is spent on first use, so a double submit
 * cannot pay twice.
 */
const live = new Set<string>();

export function mint(token: string): void {
  live.add(token);
}

export function spend(token: string | undefined): boolean {
  if (!token || !live.has(token)) return false;
  live.delete(token);
  return true;
}
