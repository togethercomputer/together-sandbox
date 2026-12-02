// Bumped by release-please (see `extra-files` in release-please-config.json).
export const VERSION = "4.2.0"; // x-release-please-version

/** Sent as the `User-Agent` header so the API can tell which SDK version made a request. */
export const SDK_USER_AGENT = `together-sandbox-typescript/${VERSION}`;

/** Prefix the SDK's User-Agent with a caller-supplied product token, if any. */
export function buildUserAgent(prefix?: string): string {
  return prefix ? `${prefix} ${SDK_USER_AGENT}` : SDK_USER_AGENT;
}
