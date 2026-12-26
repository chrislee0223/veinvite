/** A fetch that gives up on a connection that never answers, so the screen can offer another try. */
export function fetchWithin(ms: number, input: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const outer = init.signal;
  if (outer?.aborted) controller.abort();
  outer?.addEventListener('abort', () => controller.abort(), { once: true });
  // Left running after the headers arrive: it covers the body too, and does nothing once that is read.
  setTimeout(() => controller.abort(), ms);
  return fetch(input, { ...init, signal: controller.signal });
}
