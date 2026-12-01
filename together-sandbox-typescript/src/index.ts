// Client factories re-exported from generated code so consumers don't need
// to import from internal paths
export {
  createClient as createApiClient,
  createConfig as createApiConfig,
  type Client as ApiClient,
  type Config as ApiConfig,
} from "./api-clients/api/client/index.js";
export {
  createClient as createSandboxClient,
  createConfig as createSandboxConfig,
  type Client as SandboxApiClient,
  type Config as SandboxApiConfig,
} from "./api-clients/sandbox/client/index.js";

// Re-export commonly used generated model types so consumers don't need
// to reach into the `api-clients/` namespace
export type { ExecStdout } from "./api-clients/sandbox/index.js";

// Unified facade — recommended entry point
export { TogetherSandbox } from "./TogetherSandbox.js";
export { VERSION } from "./version.js";
export type {
  TogetherSandboxConfig,
  RetryConfig,
  RetryContext,
} from "./types.js";

// Public camelCase types and facade classes
export type {
  SandboxInfo,
  SandboxStatus,
  CreateSandboxParams,
  TerminationSnapshotParams,
} from "./types.js";
// Experimental features, in the API's own shape. They may change at short notice.
export type {
  CreateSandboxExperimental,
  SandboxExperimental,
  NetworkPolicy,
  AllowRule,
} from "./api-clients/api/types.gen.js";
export { Sandbox } from "./Sandbox.js";
export { HttpError } from "./errors.js";
export type {
  CreateSnapshotParams,
  CreateContextSnapshotParams,
  CreateImageSnapshotParams,
  CreateSnapshotResult,
  SnapshotProgress,
  Snapshot,
} from "./Snapshots.js";
export type { WatchOptions } from "./Sandbox.js";
export { Page } from "./pagination.js";
