#!/usr/bin/env node
// Starts or updates the hub container by hand. Clients also start it on demand. See README.md.
// Usage: node up.js [--pull]
import { ensureHubRunning, pullHubImage } from "./hub.js";

const shouldPullImage = process.argv.slice(2).includes("--pull");

try {
  if (shouldPullImage) await pullHubImage();
  // Always run compose so a new image or token is applied to the existing container.
  await ensureHubRunning({ runComposeEvenIfHealthy: true });
} catch (err) {
  console.error(`sonarqube-mcp-hub: ${err.message}`);
  process.exit(1);
}
