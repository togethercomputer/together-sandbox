import type { CreateSandboxExperimental, SandboxInfo } from "together-sandbox";

/**
 * Read `--experimental`: the API's `experimental` object as JSON. It is sent
 * as is; the API validates it.
 */
export function parseExperimental(
  value: string | undefined,
): CreateSandboxExperimental | undefined {
  if (value === undefined) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(
      `invalid --experimental: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new Error("invalid --experimental: expected a JSON object");

  return parsed as CreateSandboxExperimental;
}

/**
 * One line per inbound allowlist rule, e.g. `80, 8000-8100 from 10.0.0.0/8
 * (token required)`. Without an inbound allowlist every port is open; with an
 * empty one none is.
 */
export function formatInboundAllowlist(s: SandboxInfo): string {
  const rules = s.experimental?.network_policy?.inbound_allowlist;
  if (rules === null || rules === undefined)
    return "<none: every port is open>";
  if (rules.length === 0) return "<empty: every port is closed>";
  return rules
    .map((rule) => {
      const from = rule.from?.length ? rule.from.join(", ") : "*";
      const token = rule.requires_token ? " (token required)" : "";
      return `${rule.ports.join(", ")} from ${from}${token}`;
    })
    .join("\n");
}

/**
 * One line per outbound allowlist rule, e.g. `api.example.com, *.github.com on
 * 443`. Without an outbound allowlist every public address is reachable; with
 * an empty one nothing is.
 */
export function formatOutboundAllowlist(s: SandboxInfo): string {
  const rules = s.experimental?.network_policy?.outbound_allowlist;
  if (rules === null || rules === undefined)
    return "<none: every public address is reachable>";
  if (rules.length === 0) return "<empty: nothing is reachable>";
  return rules
    .map((rule) => {
      const ports = rule.ports?.length ? rule.ports.join(", ") : "*";
      return `${rule.to.join(", ")} on ${ports}`;
    })
    .join("\n");
}
