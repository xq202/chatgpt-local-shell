import { AUTH_TOKEN, getAllowedRoot, HOST, PORT, VERSION } from "./src/server/config.ts";
import { handleRequest } from "./src/server/router.ts";

Bun.serve({
  hostname: HOST,
  port: PORT,
  fetch: handleRequest,
});

console.log(`\n======================================================`);
console.log(`🚀 [chatgpt-local-shell v${VERSION}] Runner started!`);
console.log(`🌐 Dashboard:    http://${HOST}:${PORT}`);
console.log(`📂 Allowed Root: ${getAllowedRoot()}`);
console.log(`🔑 Auth Token:   ${AUTH_TOKEN}`);
console.log(`======================================================\n`);
