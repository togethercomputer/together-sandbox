# TypeScript SDK — `together-sandbox`

## Installation

```bash
npm install together-sandbox
```

Requires Node.js 18+.

---

## Authentication

Set your Together AI API key as an environment variable:

```bash
export TOGETHER_API_KEY=your_api_key
```

Or pass it directly when constructing the client (see below).

---

## Quick start

```typescript
import { TogetherSandbox } from "together-sandbox";

const sdk = new TogetherSandbox({ apiKey: process.env.TOGETHER_API_KEY! });
const sandbox = await sdk.sandboxes.create({ snapshotAlias: "my-app@v1" });

const content = await sandbox.files.read("/package.json");
console.log(content);

await sandbox.terminate();
```

---

## `TogetherSandbox`

The main entry point for the SDK.

```typescript
const sdk = new TogetherSandbox(config: TogetherSandboxConfig);
```

### `TogetherSandboxConfig`

| Property  | Type          | Required | Description                                                                                                                                      |
| --------- | ------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apiKey`  | `string`      | Yes      | Together AI API key. Falls back to `TOGETHER_API_KEY` env var if not set.                                                                        |
| `baseUrl` | `string`      | No       | Override the management API base URL. Defaults to `https://api.bartender.codesandbox.io`. Also configurable via the `TOGETHER_BASE_URL` env var. |
| `retry`   | `RetryConfig` | No       | Retry configuration for transient failures. See [Retry](#retry) below.                                                                           |

### `sdk.sandboxes`

Sandbox lifecycle namespace.

#### `sdk.sandboxes.create(params?): Promise<Sandbox>`

Creates a new sandbox from a snapshot, starts the VM, and returns a connected [`Sandbox`](#sandbox) instance. This is the primary way to get a running sandbox — no separate `start()` call is needed.

```typescript
const sandbox = await sdk.sandboxes.create({
  snapshotAlias: "my-app@v1",
});
```

Resource params (`cpu`, `memoryBytes`) default to **1 vCPU / 2 GiB memory** if omitted.

| Property        | Type      | Required | Description                                                                            |
| --------------- | --------- | -------- | -------------------------------------------------------------------------------------- |
| `snapshotId`    | `string`  | \*       | ID of the snapshot to use. One of `snapshotId` or `snapshotAlias` is required.         |
| `snapshotAlias` | `string`  | \*       | Alias of the snapshot to use. One of `snapshotId` or `snapshotAlias` is required.      |
| `cpu`           | `number`  | No       | CPU allocation in cores (0.1–16). Default: `1` (1 vCPU).                               |
| `memoryBytes`   | `number`  | No       | Memory allocation in bytes (1–8 GB per CPU). Default: `2 * 1024 * 1024 * 1024` (2 GiB). |
| `ttl`           | `number`  | No       | Seconds after creation before the sandbox is automatically terminated.                 |
| `tags`          | `object`  | No       | Arbitrary key/value labels to attach to the sandbox.                                   |
| `terminationPolicy` | `object` | No    | Termination policy `{ snapshot: { memory?: boolean, aliases?: string[], ttl?: number, tags?: Record<string, string> } }`. `memory: true` also snapshots memory (hibernate). Omit for an ephemeral sandbox (no snapshot, deleted on termination). |

Sandboxes start automatically on creation, so there is no separate start step. A terminated sandbox cannot be used again — to continue from its state, create a new sandbox from the snapshot it produced (`snapshotAlias: "sandbox:<id>"`).

#### `sdk.sandboxes.get(sandboxId): Promise<SandboxInfo>`

Fetches a single sandbox's metadata by ID. Returns the same camelCased
`SandboxInfo` record that `sdk.sandboxes.list()` yields — not a connected
[`Sandbox`](#sandbox) instance, so it does not give you `.files`, `.execs`, or
the other in-VM namespaces. Use [`connect()`](#sdksandboxesconnectsandboxid-promisesandbox) for that.

```typescript
const info = await sdk.sandboxes.get("your-sandbox-id");
console.log(info.status, info.statusReason);
```

#### `sdk.sandboxes.connect(sandboxId): Promise<Sandbox>`

Connects to an existing sandbox by ID and returns a connected
[`Sandbox`](#sandbox) instance. If the sandbox is still in a transient status
(e.g. `starting`), it waits for it to settle. Throws if the sandbox does not
end up `running` (e.g. it is `terminated`).

```typescript
const sandbox = await sdk.sandboxes.connect("your-sandbox-id");
const content = await sandbox.files.read("/package.json");
```

#### `sdk.sandboxes.terminate(sandboxId, options?): Promise<void>`

Terminates a VM by sandbox ID. `options.snapshot` (`{ memory, aliases, ttl, tags }`) overrides what the sandbox's stored termination policy would snapshot for this teardown — omit it to use the stored policy, or pass `null` for an ephemeral teardown (no snapshot).

```typescript
await sdk.sandboxes.terminate("your-sandbox-id", {
  snapshot: { aliases: ["my-app@v2"] },
});
```

---

### `sdk.snapshots`

Snapshot creation namespace. Snapshots are images you can pass to `sdk.sandboxes.create()`.

#### `sdk.snapshots.create(params): Promise<CreateSnapshotResult>`

Create a snapshot from either a Docker build context (built remotely by default) or an existing Docker image.

**From a build context (remote build):**

Submit a Docker build context to Together's remote image-builder service. The service builds the image, pushes it to the internal registry, and the SDK then registers it as a snapshot. No local Docker installation is required.

```typescript
const result = await sdk.snapshots.create({
  context: "./my-app",
  dockerfile: "./my-app/Dockerfile.prod", // optional
  alias: "my-app@v1", // optional
  ttl: 86400, // optional — auto-retire the snapshot after N seconds
  onProgress: (event) => console.log(event.output),
});

// Use the snapshot ID to create a sandbox:
const sandbox = await sdk.sandboxes.create({
  snapshotId: result.snapshotId,
});
```

**From a public Docker image:**

The image is pulled and optimized by Together's remote image-builder service (including nydus conversion for fast cold-starts), then registered as a snapshot. No local Docker installation is required.

```typescript
const result = await sdk.snapshots.create({
  image: "node:22",
  alias: "my-node@latest", // optional
});

// Use the alias to create a sandbox:
const sandbox = await sdk.sandboxes.create({
  snapshotAlias: result.alias,
});
```

##### Context variant

| Parameter    | Type                                | Description                                                                                                 |
| ------------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `context`    | `string`                            | Path to the Docker build context directory. Mutually exclusive with `image`.                                |
| `dockerfile` | `string`                            | Path to a Dockerfile. Defaults to `Dockerfile` inside `context`. Only valid with `context`.                 |
| `cacheKey`   | `string`                            | Groups remote builds that share a layer cache; builds with the same key reuse each other's layers. Each snapshot builds under a freshly generated image name, so with no key there is nothing to match against and the cache never hits — set a stable key to get reuse. Lowercase path of alphanumerics, `.`, `_`, `-`, `/`; no tag; max 255 chars. Ignored for local builds. Only valid with `context`. |
| `alias`      | `string`                            | Alias for the snapshot. Format: `tag` or `namespace@tag`. Namespace defaults to the context directory name. |
| `onProgress` | `(event: SnapshotProgress) => void` | Optional progress callback. Receives `{ step, output }` at each stage.                                      |

##### Image variant

| Parameter    | Type                                | Description                                                                                                             |
| ------------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `image`      | `string`                            | Docker image name or reference (e.g. `node:22`, `registry.example.com/org/app:tag`). Mutually exclusive with `context`. |
| `alias`      | `string`                            | Alias for the snapshot. Format: `tag` or `namespace@tag`. Namespace defaults to the image name.                         |
| `onProgress` | `(event: SnapshotProgress) => void` | Optional progress callback.                                                                                             |

#### `CreateSnapshotResult`

| Property     | Type                  | Description                                           |
| ------------ | --------------------- | ----------------------------------------------------- |
| `snapshotId` | `string`              | ID of the created snapshot.                           |
| `alias`      | `string \| undefined` | The full alias (`namespace@tag`) if one was assigned. |

#### `SnapshotProgress`

| Property | Type     | Description                                                                                                 |
| -------- | -------- | ----------------------------------------------------------------------------------------------------------- |
| `step`   | `string` | Current stage: `"prepare"`, `"build"`, `"auth"`, `"push"`, `"register"`, or `"alias"`.                       |
| `output` | `string` | Human-readable progress message.                                                                            |

#### `sdk.snapshots.getById(id): Promise<Snapshot>`

Fetch snapshot metadata by ID.

```typescript
const snapshot = await sdk.snapshots.getById("snapshot-id");
```

#### `sdk.snapshots.getByAlias(alias): Promise<Snapshot>`

Fetch snapshot metadata by alias.

```typescript
const snapshot = await sdk.snapshots.getByAlias("my-app@v1");
```

#### `sdk.snapshots.list(options?): Promise<Page<Snapshot>>`

List snapshots. Returns a `Page` that is async-iterable across all pages —
iterate it directly to walk every snapshot, or use `getNextPage()` /
`nextCursor` for manual page-by-page control.

| Option           | Type                     | Description                                                             |
| ---------------- | ------------------------ | ------------------------------------------------------------------------- |
| `limit`          | `number`                 | Page size (1–100, default 20).                                          |
| `cursor`         | `string`                 | Start from an opaque cursor instead of the first page.                  |
| `excludeRetired` | `boolean`                | When true, retired snapshots are excluded. Default false.               |
| `tags`           | `Record<string, string>` | Matches snapshots whose tags contain all the given pairs.               |

```typescript
// Iterate every snapshot across all pages
for await (const snapshot of await sdk.snapshots.list()) {
  console.log(snapshot.id);
}

// Or page-by-page when the cursor matters
let page = await sdk.snapshots.list({ limit: 50 });
while (page.hasNextPage()) {
  console.log(page.data, page.nextCursor);
  page = await page.getNextPage();
}

// Only live snapshots for one service
const live = await sdk.snapshots.list({
  excludeRetired: true,
  tags: { service: "api" },
});
```

#### `sdk.sandboxes.list(options?): Promise<Page<SandboxInfo>>`

List sandboxes. Returns a `Page` (same shape as `snapshots.list()`).

| Option       | Type                     | Description                                               |
| ------------ | ------------------------ | --------------------------------------------------------- |
| `limit`      | `number`                 | Page size (1–100, default 20).                            |
| `cursor`     | `string`                 | Start from an opaque cursor instead of the first page.    |
| `statuses`   | `SandboxStatus[]`        | Matches sandboxes in any of the given statuses.           |
| `snapshotId` | `string`                 | Matches sandboxes created from the given snapshot.        |
| `tags`       | `Record<string, string>` | Matches sandboxes whose tags contain all the given pairs. |

`SandboxStatus` is one of `starting`, `running`, `terminating`, `terminated`,
`failed_to_start`, `recovering`, `unrecovered`.

```typescript
for await (const sandbox of await sdk.sandboxes.list()) {
  console.log(sandbox.id);
}

// Running sandboxes for one team
const running = await sdk.sandboxes.list({
  statuses: ["running"],
  tags: { team: "platform" },
});

// Every sandbox booted from one snapshot
const fromSnapshot = await sdk.sandboxes.list({ snapshotId: "snapshot-id" });
```

#### `sdk.snapshots.alias(snapshotId, alias): Promise<void>`

Assign (or update) an alias on an existing snapshot.

```typescript
await sdk.snapshots.alias("snapshot-id", "my-app@v2");
```

#### `sdk.snapshots.retire(id): Promise<Snapshot>`

Retire a snapshot by ID and return the retired snapshot. Once retired, the snapshot can no longer be used to create new sandboxes, and it is eventually deleted, but only once no sandbox still references it.

```typescript
const retired = await sdk.snapshots.retire("snapshot-id");
```

---

## `Sandbox`

A connected, running VM. Returned by `sdk.sandboxes.create()` and `sdk.sandboxes.connect()`. All sub-namespaces are available as properties.

### Properties

| Property | Type           | Description                                |
| -------- | -------------- | ------------------------------------------ |
| `id`     | `string`       | The sandbox/VM ID.                         |
| `vmInfo` | `SandboxModel` | Raw sandbox record (id, status, agent, etc.). |

---

### `sandbox.files`

File system operations.

#### `files.read(path): Promise<string>`

Read the content of a file.

```typescript
const content = await sandbox.files.read("/src/index.ts");
```

#### `files.readRaw(path): Promise<Uint8Array>`

Read a file's raw bytes, without JSON/base64 wrapping. Use this for binary
files (images, archives, etc.) instead of `read`, which returns text content
and base64-encodes non-UTF-8 bytes.

```typescript
const bytes = await sandbox.files.readRaw("/assets/logo.png");
```

#### `files.create(path, content): Promise<string>`

Create or overwrite a file. Content can be a `string`, `Blob`, or `File`.

```typescript
await sandbox.files.create("/hello.txt", "Hello, world!");
```

#### `files.delete(path): Promise<void>`

Delete a file.

```typescript
await sandbox.files.delete("/old-file.txt");
```

#### `files.move(from, to): Promise<void>`

Move a file.

```typescript
await sandbox.files.move("/src/old.ts", "/src/new.ts");
```

#### `files.copy(from, to): Promise<void>`

Copy a file.

```typescript
await sandbox.files.copy("/src/template.ts", "/src/copy.ts");
```

#### `files.stat(path): Promise<FileInfo>`

Get file metadata (size, type, modified time, etc.).

```typescript
const info = await sandbox.files.stat("/package.json");
```

#### `files.watch(path, options?): Promise<ReadableStream>`

Watch a directory for file system changes via SSE.

```typescript
const stream = await sandbox.files.watch("/src", {
  recursive: true,
  ignorePatterns: ["node_modules/**"],
});
```

`WatchOptions`:

| Property         | Type       | Description                        |
| ---------------- | ---------- | ---------------------------------- |
| `recursive`      | `boolean`  | Watch subdirectories recursively.  |
| `ignorePatterns` | `string[]` | Glob patterns for paths to ignore. |

---

### `sandbox.directories`

Directory operations.

#### `directories.list(path): Promise<FileInfo[]>`

List the contents of a directory.

```typescript
const files = await sandbox.directories.list("/src");
```

#### `directories.create(path): Promise<void>`

Create a directory (including any missing parent directories).

```typescript
await sandbox.directories.create("/src/utils");
```

#### `directories.delete(path): Promise<void>`

Delete a directory.

```typescript
await sandbox.directories.delete("/tmp/scratch");
```

---

### `sandbox.execs`

Shell execution operations.

#### `execs.list(): Promise<Exec[]>`

List all active execs.

```typescript
const execs = await sandbox.execs.list();
```

#### `execs.create(body): Promise<Exec>`

Create a new exec (run a command).

```typescript
const exec = await sandbox.execs.create({
  command: "npm",
  args: ["install"],
  cwd: "/workspace",
});
```

#### `execs.start(id): Exec`

Start an exec configured with `autostart=false`. Will succeed if in `CREATED` or `RUNNING` state, or returns `409` error.

```typescript
const exec = await sandbox.execs.start("exec-id");
```

#### `execs.get(id): Promise<Exec>`

Get an exec by ID.

```typescript
const exec = await sandbox.execs.get("exec-id");
```

#### `execs.exec(command, args, opts?): Promise<{ exitCode: number; output: string }>`

Run a command to completion and return its result. Creates an exec with `autostart: true`, streams its output via SSE, and waits for the process to exit. Resolves to an object with the final `exitCode` and the joined output.

The third parameter `opts` accepts the same fields as `execs.create()` minus `command`, `args` and `autostart` (e.g. `cwd`, `env`, `user`, `pty`).

Returned object shape:

- `exitCode` (`number`) — the process's exit code. Guaranteed to be present; if the stream ends without an exit code event the promise rejects instead.
- `output` (`string`) — the concatenation of all stdout and stderr chunks in arrival order. Use `getOutput()` or `streamOutput()` if you need per-chunk metadata (type, sequence, timestamp).

Throws if the stream ends without delivering an exit code (e.g. the process was killed externally or the sandbox was shut down mid-run).

```typescript
const result = await sandbox.execs.exec("sh", [
  "-c",
  "echo hello && echo oops >&2 && exit 3",
]);

console.log(result.exitCode); // 3
console.log(result.output); // "hello\noops\n" — stdout and stderr interleaved by arrival order
```

#### `execs.delete(id): Promise<void>`

Delete an exec.

```typescript
await sandbox.execs.delete("exec-id");
```

#### `execs.streamOutput(id, lastSequence?): Promise<ReadableStream>`

Stream exec output via SSE. Optionally provide `lastSequence` to resume from a specific point.

```typescript
const stream = await sandbox.execs.streamOutput("exec-id");
```

#### `execs.getOutput(id, lastSequence?): Promise<{ exitCode?: number; output: ExecStdout[] }>`

One-shot poll for the exec output buffer (non-streaming). Returns the same `{ exitCode, output }` shape as `execs.exec()` — the only difference is that `exitCode` may be `undefined` here because the process may still be running when polled, and `output` is the per-event array rather than a joined string. Use `streamOutput()` if you want individual events as they arrive.

Returned object shape:

- `exitCode` (`number` or `undefined`) — the process's exit code, or `undefined` if the process hasn't exited yet.
- `output` (`ExecStdout[]`) — output events received so far, in arrival order. Each event has `type`, `output`, `sequence`, and optionally `timestamp` and `exitCode`.

```typescript
const result = await sandbox.execs.getOutput("exec-id");
if (result.exitCode !== undefined) {
  console.log(`Process exited with ${result.exitCode}`);
}
for (const event of result.output) {
  console.log(event.output);
}
```

#### `execs.sendStdin(id, body): Promise<void>`

Send stdin input to a running exec.

```typescript
await sandbox.execs.sendStdin("exec-id", { input: "yes\n" });
```

#### `execs.streamList(): Promise<ReadableStream>`

Stream the live list of all active execs via SSE.

```typescript
const stream = await sandbox.execs.streamList();
```

---

### `sandbox.ports`

Port discovery.

#### `ports.list(): Promise<PortInfo[]>`

List all open ports in the sandbox.

```typescript
const ports = await sandbox.ports.list();
```

#### `ports.streamList(): Promise<ReadableStream>`

Stream port changes via SSE.

```typescript
const stream = await sandbox.ports.streamList();
```

#### `ports.getUrl(port: number): string`

The public URL of `port` in this sandbox. The SDK builds it from the sandbox's
agent URL, so you don't need to know which region or cluster the sandbox runs
in. It makes no network request.

Throws if `port` is not an integer from 1 to 65535, or if the sandbox has no
agent URL yet (it is not running).

```typescript
const url = sandbox.ports.getUrl(3000);
```

---

### Lifecycle methods

#### `sandbox.terminate(options?): Promise<void>`

Terminate this VM. After this the sandbox is terminal and cannot be used again.

`options.snapshot` (`{ memory, aliases, ttl, tags }`) overrides what this
teardown snapshots — omit it to use the sandbox's stored termination policy, or
pass `null` for an ephemeral teardown (no snapshot).

```typescript
// Use the stored termination policy
await sandbox.terminate();

// Snapshot the filesystem and alias it, so a new sandbox can start from it
await sandbox.terminate({ snapshot: { aliases: ["my-app@v2"] } });

// Snapshot the filesystem and memory, so a new sandbox can resume from it
await sandbox.terminate({ snapshot: { memory: true } });
```

`memory` defaults to `false`. A sandbox created from a snapshot with memory
resumes with its processes intact.

---

## Static factory methods on `Sandbox`

These are convenience classmethods that create a temporary SDK client internally — useful when you only need to perform a single operation.

### `Sandbox.create(config, params): Promise<Sandbox>`

Creates a sandbox from a snapshot, starts the VM, and returns a connected [`Sandbox`](#sandbox) instance.

```typescript
const sandbox = await Sandbox.create(
  { apiKey: process.env.TOGETHER_API_KEY! },
  { snapshotId: "your-snapshot-id" },
);
```

### `Sandbox.terminate(sandboxId, config, options?): Promise<void>`

```typescript
await Sandbox.terminate("your-sandbox-id", {
  apiKey: process.env.TOGETHER_API_KEY!,
});
```

---

## Errors

### `HttpError`

Thrown by SDK operations for **every** failure. Extends the built-in `Error`.
HTTP-level errors (non-success status) and transport-level failures (DNS,
timeout, connection refused, TLS) both surface as `HttpError`, distinguished
by the `status` field.

| Property  | Type     | Description                                                                           |
| --------- | -------- | ------------------------------------------------------------------------------------- |
| `message` | `string` | Formatted message including the underlying API error code or transport cause.         |
| `status`  | `number` | HTTP status code, or `0` as a sentinel for transport failures (no response received). |

Because `0` is not a valid HTTP status, you can use `e.status === 0` to branch
on "the request never reached the server" without losing the rest of the
error-handling shape. The original `TypeError` from `fetch` is preserved in the
formatted message but isn't exposed as a separate field.

```typescript
import { HttpError } from "together-sandbox";

try {
  await sdk.snapshots.getById("...");
} catch (e) {
  if (e instanceof HttpError) {
    if (e.status === 0) {
      // transport-level failure (DNS / timeout / connection refused)
    } else if (e.status === 404) {
      // not found
      return null;
    }
  }
  throw e;
}
```

---

## Retry

All operations automatically retry on transient failures. By default:

- **HTTP status codes** `408`, `429`, `500`, `502`, `503`, `504` trigger a retry.
- **Transport-level failures** (connection refused, timeout, TLS errors, etc.) — these surface as `HttpError` with `status === 0` — trigger a retry.
- **3 total attempts** (1 initial + 2 retries).
- **Exponential backoff**: starts at 500 ms, doubles each attempt, plus up to 250 ms of random jitter.

Pass a `RetryConfig` to `new TogetherSandbox({ retry: ... })` to customise this behaviour.

### `RetryConfig`

| Property      | Type                                                                     | Default | Description                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maxAttempts` | `number`                                                                 | `3`     | Total number of attempts (including the first). Set to `1` to disable retries.                                                                                                |
| `shouldRetry` | `(ctx: RetryContext) => boolean \| number \| Promise<boolean \| number>` | —       | Override the retry decision. Return `false` to abort immediately, `true` to retry with the default backoff delay, or a `number` (milliseconds) to retry after a custom delay. |
| `onRetry`     | `(ctx: RetryContext) => void \| Promise<void>`                           | —       | Called before each retry. Use for logging, metrics, or UI progress updates.                                                                                                   |

### `RetryContext`

| Field       | Type                  | Description                                                                                      |
| ----------- | --------------------- | ------------------------------------------------------------------------------------------------ |
| `operation` | `string`              | The operation that failed, e.g. `'api.terminateSandbox'`, `'files.read'`.                        |
| `attempt`   | `number`              | 1-based number of the attempt that just failed.                                                  |
| `error`     | `unknown`             | The [`HttpError`](#httperror) that was thrown.                                                   |
| `status`    | `number \| undefined` | HTTP status code, or `0` for transport-level failures.                                           |
| `delay`     | `number`              | **Milliseconds** to wait before the next attempt (default computed, override via `shouldRetry`). |

### Example

```typescript
import {
  TogetherSandbox,
  type RetryConfig,
  type RetryContext,
} from "together-sandbox";

const sdk = new TogetherSandbox({
  apiKey: process.env.TOGETHER_API_KEY!,
  retry: {
    maxAttempts: 4,
    shouldRetry: ({ operation, attempt, status }: RetryContext) => {
      // Never retry snapshot creation — it is not idempotent
      if (operation === "snapshots.create") return false;
      // Give up after attempt 3 on auth errors
      if (status === 401 || status === 403) return false;
      return true; // retry everything else with default backoff
    },
    onRetry: ({ operation, attempt, status, delay }: RetryContext) => {
      const label = status === 0 ? "transport" : `HTTP ${status}`;
      console.warn(
        `[retry] ${operation} attempt ${attempt} failed (${label}) — retrying in ${delay} ms`,
      );
    },
  },
});
```

> **Note — `snapshots.create` is not idempotent.** Retrying after a transient 500 once the snapshot has already been created will register a duplicate. Exclude it via `shouldRetry` as shown above, or use the shorthand:
>
> ```typescript
> shouldRetry: ({ operation }) => operation !== "snapshots.create";
> ```

---

## Environment variables

| Variable            | Description                                     |
| ------------------- | ----------------------------------------------- |
| `TOGETHER_API_KEY`  | Required. Your Together AI API key.             |
| `TOGETHER_BASE_URL` | Optional. Override the management API base URL. |
