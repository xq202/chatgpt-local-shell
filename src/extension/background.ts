const DEFAULT_FETCH_TIMEOUT_MS = 310000; // slightly above server MAX_TIMEOUT_MS (5m)

interface ClsFetchMessage {
  type?: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

chrome.runtime.onMessage.addListener((message: ClsFetchMessage, _sender, sendResponse) => {
  if (message?.type !== "CLS_FETCH") return false;

  const controller = new AbortController();
  const timeoutMs = Number(message.timeoutMs) || DEFAULT_FETCH_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  (async () => {
    try {
      const res = await fetch(message.url, {
        method: message.method || "GET",
        headers: message.headers || {},
        body: message.body,
        signal: controller.signal,
      });

      const contentType = res.headers.get("content-type") || "";
      let data: unknown = null;
      if (contentType.includes("application/json")) {
        data = await res.json();
      } else {
        data = await res.text();
      }

      sendResponse({
        ok: res.ok,
        status: res.status,
        data,
      });
    } catch (err: unknown) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      const errMessage = err instanceof Error ? err.message : String(err);
      sendResponse({
        ok: false,
        status: 0,
        error: isAbort ? "Request timed out" : errMessage,
      });
    } finally {
      clearTimeout(timer);
    }
  })();

  return true; // keep message channel open for async response
});
