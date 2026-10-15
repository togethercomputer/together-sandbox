import * as api from "./api-clients/api/index.js";
import * as sandboxApi from "./api-clients/sandbox/index.js";
import { type Client as SandboxApiClient } from "./api-clients/sandbox/client/index.js";
import type {
  CreateSandboxParams,
  TerminationSnapshotParams,
  RetryConfig,
  SandboxInfo,
  TogetherSandboxConfig,
} from "./types.js";
import { type Client as ApiClient } from "./api-clients/api/client/index.js";
import { TogetherSandbox } from "./TogetherSandbox.js";
import {
  autoClosingStream,
  callApi,
  previewUrl,
  terminationSnapshotBody,
} from "./utils.js";
import { describeLifecycleFailure } from "./lifecycle.js";

/**
 * Options for watching a directory.
 */
export interface WatchOptions {
  /** Whether to watch directories recursively. */
  recursive?: boolean;
  /** Glob patterns to ignore certain files or directories. */
  ignorePatterns?: Array<string>;
}

/**
 * A running VM with a pre-configured sandbox client attached.
 *
 * All sandbox sub-namespaces (`.files`, `.execs`, etc.) are
 * delegated directly to the underlying sandbox client, so callers never
 * need to think about client instantiation or URL/token wiring.
 *
 * @example
 * ```typescript
 * const sandbox = await sdk.sandboxes.create({ snapshotId: "my-snapshot-id" });
 * const file = await sandbox.files.read("/src/index.ts");
 * await sandbox.execs.create({ command: "ls", args: ["-la"] });
 * await sandbox.terminate();
 * ```
 */
export class Sandbox {
  constructor(
    public readonly vmInfo: SandboxInfo,
    private readonly _sandboxClient: SandboxApiClient,
    private readonly _apiClient: ApiClient,
    private readonly _retryConfig?: RetryConfig,
  ) {}

  /** The VM/sandbox ID. */
  get id(): string {
    if (!this.vmInfo.id) throw new Error("Sandbox has no ID");
    return this.vmInfo.id;
  }

  // ── Sandbox sub-namespace delegation ──────────────────────────────────────

  /** File system operations (read, create, delete, move, copy, stat, watch). */
  get files() {
    const client = this._sandboxClient;
    return {
      read: async (path: string) => {
        const result = await callApi(
          "sandbox.files.read",
          () =>
            sandboxApi.readFile({
              client,
              path: { path },
            }),
          this._retryConfig,
        );
        return result.content;
      },
      /**
       * Read a file's raw bytes, without JSON/base64 wrapping. Use this for
       * binary files (images, archives, etc.) instead of `read`, which returns
       * text content and base64-encodes non-UTF-8 bytes.
       */
      readRaw: async (path: string): Promise<Uint8Array> => {
        // Same endpoint as `read`, but `Accept: application/octet-stream`
        // asks the agent for the raw bytes instead of the JSON response.
        const result = await callApi<unknown>(
          "sandbox.files.readRaw",
          () =>
            sandboxApi.readFile({
              client,
              path: { path },
              headers: { Accept: "application/octet-stream" },
            }),
          this._retryConfig,
        );
        if (result instanceof Blob) {
          return new Uint8Array(await result.arrayBuffer());
        }
        // Older agents ignore the Accept header and always return JSON
        return decodeFileReadResponse(result as sandboxApi.FileReadResponse);
      },
      create: async (path: string, content: string | Blob | File) => {
        const body =
          typeof content === "string"
            ? new Blob([content], { type: "application/octet-stream" })
            : content;

        const result = await callApi(
          "sandbox.files.create",
          () =>
            sandboxApi.createFile({
              client,
              path: { path },
              body,
            }),
          this._retryConfig,
        );
        return result.content;
      },
      delete: async (path: string) => {
        await callApi(
          "sandbox.files.delete",
          () =>
            sandboxApi.deleteFile({
              client,
              path: { path },
            }),
          this._retryConfig,
        );
      },
      move: async (from: string, to: string) => {
        await callApi(
          "sandbox.files.move",
          () =>
            sandboxApi.performFileAction({
              client,
              path: { path: from },
              body: { action: "move" as const, destination: to },
            }),
          this._retryConfig,
        );
      },
      copy: async (from: string, to: string) => {
        await callApi(
          "sandbox.files.copy",
          () =>
            sandboxApi.performFileAction({
              client,
              path: { path: from },
              body: { action: "copy" as const, destination: to },
            }),
          this._retryConfig,
        );
      },
      stat: async (path: string) => {
        const result = await callApi(
          "sandbox.files.stat",
          () =>
            sandboxApi.getFileStat({
              client,
              path: { path },
            }),
          this._retryConfig,
        );
        return result;
      },
      watch: async (path: string, options?: WatchOptions) => {
        return autoClosingStream((signal) =>
          sandboxApi.createWatcher({
            client,
            path: { path },
            query: options
              ? {
                  recursive: options.recursive,
                  ignorePatterns: options.ignorePatterns,
                }
              : undefined,
            signal,
          }),
        );
      },
    };
  }

  /** Directory operations (list, create, delete). */
  get directories() {
    const client = this._sandboxClient;
    return {
      list: async (path: string) => {
        const result = await callApi(
          "sandbox.directories.list",
          () =>
            sandboxApi.listDirectory({
              client,
              path: { path },
            }),
          this._retryConfig,
        );
        return result.files;
      },
      create: async (path: string) => {
        await callApi(
          "sandbox.directories.create",
          () =>
            sandboxApi.createDirectory({
              client,
              path: { path },
            }),
          this._retryConfig,
        );
      },
      delete: async (path: string) => {
        await callApi(
          "sandbox.directories.delete",
          () =>
            sandboxApi.deleteDirectory({
              client,
              path: { path },
            }),
          this._retryConfig,
        );
      },
    };
  }

  /** Shell exec operations (list, create, get, start, delete, streamOutput, sendStdin, streamList). */
  get execs() {
    const client = this._sandboxClient;
    return {
      list: async () => {
        const result = await callApi(
          "sandbox.execs.list",
          () =>
            sandboxApi.listExecs({
              client,
            }),
          this._retryConfig,
        );
        return result.execs;
      },
      create: async (
        body: Parameters<typeof sandboxApi.createExec>[0]["body"],
      ) => {
        const result = await callApi(
          "sandbox.execs.create",
          () =>
            sandboxApi.createExec({
              client,
              body,
            }),
          this._retryConfig,
        );
        return result;
      },
      get: async (id: string) => {
        const result = await callApi(
          "sandbox.execs.get",
          () =>
            sandboxApi.getExec({
              client,
              path: { id },
            }),
          this._retryConfig,
        );
        return result;
      },
      start: async (id: string) => {
        const result = await callApi(
          "sandbox.execs.start",
          () =>
            sandboxApi.startExec({
              client,
              path: { id },
              body: {},
            }),
          this._retryConfig,
        );
        return result;
      },
      delete: async (id: string) => {
        await callApi(
          "sandbox.execs.delete",
          () =>
            sandboxApi.deleteExec({
              client,
              path: { id },
            }),
          this._retryConfig,
        );
      },
      streamOutput: async (id: string, lastSequence?: number) => {
        return autoClosingStream((signal) =>
          sandboxApi.streamExecOutput({
            client,
            path: { id },
            query: lastSequence !== undefined ? { lastSequence } : undefined,
            signal,
          }),
        );
      },
      exec: async (
        command: string,
        args: string[],
        opts?: Omit<
          Parameters<typeof sandboxApi.createExec>[0]["body"],
          "command" | "args" | "autostart"
        >,
      ) => {
        const exec = await this.execs.create({
          ...opts,
          command,
          args,
          autostart: true,
        });

        const chunks: string[] = [];
        let exitCode: number | undefined;
        const stream = await this.execs.streamOutput(exec.id);

        for await (const event of stream) {
          chunks.push(event.output);
          if (typeof event.exitCode === "number") {
            exitCode = event.exitCode;
            break;
          }
        }

        if (exitCode === undefined) {
          throw new Error(
            `exec(${command}) stream ended without an exit code — the process may have been killed externally or the sandbox shut down`,
          );
        }

        return { exitCode, output: chunks.join("") };
      },
      getOutput: async (id: string, lastSequence?: number) => {
        const events = await callApi(
          "sandbox.execs.getOutput",
          () =>
            sandboxApi.getExecOutput({
              client,
              path: { id },
              query: lastSequence !== undefined ? { lastSequence } : undefined,
            }),
          this._retryConfig,
        );
        const exitCode = events.find(
          (e) => typeof e.exitCode === "number",
        )?.exitCode;
        const output = events.map((e) => e.output).join("");
        return { exitCode, output };
      },
      sendStdin: async (
        id: string,
        body: Parameters<typeof sandboxApi.execExecStdin>[0]["body"],
      ) => {
        const result = await callApi(
          "sandbox.execs.sendStdin",
          () =>
            sandboxApi.execExecStdin({
              client,
              path: { id },
              body,
            }),
          this._retryConfig,
        );
        return result;
      },
      streamList: async () => {
        return autoClosingStream((signal) =>
          sandboxApi.streamExecsList({ client, signal }),
        );
      },
    };
  }

  /** Port operations (list, streamList, getUrl). */
  get ports() {
    const client = this._sandboxClient;
    return {
      list: async () => {
        const result = await callApi(
          "sandbox.ports.list",
          () =>
            sandboxApi.listPorts({
              client,
            }),
          this._retryConfig,
        );
        return result.ports;
      },
      streamList: async () => {
        return autoClosingStream((signal) =>
          sandboxApi.streamPortsList({ client, signal }),
        );
      },
      getUrl: (port: number) => previewUrl(this.vmInfo, port),
    };
  }

  // ── VM lifecycle methods ──────────────────────────────────────────────────

  /**
   * Terminate this VM. After this the sandbox is terminal and cannot be used
   * again. `snapshot` overrides what the stored termination policy would
   * snapshot for this teardown (omit to use the stored policy; `null` to make
   * it ephemeral).
   */
  async terminate(options?: {
    snapshot?: TerminationSnapshotParams | null;
  }): Promise<void> {
    await callApi(
      "api.terminateSandbox",
      () =>
        api.terminateSandbox({
          client: this._apiClient,
          path: { id: this.id },
          body: {
            snapshot: terminationSnapshotBody(options?.snapshot),
          },
        }),
      this._retryConfig,
    );

    const waitResult = await callApi(
      "api.waitForSandbox",
      () =>
        api.waitForSandbox({
          client: this._apiClient,
          path: { id: this.id },
        }),
      this._retryConfig,
    );

    if (waitResult.status !== "terminated") {
      throw new Error(describeLifecycleFailure(waitResult, "terminated"));
    }
  }

  // ── Static factory methods ─────────────────────────────────────────────

  /**
   * Create a sandbox in a single call (static factory).
   *
   * @example
   * ```typescript
   * const sandbox = await Sandbox.create(
   *   { apiKey: process.env.TOGETHER_API_KEY! },
   *   { snapshotId: "my-snapshot-id" },
   * );
   * ```
   */
  static async create(
    config: TogetherSandboxConfig,
    params?: CreateSandboxParams,
  ): Promise<Sandbox> {
    const sdk = new TogetherSandbox(config);
    return sdk.sandboxes.create(params);
  }

  /**
   * Terminate a sandbox by ID without needing a running Sandbox instance.
   *
   * @example
   * ```typescript
   * await Sandbox.terminate("my-sandbox-id", {
   *   apiKey: process.env.TOGETHER_API_KEY!,
   * });
   * ```
   */
  static async terminate(
    sandboxId: string,
    config: TogetherSandboxConfig,
    options?: {
      snapshot?: TerminationSnapshotParams | null;
    },
  ): Promise<void> {
    const sdk = new TogetherSandbox(config);
    await sdk.sandboxes.terminate(sandboxId, options);
  }
}

function decodeFileReadResponse(
  result: sandboxApi.FileReadResponse,
): Uint8Array {
  if (result.encoding === "base64") {
    return Uint8Array.from(atob(result.content), (c) => c.charCodeAt(0));
  }
  return new TextEncoder().encode(result.content);
}
