# SonarQube MCP Hub

A single SonarQube MCP container in HTTP mode, shared by every agent (Claude Code, Copilot, Codex, etc.).
It listens only on `http://127.0.0.1:9180/mcp` and authenticates each request with `Authorization: Bearer <user token>`.

To use another port, change `9180` in `docker-compose.yml` (both sides of `ports`, and `SONARQUBE_HTTP_PORT`) and `HUB_PORT` in `hub.js`, then run `node up.js`.

Clients don't talk to the container directly: each one launches `stdio-bridge.js`, which

1. starts the container if it isn't running (and Docker Desktop, if needed),
2. reads the token from the OS keyring and adds the `Authorization` header,
3. relays MCP messages between the client (stdio) and the container (HTTP).

So there is nothing to start by hand: the first agent session brings the hub up, and the others reuse it.

Works on Windows, macOS and Linux. It needs Node.js 20+ and Docker (Docker Desktop or Docker Engine with the Compose plugin).

The token is kept in the operating system's keyring, never in a file:

| System | Where the token is stored |
|---|---|
| Windows | Credential Manager |
| macOS | Keychain |
| Linux | Secret Service (GNOME Keyring, KWallet, etc.) |

The entry is service `mcp-servers`, account `sonarqube/SONARQUBE_TOKEN`.
It must be a **user** token (`squ_...`), generated in SonarQube under *My Account → Security*.

## Files

| File | Purpose |
|---|---|
| `docker-compose.yml` | Defines the shared container (`restart: unless-stopped`) |
| `.env` | Your SonarQube server URL (not committed) |
| `stdio-bridge.js` | What every client launches: starts the hub on demand and relays stdio ↔ HTTP with the token |
| `hub.js` | Shared logic: health check, starting Docker and the container |
| `token.js` | Reads and writes the token in the OS keyring |
| `set-token.js` | Stores, replaces or deletes the token |
| `up.js` | Starts or updates the container by hand (e.g. after pulling a new image or changing the token) |

## Installation

Run the commands from this folder. The paths use `/`, which works in PowerShell too.

1. Install the dependencies (once per machine, because the keyring module is native to each system):

   ```
   npm install
   ```

2. Set your SonarQube server URL in a `.env` file in this folder (it is gitignored). Docker Compose reads it on every start:

   ```
   SONARQUBE_URL=https://sonarqube.example.com
   ```

   A `SONARQUBE_URL` environment variable works too and takes precedence over `.env`.

3. Store the token (once; the value is read without echo):

   ```
   node set-token.js
   ```

   Other ways to store it are in [Storing the token with the OS tools](#storing-the-token-with-the-os-tools).

4. Register the clients. Replace `<path>` with the absolute path of this folder, for example
   `D:\\codigos\\mcp-servers\\sonarqube-mcp-hub` on Windows (backslashes doubled inside JSON) or `/home/me/mcp-servers/sonarqube-mcp-hub` on Linux and macOS.

   **Claude Code**:

   ```
   claude mcp add-json --scope user sonarqube '{"type":"stdio","command":"node","args":["<path>/stdio-bridge.js"]}'
   ```

   **Copilot** (`~/.copilot/mcp-config.json`):

   ```json
   "sonarqube": {
     "type": "stdio",
     "command": "node",
     "args": ["<path>/stdio-bridge.js"]
   }
   ```

   **Codex** (writes to `~/.codex/config.toml`):

   ```
   codex mcp add sonarqube -- node <path>/stdio-bridge.js
   ```

   Then raise its startup timeout in `~/.codex/config.toml` (the default is short for a cold container start):

   ```toml
   [mcp_servers.sonarqube]
   command = "node"
   args = ["<path>/stdio-bridge.js"]
   startup_timeout_sec = 180
   ```

5. Check:
   - Claude Code: `claude mcp get sonarqube` should show `Connected`.
   - Codex: `codex mcp get sonarqube` should show the entry, `enabled: true`.

### Why every client uses the bridge

Claude Code could connect over HTTP with a `headersHelper`, but Claude kills that helper after 10 seconds, and a cold start takes roughly 6–30 seconds (more if Docker Desktop has to boot). Copilot only accepts static headers, and Codex only reads a Bearer token from an environment variable.
The bridge works the same way for all of them, keeps the token in the keyring, and has time to start the hub.

## Startup behavior

- **Hub already up:** the bridge connects right away (a single health check).
- **Container missing or stopped:** the bridge runs `up.js` in a detached process and waits for `/health`. A cold start takes about 6–30 seconds.
- **Docker Desktop closed:** the detached start also launches Docker Desktop. That can take longer than a client's startup limit (Claude Code waits 30 seconds by default; see `MCP_TIMEOUT`). The start keeps going in the background, so reconnect (`/mcp` in Claude Code) or open a new session after a minute.
- **Several sessions at once:** only one starts Docker Desktop (a lock file in the temp folder), the others wait for it. They may all try to start the hub; Compose handles it, and each bridge just waits for `/health`.

How Docker is started:

| System | What it runs |
|---|---|
| Windows | `docker desktop start --detach`, or `C:\Program Files\Docker\Docker\Docker Desktop.exe` if that fails |
| macOS | `open -a Docker` |
| Linux | `systemctl --user start docker-desktop` (Docker Desktop for Linux) |

To keep the Docker Desktop window closed when it starts, turn off **Open Docker Dashboard when Docker Desktop starts** in its settings (General).

With Docker Engine on Linux, starting the daemon needs root, so the start fails with a hint to run `sudo systemctl start docker`.
Your user also needs to be in the `docker` group to run `docker` without `sudo`.

## Day to day

- **Update the image:** `node up.js --pull` (pulls the new version and recreates the container).
- **Change the token:** run `node set-token.js`, then `node up.js` so the container picks up the new token. Bridges read the token when they start, so open new agent sessions too.
- **Delete the token:** `node set-token.js --delete`.
- **Change the SonarQube server:** edit `SONARQUBE_URL` in `.env`, then run `node up.js`.
- **Stop:** `docker compose down`. The next agent session starts it again. **Logs:** `docker logs sonarqube-mcp`.

`npm run up` and `npm run up:pull` are shortcuts for the two `up.js` commands.

To point a bridge at another hub instead of the local container, set `SONARQUBE_MCP_URL` in the client's `env` for this server. The bridge then skips starting anything locally.

## Storing the token with the OS tools

`set-token.js` is the simplest way, but any tool that writes to the OS keyring works, as long as it uses service `mcp-servers` and account `sonarqube/SONARQUBE_TOKEN`.
If you use [mcp-vault](https://github.com/jeronimonunes/mcp-vault) for other MCP servers, it follows the same convention: `node set-secret.js sonarqube/SONARQUBE_TOKEN` there stores the same entry.

**Windows** (prompts for the token without echo):

```
cmdkey /generic:"sonarqube/SONARQUBE_TOKEN.mcp-servers" /user:"sonarqube/SONARQUBE_TOKEN" /pass
```

The target name must be `<account>.<service>`, which is how the keyring library names Windows credentials. To remove it: `cmdkey /delete:"sonarqube/SONARQUBE_TOKEN.mcp-servers"`.
It shows up in *Credential Manager → Windows Credentials*.

**macOS** (prompts for the token; `-U` replaces an existing one):

```
security add-generic-password -U -s mcp-servers -a sonarqube/SONARQUBE_TOKEN -w
```

To remove it: `security delete-generic-password -s mcp-servers -a sonarqube/SONARQUBE_TOKEN`.
It shows up in *Keychain Access* under the name `mcp-servers`.

**Linux** (needs `secret-tool` from `libsecret-tools`; prompts for the token):

```
secret-tool store --label="mcp-servers sonarqube/SONARQUBE_TOKEN" service mcp-servers username sonarqube/SONARQUBE_TOKEN target default
```

To remove it: `secret-tool clear service mcp-servers username sonarqube/SONARQUBE_TOKEN`.
It shows up in *Seahorse* (Passwords and Keys) or KWalletManager.

To check that the hub can read the token, run `node up.js`: it fails with "token not found in the OS keyring" if it can't.
The Windows commands were tested with this project; the macOS and Linux ones follow the keyring library's conventions but haven't been tested here.

### Linux without a desktop session

The keyring needs a running Secret Service (GNOME Keyring, KWallet or similar) on the D-Bus session.
On a headless server or over plain SSH there may be none, and storing or reading the token fails.
Start one (for example `gnome-keyring-daemon`) or use a machine with a desktop session.

## Security notes

The port is bound to `127.0.0.1` only, because the transport is plain HTTP.

The `SONARQUBE_TOKEN` passed to the container is optional in HTTP mode: it only enables `analyze_code_snippet` and the analyzer download.
It is visible in `docker inspect sonarqube-mcp` to anyone with access to Docker on this machine.

## Related projects

- [mcp-vault](https://github.com/jeronimonunes/mcp-vault): launches stdio MCP servers with credentials from the same OS keyring. Optional; this project works without it.
- [firebird-mcp-server](https://github.com/jeronimonunes/firebird-mcp-server) and [mysql-mcp-server](https://github.com/jeronimonunes/mysql-mcp-server): other MCP servers in this group.

## License

[MIT](LICENSE)
