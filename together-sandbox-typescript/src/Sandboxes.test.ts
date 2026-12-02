import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock all generated api-client modules before any other import so the module
// graph resolves without the actual generated files (which may not exist in CI).
vi.mock("./api-clients/api/index.js", () => ({
  listSandboxes: vi.fn(),
  createSandbox: vi.fn(),
}));
vi.mock("./api-clients/api/client/index.js", () => ({}));
vi.mock("./api-clients/sandbox/client/index.js", () => ({
  createClient: vi.fn(() => ({
    interceptors: { error: { use: vi.fn() } },
  })),
  createConfig: vi.fn(() => ({})),
}));
vi.mock("./Sandbox.js", () => ({
  Sandbox: class {
    id: string;
    constructor(data: { id: string }) {
      this.id = data.id;
    }
  },
}));

// Mock callApi so tests control what each API call returns without needing
// real HTTP clients. This mirrors the approach used in utils.test.ts.
vi.mock("./utils.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./utils.js")>();
  return { ...real, callApi: vi.fn() };
});

import { SandboxesNamespace } from "./Sandboxes.js";
import { callApi } from "./utils.js";
import * as api from "./api-clients/api/index.js";
import type { Client as ApiClient } from "./api-clients/api/client/index.js";
import { createConfig as createSandboxConfig } from "./api-clients/sandbox/client/index.js";
import { VERSION } from "./version.js";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const mockCallApi = vi.mocked(callApi);

function makeApiClient(): ApiClient {
  return {} as ApiClient;
}

function makeRawSandbox(overrides: Record<string, unknown> = {}) {
  return {
    id: "abc123",
    status: "running",
    organization_id: "org-1",
    project_id: "proj-1",
    snapshot_id: "11111111-1111-1111-1111-111111111111",
    cpu: 1,
    memory_bytes: 2147483648,
    tags: {},
    ttl: null,
    termination_policy: null,
    agent: {
      version: "1.0.0",
      token: "tok-xyz",
      url: "https://agent.example.com",
    },
    created_at: "2024-01-01T00:00:00Z",
    updated_at: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

// ─── SandboxesNamespace.create ────────────────────────────────────────────────

describe("SandboxesNamespace.create", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls the createSandbox API then waits for the sandbox", async () => {
    const createdRaw = makeRawSandbox({ id: "abc123", status: "starting" });
    const runningRaw = makeRawSandbox({ id: "abc123", status: "running" });

    // First callApi call → createSandbox, second → waitForSandbox
    mockCallApi
      .mockResolvedValueOnce(createdRaw)
      .mockResolvedValueOnce(runningRaw);

    const ns = new SandboxesNamespace(makeApiClient());
    await ns.create({ snapshotId: "snap-1" });

    expect(mockCallApi.mock.calls[0][0]).toBe("api.createSandbox");
    expect(mockCallApi.mock.calls[1][0]).toBe("api.waitForSandbox");
  });

  it("sends experimental features exactly as given", async () => {
    mockCallApi.mockImplementationOnce(async (_name, fn) => {
      await fn();
      return makeRawSandbox({ id: "abc123", status: "running" });
    });

    const experimental = {
      network_policy: {
        inbound_allowlist: [
          { ports: ["80", "8000-8100"], from: ["10.0.0.0/8"] },
          { ports: ["3000"], requires_token: true },
        ],
      },
    };
    const ns = new SandboxesNamespace(makeApiClient());
    await ns.create({ snapshotId: "snap-1", experimental });

    expect(vi.mocked(api.createSandbox)).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ experimental }),
      }),
    );
  });

  it("sends the User-Agent to the sandbox client", async () => {
    mockCallApi.mockResolvedValueOnce(makeRawSandbox({ status: "running" }));

    const ns = new SandboxesNamespace(makeApiClient(), undefined, "my-ua/1.0");
    await ns.create({ snapshotId: "snap-1" });

    expect(vi.mocked(createSandboxConfig)).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({ "User-Agent": "my-ua/1.0" }),
      }),
    );
  });

  it("defaults the sandbox client User-Agent to the SDK's", async () => {
    mockCallApi.mockResolvedValueOnce(makeRawSandbox({ status: "running" }));

    const ns = new SandboxesNamespace(makeApiClient());
    await ns.create({ snapshotId: "snap-1" });

    expect(vi.mocked(createSandboxConfig)).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({
          "User-Agent": `together-sandbox-typescript/${VERSION}`,
        }),
      }),
    );
  });

  it("calls waitForSandbox with the ID from createSandbox", async () => {
    const createdRaw = makeRawSandbox({ id: "new-id", status: "starting" });
    const runningRaw = makeRawSandbox({ id: "new-id", status: "running" });

    mockCallApi
      .mockResolvedValueOnce(createdRaw)
      .mockResolvedValueOnce(runningRaw);

    const ns = new SandboxesNamespace(makeApiClient());
    await ns.create({ snapshotAlias: "my-snap" });

    expect(mockCallApi).toHaveBeenCalledTimes(2);
    expect(mockCallApi.mock.calls[0][0]).toBe("api.createSandbox");
    expect(mockCallApi.mock.calls[1][0]).toBe("api.waitForSandbox");
  });

  it("returns a Sandbox with the id from the running sandbox", async () => {
    const createdRaw = makeRawSandbox({ id: "abc123", status: "starting" });
    const runningRaw = makeRawSandbox({ id: "abc123", status: "running" });

    mockCallApi
      .mockResolvedValueOnce(createdRaw)
      .mockResolvedValueOnce(runningRaw);

    const ns = new SandboxesNamespace(makeApiClient());
    const sandbox = await ns.create();

    expect(sandbox.id).toBe("abc123");
  });

  it("throws if waitForSandbox resolves to a non-running status", async () => {
    const createdRaw = makeRawSandbox({ id: "abc123", status: "starting" });
    const failedRaw = makeRawSandbox({
      id: "abc123",
      status: "failed_to_start",
      status_reason: "internal_error",
    });

    mockCallApi
      .mockResolvedValueOnce(createdRaw)
      .mockResolvedValueOnce(failedRaw);

    const ns = new SandboxesNamespace(makeApiClient());
    await expect(ns.create()).rejects.toThrow();
  });

  it("skips the wait when createSandbox already returns a running sandbox", async () => {
    const runningRaw = makeRawSandbox({ id: "abc123", status: "running" });

    mockCallApi.mockResolvedValueOnce(runningRaw);

    const ns = new SandboxesNamespace(makeApiClient());
    const sandbox = await ns.create();

    expect(mockCallApi).toHaveBeenCalledTimes(1);
    expect(mockCallApi.mock.calls[0][0]).toBe("api.createSandbox");
    expect(sandbox.id).toBe("abc123");
  });

  it("skips the wait and throws when createSandbox returns a settled failure", async () => {
    const failedRaw = makeRawSandbox({
      id: "abc123",
      status: "failed_to_start",
      status_reason: "out_of_capacity",
    });

    mockCallApi.mockResolvedValueOnce(failedRaw);

    const ns = new SandboxesNamespace(makeApiClient());
    await expect(ns.create()).rejects.toThrow(/failed to start/);
    expect(mockCallApi).toHaveBeenCalledTimes(1);
  });

  it("waits when createSandbox returns a terminating sandbox", async () => {
    const terminatingRaw = makeRawSandbox({ id: "abc123", status: "terminating" });
    const terminatedRaw = makeRawSandbox({ id: "abc123", status: "terminated" });

    mockCallApi
      .mockResolvedValueOnce(terminatingRaw)
      .mockResolvedValueOnce(terminatedRaw);

    const ns = new SandboxesNamespace(makeApiClient());
    await expect(ns.create()).rejects.toThrow(/terminated instead of reaching/);
    expect(mockCallApi.mock.calls[1][0]).toBe("api.waitForSandbox");
  });
});

// ─── SandboxesNamespace.connect ───────────────────────────────────────────────

describe("SandboxesNamespace.connect", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns a Sandbox without waiting when the sandbox is already running", async () => {
    mockCallApi.mockResolvedValueOnce(makeRawSandbox({ id: "sb_1", status: "running" }));

    const ns = new SandboxesNamespace(makeApiClient());
    const sandbox = await ns.connect("sb_1");

    expect(mockCallApi).toHaveBeenCalledTimes(1);
    expect(mockCallApi.mock.calls[0][0]).toBe("api.getSandbox");
    expect(sandbox.id).toBe("sb_1");
  });

  it("waits for a starting sandbox to reach running", async () => {
    mockCallApi
      .mockResolvedValueOnce(makeRawSandbox({ id: "sb_1", status: "starting" }))
      .mockResolvedValueOnce(makeRawSandbox({ id: "sb_1", status: "running" }));

    const ns = new SandboxesNamespace(makeApiClient());
    const sandbox = await ns.connect("sb_1");

    expect(mockCallApi.mock.calls[0][0]).toBe("api.getSandbox");
    expect(mockCallApi.mock.calls[1][0]).toBe("api.waitForSandbox");
    expect(sandbox.id).toBe("sb_1");
  });

  it("throws without waiting when the sandbox is already terminated", async () => {
    mockCallApi.mockResolvedValueOnce(makeRawSandbox({ id: "sb_1", status: "terminated" }));

    const ns = new SandboxesNamespace(makeApiClient());
    await expect(ns.connect("sb_1")).rejects.toThrow();
    expect(mockCallApi).toHaveBeenCalledTimes(1);
  });
});

// ─── SandboxesNamespace.list ──────────────────────────────────────────────────

describe("SandboxesNamespace.list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Run the thunk callApi is given so the query reaching the generated
    // client can be inspected.
    mockCallApi.mockImplementation((_op, thunk) => (thunk as () => never)());
    vi.mocked(api.listSandboxes).mockResolvedValue({
      data: [],
      next_cursor: null,
    } as never);
  });

  it("passes the status, snapshot and tag filters through to the query", async () => {
    const ns = new SandboxesNamespace(makeApiClient());
    await ns.list({
      limit: 50,
      statuses: ["running", "starting"],
      snapshotId: "snap-1",
      tags: { team: "platform" },
    });

    expect(vi.mocked(api.listSandboxes).mock.calls[0][0]?.query).toEqual({
      limit: 50,
      cursor: undefined,
      "statuses[]": ["running", "starting"],
      snapshot_id: "snap-1",
      tags: { team: "platform" },
    });
  });

  it("leaves the filters unset when no options are given", async () => {
    const ns = new SandboxesNamespace(makeApiClient());
    await ns.list();

    const query = vi.mocked(api.listSandboxes).mock.calls[0][0]?.query;
    expect(query?.["statuses[]"]).toBeUndefined();
    expect(query?.snapshot_id).toBeUndefined();
    expect(query?.tags).toBeUndefined();
  });
});
