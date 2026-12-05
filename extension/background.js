(() => {
  // src/extension/background.ts
  var DEFAULT_FETCH_TIMEOUT_MS = 310000;
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "CLS_FETCH")
      return false;
    const controller = new AbortController;
    const timeoutMs = Number(message.timeoutMs) || DEFAULT_FETCH_TIMEOUT_MS;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    (async () => {
      try {
        const res = await fetch(message.url, {
          method: message.method || "GET",
          headers: message.headers || {},
          body: message.body,
          signal: controller.signal
        });
        const contentType = res.headers.get("content-type") || "";
        let data = null;
        if (contentType.includes("application/json")) {
          data = await res.json();
        } else {
          data = await res.text();
        }
        sendResponse({
          ok: res.ok,
          status: res.status,
          data
        });
      } catch (err) {
        const isAbort = err instanceof Error && err.name === "AbortError";
        const errMessage = err instanceof Error ? err.message : String(err);
        sendResponse({
          ok: false,
          status: 0,
          error: isAbort ? "Request timed out" : errMessage
        });
      } finally {
        clearTimeout(timer);
      }
    })();
    return true;
  });
})();
