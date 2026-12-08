#!/usr/bin/env node
// Usage: node set-token.js            prompts for the token without echo
//        node set-token.js --delete
// The token can also come from stdin, for scripts.
import { deleteStoredToken, KEYRING_SERVICE, storeToken, TOKEN_ACCOUNT } from "./token.js";

const entryName = `${KEYRING_SERVICE}/${TOKEN_ACCOUNT}`;

if (process.argv.slice(2).includes("--delete")) {
  console.error(deleteStoredToken() ? `Deleted: ${entryName}` : `Did not exist: ${entryName}`);
  process.exit(0);
}

const token = process.stdin.isTTY ? await promptWithoutEcho("SonarQube user token (squ_...): ") : await readAllStdin();
if (!token) {
  console.error("Empty token, nothing was stored.");
  process.exit(1);
}
if (!token.startsWith("squ_")) console.error("Warning: this doesn't look like a user token (squ_...); the hub only accepts user tokens.");
storeToken(token);
console.error(`Stored: ${entryName}. Run "node up.js" so the container picks it up.`);

async function readAllStdin() {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data.trim();
}

function promptWithoutEcho(question) {
  return new Promise((resolve) => {
    process.stderr.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onKey = (key) => {
      if (key === "\r" || key === "\n") {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.off("data", onKey);
        process.stderr.write("\n");
        resolve(value.trim());
      } else if (key === "\u0003") {
        process.exit(130);
      } else if (key === "\u0008" || key === "\u007f") {
        value = value.slice(0, -1);
      } else {
        value += key;
      }
    };
    stdin.on("data", onKey);
  });
}
