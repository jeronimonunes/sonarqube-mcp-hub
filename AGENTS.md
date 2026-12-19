# AGENTS.md

This file provides guidance to AI coding agents when working with code in this repository.

One shared SonarQube MCP container (HTTP mode, `127.0.0.1:9180`) for every AI agent. Clients launch a stdio bridge
that starts the container on demand and adds the user token, read from the OS keyring. Setup is in README.md.

## Commands

Plain Node.js ES modules: no build, no tests, no linter. Needs Docker.

```bash
npm install            # per machine: @napi-rs/keyring ships a native binary
node set-token.js      # store the token (prompts without echo); --delete removes it
node up.js [--pull]    # start or update the container by hand (npm run up / up:pull)
node stdio-bridge.js   # what MCP clients run
```

## Architecture

- `stdio-bridge.js` relays MCP messages between stdio (client) and the container over Streamable HTTP, adding
  `Authorization: Bearer <token>`. **stdout belongs to the MCP protocol**; log only to stderr. If
  `SONARQUBE_MCP_URL` is set, it connects there and starts nothing locally.
- `hub.js` has the startup logic. The fast path is a single `/health` check. Otherwise the bridge runs `up.js` in a
  detached process, so the start finishes even if the client hits its startup timeout and kills the bridge.
- Starting Docker Desktop is guarded by a lock file in the temp folder, so concurrent sessions start it only once. On
  Windows it uses `docker desktop start --detach`, because launching the exe while Docker is starting opens its window.
- `token.js` keeps the token under service `mcp-servers`, account `sonarqube/SONARQUBE_TOKEN`, the same convention as
  mcp-vault. The project doesn't depend on mcp-vault, but don't change the convention.
- `up.js` always runs `docker compose up -d`, even when the hub is healthy, so a new image or token reaches the
  container. The token is passed to Compose through the environment, never written to a file.

## Conventions

- The port `9180` appears in `docker-compose.yml` (both sides of `ports` and `SONARQUBE_HTTP_PORT`) and in `HUB_PORT`
  in `hub.js`; change them together.
- The container port is bound to `127.0.0.1` only, because the transport is plain HTTP.
- The SonarQube server URL is not committed: Compose reads `SONARQUBE_URL` from the gitignored `.env` next to
  `docker-compose.yml` (or from the environment), and `hub.js` runs `docker compose config` first so a missing value
  fails fast.
- README, code, comments and messages are in English.
