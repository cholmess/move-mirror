/**
 * fetch that gives up after `ms`. With a weak signal a request can hang for minutes; giving up lets the caller fall
 * back to what works offline (the board notebook queues the game on the device). Rejects with a TimeoutError.
 */
export async function fetchWithTimeout(input: string, init: RequestInit = {}, ms = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) throw Object.assign(new Error("request_timeout"), { name: "TimeoutError" });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
