# Experimental features

The features on this page are **experimental**. They may change or be removed at short notice, and are not covered by the rest of the documentation.

They are set with the `experimental` parameter when creating a sandbox. The SDKs and the CLI take it exactly as the API does — the same field names, the same shape — and send it as is:

| Client     | Parameter                                                   |
| ---------- | ----------------------------------------------------------- |
| API        | `experimental` in the `POST /sandboxes` body                |
| TypeScript | `experimental` in `sdk.sandboxes.create(...)` (type `CreateSandboxExperimental`) |
| Python     | `experimental=` dict in `sdk.sandboxes.create(...)`          |
| CLI        | `--experimental '<json>'` on `sandboxes create` and `sandboxes run` |

A sandbox returns what it was created with in its own `experimental` field.

---

## Network policy

`experimental.network_policy` sets who can reach the sandbox's ports through its URL (`https://<sandbox-id>-<port>.…`), and what the sandbox can reach in turn. It has one allowlist per direction, and each direction is restricted only when its allowlist is given:

- **Without `inbound_allowlist`**, every port is open to everyone. **With it**, every inbound request is blocked, except those it admits. See [Inbound](#inbound).
- **Without `outbound_allowlist`**, the sandbox can connect to any public address. **With it**, only to the destinations it lists. See [Outbound](#outbound).
- An empty allowlist (`[]`) admits nothing in its direction.

### Inbound

```json
{
  "network_policy": {
    "inbound_allowlist": [
      { "ports": ["80", "8000-8100"] },
      { "ports": ["3000"], "requires_token": true },
      { "ports": ["*"], "from": ["10.0.0.0/8"] }
    ]
  }
}
```

This opens port 80 and ports 8000–8100 to everyone, port 3000 to anyone holding the agent token, and every port to the `10.0.0.0/8` network (port 3000 still needs the token there too, see below). Everything else is closed.

#### Rules

Each rule of `inbound_allowlist` (at most 128) admits requests:

| Field            | Description                                                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `ports`          | Required. The ports: single ports (`"80"`), inclusive ranges (`"8000-8100"`), or `"*"` for every port. Strings; at most 64 entries.         |
| `from`           | Optional. The clients: `"*"`, IPs, or CIDRs. Defaults to `["*"]`, every client. At most 64 entries.                                          |
| `requires_token` | Optional, default `false`. When `true`, a request is admitted only if it carries the sandbox's agent token (`agent.token`) in the `X-Sandbox-Token` header. |

#### How a request is decided

A request is admitted when a rule covers its port and its client. Otherwise it is refused with `403`.

Rules can overlap. When several rules cover a request, **`requires_token` wins**: if any of them requires the token, the request must carry it, even if another rule covering it needs none. So you can open a port to everyone and still require the token from some clients:

```json
{ "inbound_allowlist": [
  { "ports": ["80"] },
  { "ports": ["80"], "from": ["1.2.3.4"], "requires_token": true }
] }
```

Here `1.2.3.4` needs the token on port 80; every other client does not. Likewise, `{ "ports": ["*"], "requires_token": true }` puts the token on every port, whatever other rules open.

Also:

- An empty allowlist (`"inbound_allowlist": []`) closes every port.
- `X-Sandbox-Token` is always removed before the request reaches the sandbox.
- The agent port (57468, used by the SDKs) is never filtered: the agent authenticates every request itself.
- An invalid policy (an empty `ports` list, a bad port, range, IP or CIDR) is rejected when the sandbox is created.

### Outbound

```json
{
  "network_policy": {
    "outbound_allowlist": [
      { "to": ["api.example.com", "*.github.com"], "ports": ["443"] },
      { "to": ["db.example.org"], "ports": ["5432"] },
      { "to": ["203.0.113.0/24"] }
    ]
  }
}
```

This lets the sandbox reach `api.example.com` and every name under `github.com` over HTTPS, a Postgres database at `db.example.org` over TLS, and every port of the `203.0.113.0/24` network. Nothing else: other names do not even resolve. Inbound stays open, since the policy has no `inbound_allowlist`.

#### Rules

Each rule of `outbound_allowlist` (at most 128) admits connections:

| Field   | Description |
| ------- | ----------- |
| `to`    | Required. The destinations: `"*"`, IPs, CIDRs, host names (`"example.com"`, that name only), or `"*.example.com"` for every name under `example.com` (but not `example.com` itself). Host names only match HTTPS, HTTP and Postgres-over-TLS connections; see below. At most 64 entries. |
| `ports` | Optional. The ports: single ports (`"443"`), inclusive ranges (`"8000-8100"`), or `"*"`. Defaults to `["*"]`, every port. At most 64 entries. |

#### How a connection is decided

- **DNS** is answered by the node, whichever server the sandbox asks. Only names a rule admits resolve, to their real public addresses; other names do not exist, and are never looked up, so lookups of them cannot carry data out of the sandbox.
- **A TCP connection** is admitted when a rule covers its address and port, or else when a rule covers its port and the name it carries: the TLS server name (SNI) of an HTTPS connection or of a Postgres connection using TLS, or the `Host` of an HTTP request. The node resolves that name itself and connects to one of its addresses, so a name cannot be sent to another server.
- **Host name rules only work for protocols that carry the name.** For Postgres, connect with `sslmode=require` (or `verify-ca`/`verify-full`), as hosted databases like Neon, Supabase and RDS expect anyway; `sslmode=disable` is refused. MySQL, Redis, SSH and the like don't carry the name; reach them with an IP or CIDR rule.
- **UDP** other than DNS is never admitted, so HTTP/3 falls back to TCP.
- **Private, loopback and link-local addresses** are never reachable, whatever the rules say.
- An empty allowlist (`"outbound_allowlist": []`) blocks every connection, DNS included.

Allowing a public DNS server by address (say `{"to": ["8.8.8.8"]}`) also allows DNS over HTTPS and over TLS to it, which reaches every name; list names rather than resolvers.

### Response

A sandbox returns its policy in `experimental.network_policy`, or `null` without one, with the defaults filled in. A direction without an allowlist is `null`:

```json
"experimental": {
  "network_policy": {
    "inbound_allowlist": [
      { "ports": ["80", "8000-8100"], "from": ["*"], "requires_token": false },
      { "ports": ["3000"], "from": ["*"], "requires_token": true }
    ],
    "outbound_allowlist": [
      { "to": ["api.example.com"], "ports": ["*"] }
    ]
  }
}
```

### Examples

TypeScript:

```typescript
const sandbox = await sdk.sandboxes.create({
  snapshotAlias: "my-app@v1",
  experimental: {
    network_policy: {
      inbound_allowlist: [
        { ports: ["80"], from: ["10.0.0.0/8"] },
        { ports: ["3000"], requires_token: true },
      ],
      outbound_allowlist: [{ to: ["api.example.com"], ports: ["443"] }],
    },
  },
});

// Reach a token-protected port.
await fetch(`https://${sandbox.id}-3000.<domain>/`, {
  headers: { "X-Sandbox-Token": sandbox.vmInfo.agent.token! },
});
```

Python:

```python
sandbox = await sdk.sandboxes.create(
    snapshot_alias="my-app@v1",
    experimental={
        "network_policy": {
            "inbound_allowlist": [
                {"ports": ["80"], "from": ["10.0.0.0/8"]},
                {"ports": ["3000"], "requires_token": True},
            ],
            "outbound_allowlist": [{"to": ["api.example.com"], "ports": ["443"]}],
        }
    },
)
```

CLI (`sandboxes get` shows both allowlists under **Experimental**):

```bash
together-sandbox sandboxes create @my-app@v1 --experimental '{
  "network_policy": {"inbound_allowlist": [
    {"ports": ["80"], "from": ["10.0.0.0/8"]},
    {"ports": ["3000"], "requires_token": true}
  ],
  "outbound_allowlist": [{"to": ["api.example.com"], "ports": ["443"]}]}
}'
```
