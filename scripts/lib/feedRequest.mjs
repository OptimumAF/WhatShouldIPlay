const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const RETRY_DELAY_MS = 1500;
const MAX_RETRY_DELAY_MS = 10_000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const TRANSIENT_STATUS = new Set([408, 429, 500, 502, 503, 504]);

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function retryDelay(header) {
  if (!header) return RETRY_DELAY_MS;
  const seconds = Number(header);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(delay) ? Math.max(RETRY_DELAY_MS, delay) : RETRY_DELAY_MS;
}

async function readText(response) {
  if (Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new Error("Response exceeds size limit");
  }
  if (!response.body) throw new Error("Response has no body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error("Response exceeds size limit");
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export function createFeedRequest({ sleep = wait, timeoutMs = 10_000 } = {}) {
  async function request(url, accept, rateLimit) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let response;
      try {
        response = await fetch(url, {
          headers: { "user-agent": USER_AGENT, accept },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.ok) return await readText(response);
      } catch (error) {
        // Retry only network/timeout errors, never invalid or oversized content.
        const transient = error instanceof TypeError || ["TimeoutError", "AbortError"].includes(error.name);
        if (attempt === 1 || !transient) throw error;
        await sleep(RETRY_DELAY_MS);
        continue;
      }

      const policy = response.status === 429 ? rateLimit : undefined;
      const delay = Math.max(policy?.cooldownMs ?? 0, retryDelay(response.headers.get("retry-after")));
      await response.body?.cancel().catch(() => {});
      if (attempt === 1 || !TRANSIENT_STATUS.has(response.status) || delay > (policy?.maxWaitMs ?? MAX_RETRY_DELAY_MS)) {
        const error = new Error(`Request failed (${response.status}) for ${url}`);
        error.status = response.status;
        throw error;
      }
      await sleep(delay);
    }
  }

  return {
    text: (url, rateLimit) => request(url, "text/html,application/json;q=0.9,*/*;q=0.8", rateLimit),
    json: async (url) => JSON.parse(await request(url, "application/json;q=1,*/*;q=0.6")),
  };
}
