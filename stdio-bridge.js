#!/usr/bin/env node
// stdio -> HTTP bridge used by every MCP client: starts the hub on demand and adds the auth header.
// Bridge output goes to stderr: stdout is the MCP channel.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { getHubToken, HUB_MCP_URL, startHubInBackgroundAndWait } from "./hub.js";

// Long enough for Docker Desktop to boot; clients with a shorter startup limit give up first,
// but the detached start keeps going and the next session finds the hub up.
const MAX_WAIT_FOR_HUB_MILLISECONDS = 3 * 60_000;

const customServerUrl = process.env.SONARQUBE_MCP_URL;
const serverUrl = new URL(customServerUrl ?? HUB_MCP_URL);

let token;
try {
  token = getHubToken();
  if (!customServerUrl && !(await startHubInBackgroundAndWait(MAX_WAIT_FOR_HUB_MILLISECONDS))) {
    throw new Error("the hub did not start in time. See: docker logs sonarqube-mcp");
  }
} catch (err) {
  console.error(`sonarqube-bridge: ${err.message}`);
  process.exit(1);
}

const clientSide = new StdioServerTransport();
const serverSide = new StreamableHTTPClientTransport(serverUrl, {
  requestInit: { headers: { Authorization: `Bearer ${token}` } },
});

clientSide.onmessage = (message) =>
  serverSide.send(message).catch((err) => {
    console.error(`sonarqube-bridge: failed to send to ${serverUrl}: ${err.message}. Is the container up? (node up.js)`);
    const isRequestAwaitingResponse = message.id !== undefined;
    if (isRequestAwaitingResponse) {
      clientSide.send({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: `SonarQube MCP unavailable: ${err.message}` } });
    }
  });
serverSide.onmessage = (message) => clientSide.send(message);
serverSide.onerror = (err) => console.error(`sonarqube-bridge: ${err.message}`);

// serverSide.close() fires serverSide.onclose, so shutdown must be re-entrant.
let isShuttingDown = false;
const shutdown = async () => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  await serverSide.close().catch(() => {});
  process.exit(0);
};
clientSide.onclose = shutdown;
serverSide.onclose = shutdown;
process.stdin.on("end", shutdown);

await serverSide.start();
await clientSide.start();
