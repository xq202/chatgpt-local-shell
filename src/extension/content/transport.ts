export interface BgFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

export interface BgFetchResult {
  ok: boolean;
  status: number;
  data: any;
}

export async function bgFetch(url: string, options: BgFetchOptions = {}): Promise<BgFetchResult> {
  const { signal, ...fetchOptions } = options;

  if (signal?.aborted) {
    const err = new Error("Aborted");
    err.name = "AbortError";
    throw err;
  }

  if (typeof chrome !== "undefined" && chrome?.runtime?.sendMessage) {
    return new Promise((resolve, reject) => {
      let settled = false;

      const onAbort = () => {
        if (settled) return;
        settled = true;
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
      };

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      try {
        chrome.runtime.sendMessage(
          {
            type: "CLS_FETCH",
            url,
            method: fetchOptions.method || "GET",
            headers: fetchOptions.headers || {},
            body: fetchOptions.body,
          },
          (response) => {
            if (signal) signal.removeEventListener("abort", onAbort);
            if (settled) return;
            settled = true;

            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
              return;
            }
            if (!response) {
              reject(new Error("No response from extension background worker"));
              return;
            }
            if (response.status === 0) {
              reject(new Error(response.error || "Failed to fetch"));
              return;
            }
            resolve({
              ok: Boolean(response.ok),
              status: response.status,
              data: response.data,
            });
          }
        );
      } catch (err) {
        if (signal) signal.removeEventListener("abort", onAbort);
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    });
  }

  const res = await fetch(url, options);
  const data = await res.json();
  return { ok: res.ok, status: res.status, data };
}

export async function cancelExecution(executionId: string, baseUrl: string, token: string): Promise<void> {
  if (!executionId) return;
  try {
    await bgFetch(`${baseUrl}/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ executionId }),
    });
  } catch {}
}
