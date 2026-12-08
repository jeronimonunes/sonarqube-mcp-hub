// The token lives in the OS keyring under the same service/account convention as mcp-vault,
// so either tool can manage it, but this project doesn't depend on mcp-vault.
import { Entry } from "@napi-rs/keyring";

export const KEYRING_SERVICE = "mcp-servers";
export const TOKEN_ACCOUNT = "sonarqube/SONARQUBE_TOKEN";

const tokenEntry = () => new Entry(KEYRING_SERVICE, TOKEN_ACCOUNT);

export function getStoredToken() {
  return tokenEntry().getPassword() ?? null;
}

export function storeToken(token) {
  tokenEntry().setPassword(token);
}

export function deleteStoredToken() {
  return tokenEntry().deletePassword();
}
