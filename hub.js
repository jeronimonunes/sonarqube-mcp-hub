// Shared logic to make sure the hub container is up.
// Logs go to stderr because stdout is the MCP channel in stdio-bridge.js.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getStoredToken } from "./token.js";

// Must match the host port in docker-compose.yml.
const HUB_PORT = 9180;
export const HUB_MCP_URL = `http://127.0.0.1:${HUB_PORT}/mcp`;
const HUB_HEALTH_URL = `http://127.0.0.1:${HUB_PORT}/health`;
const COMPOSE_FILE = fileURLToPath(new URL("./docker-compose.yml", import.meta.url));
const UP_SCRIPT = fileURLToPath(new URL("./up.js", import.meta.url));

const log = (message) => console.error(`sonarqube-mcp-hub: ${message}`);
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export function getHubToken() {
  const token = getStoredToken();
  if (!token) throw new Error("SonarQube token not found in the OS keyring. Store it with: node set-token.js");
  return token;
}

export async function isHubHealthy() {
  try {
    const response = await fetch(HUB_HEALTH_URL, { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
}

function isDockerRunning() {
  return spawnSync("docker", ["info"], { stdio: "ignore", windowsHide: true }).status === 0;
}

function startDockerDesktop() {
  switch (process.platform) {
    case "win32": {
      const dockerDesktopExe = "C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe";
      if (!existsSync(dockerDesktopExe)) return false;
      spawnSync("cmd", ["/c", "start", "", dockerDesktopExe], { stdio: "ignore", windowsHide: true });
      return true;
    }
    case "darwin":
      return spawnSync("open", ["-a", "Docker"], { stdio: "ignore" }).status === 0;
    default:
      // Docker Desktop for Linux runs as a user service; a native Docker Engine needs root to start.
      return spawnSync("systemctl", ["--user", "start", "docker-desktop"], { stdio: "ignore" }).status === 0;
  }
}

async function waitUntil(condition, deadline) {
  while (!(await condition())) {
    if (Date.now() > deadline) return false;
    await sleep(1000);
  }
  return true;
}

function runDockerCompose(args, env = process.env) {
  const result = spawnSync("docker", ["compose", "-f", COMPOSE_FILE, ...args], { env, encoding: "utf8", windowsHide: true });
  if (result.stdout) process.stderr.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw new Error(`could not run docker: ${result.error.message}`);
  return result.status === 0;
}

// Fails before starting Docker Desktop when, for example, SONARQUBE_URL is missing.
function assertComposeConfigValid() {
  if (!runDockerCompose(["config", "--quiet"])) throw new Error("docker-compose.yml is not valid, see the error above.");
}

export async function pullHubImage() {
  if (!runDockerCompose(["pull"])) throw new Error("docker compose pull failed");
}

// Fast path is a single health check, so clients can call this on every start.
export async function ensureHubRunning({ timeoutMilliseconds = 3 * 60_000, runComposeEvenIfHealthy = false } = {}) {
  if (!runComposeEvenIfHealthy && (await isHubHealthy())) return;
  const deadline = Date.now() + timeoutMilliseconds;

  assertComposeConfigValid();

  if (!isDockerRunning()) {
    log("Docker is not running, starting Docker Desktop...");
    if (!startDockerDesktop()) {
      const hint = process.platform === "linux" ? " Start the Docker Engine with: sudo systemctl start docker" : "";
      throw new Error(`could not start Docker Desktop.${hint}`);
    }
    if (!(await waitUntil(async () => isDockerRunning(), deadline))) throw new Error("Docker did not respond in time.");
  }

  log("starting the container...");
  const composeSucceeded = runDockerCompose(["up", "-d"], { ...process.env, SONARQUBE_TOKEN: getHubToken() });
  // Another client may be starting the same container at the same time, so a failed
  // "up" is only fatal if the hub never becomes healthy.
  if (!(await waitUntil(isHubHealthy, deadline))) {
    const reason = composeSucceeded ? "did not respond in time" : "could not be started";
    throw new Error(`the container ${reason}. See: docker logs sonarqube-mcp`);
  }
  log(`up at ${HUB_MCP_URL}`);
}

// The start runs in a detached process, so it finishes even if the MCP client
// hits its startup timeout and kills the caller.
export async function startHubInBackgroundAndWait(waitMilliseconds) {
  if (await isHubHealthy()) return true;
  log("not running, starting it in the background...");
  spawn(process.execPath, [UP_SCRIPT], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  return waitUntil(isHubHealthy, Date.now() + waitMilliseconds);
}
