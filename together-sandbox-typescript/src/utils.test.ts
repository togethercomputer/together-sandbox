import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  autoClosingStream,
  callApi,
  previewUrl,
  terminationPolicyBody,
  terminationSnapshotBody,
  withRetry,
} from "./utils.js";
import type { RetryContext, SandboxInfo } from "./types.js";
import { HttpError } from "./errors.js";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function createMockResponse(status: number): Response {
  return {
    status,
    statusText: `Status ${status}`,
  } as unknown as Response;
}

function createApiResult<T>(
  data?: T,
  error?: unknown,
  status = 200,
): {
  data?: T;
  error?: unknown;
  response: Response;
} {
  return {
    data,
    error,
    response: createMockResponse(status),
  };
}

// ─── Success Path ────────────────────────────────────────────────────────────

describe("callApi", () => {
  describe("success path", () => {
    it("returns result.data when fn succeeds on first attempt", async () => {
      const fn = vi.fn(async () => createApiResult({ foo: "bar" }));

      const result = await callApi("testOp", fn);

      expect(result).toEqual({ foo: "bar" });
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it("does not call onRetry when fn succeeds", async () => {
      const onRetry = vi.fn();
      const fn = vi.fn(async () => createApiResult({ foo: "bar" }));
      await callApi("testOp", fn, { onRetry });

      expect(onRetry).not.toHaveBeenCalled();
    });
  });

  // ─── Default Retry on HTTP Status ────────────────────────────────────────

  describe("default retry on HTTP status", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("retries on status 429 (Too Many Requests)", async () => {
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("429"), 429),
        )
        .mockResolvedValueOnce(
          createApiResult({ success: true }, undefined, 200),
        );

      const promise = callApi("testOp", fn);
      await vi.runAllTimersAsync();
      const result = await promise;

      expect(result).toEqual({ success: true });
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("retries on status 500 (Internal Server Error)", async () => {
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("500"), 500),
        )
        .mockResolvedValueOnce(
          createApiResult({ fixed: true }, undefined, 200),
        );

      const promise = callApi("testOp", fn);
      await vi.runAllTimersAsync();
      const result = await promise;

      expect(result).toEqual({ fixed: true });
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("retries on status 502 (Bad Gateway)", async () => {
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("502"), 502),
        )
        .mockResolvedValueOnce(createApiResult({ ok: true }, undefined, 200));

      const promise = callApi("testOp", fn);
      await vi.runAllTimersAsync();
      const result = await promise;

      expect(result).toEqual({ ok: true });
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("retries on status 503 (Service Unavailable)", async () => {
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("503"), 503),
        )
        .mockResolvedValueOnce(
          createApiResult({ ready: true }, undefined, 200),
        );

      const promise = callApi("testOp", fn);
      await vi.runOnlyPendingTimersAsync();
      const result = await promise;

      expect(result).toEqual({ ready: true });
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("retries on status 504 (Gateway Timeout)", async () => {
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("504"), 504),
        )
        .mockResolvedValueOnce(
          createApiResult({ timeout: false }, undefined, 200),
        );

      const promise = callApi("testOp", fn);
      await vi.runAllTimersAsync();
      const result = await promise;

      expect(result).toEqual({ timeout: false });
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("retries on status 408 (Request Timeout)", async () => {
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("408"), 408),
        )
        .mockResolvedValueOnce(
          createApiResult({ alive: true }, undefined, 200),
        );

      const promise = callApi("testOp", fn);
      await vi.runAllTimersAsync();
      const result = await promise;

      expect(result).toEqual({ alive: true });
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("does NOT retry on status 400 (Bad Request)", async () => {
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("Bad Request"), 400),
        );

      const assertion = expect(callApi("testOp", fn)).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it("does NOT retry on status 401 (Unauthorized)", async () => {
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("Unauthorized"), 401),
        );

      const assertion = expect(callApi("testOp", fn)).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it("does NOT retry on status 403 (Forbidden)", async () => {
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("Forbidden"), 403),
        );

      const assertion = expect(callApi("testOp", fn)).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it("does NOT retry on status 404 (Not Found)", async () => {
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("Not Found"), 404),
        );

      const assertion = expect(callApi("testOp", fn)).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it("exhausts maxAttempts (default 3) and then throws", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, new Error("500"), 500));

      const assertion = expect(callApi("testOp", fn)).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;
      expect(fn).toHaveBeenCalledTimes(3);
    });

    it("fn is called exactly N times where N = maxAttempts", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, new Error("500"), 500));

      const assertion = expect(
        callApi("testOp", fn, { maxAttempts: 2 }),
      ).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;
      expect(fn).toHaveBeenCalledTimes(2);
    });
  });

  // ─── Default Retry on Network Error ──────────────────────────────────────

  describe("default retry on network error", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("retries when fn throws TypeError (fetch network failure)", async () => {
      const fn = vi
        .fn()
        .mockRejectedValueOnce(new TypeError("network error"))
        .mockResolvedValueOnce(createApiResult({ success: true }));

      const promise = callApi("testOp", fn);
      await vi.runAllTimersAsync();
      const result = await promise;

      expect(result).toEqual({ success: true });
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("wraps fetch TypeError into HttpError with status 0 after maxAttempts", async () => {
      const fn = vi.fn().mockRejectedValue(new TypeError("network error"));

      const errPromise = callApi("testOp", fn, { maxAttempts: 2 }).catch(
        (e) => e,
      );
      await vi.runAllTimersAsync();
      const err = await errPromise;

      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(0);
      expect((err as HttpError).message).toContain("network error");
      expect(fn).toHaveBeenCalledTimes(2);
    });
  });

  // ─── shouldRetry Override ────────────────────────────────────────────────

  describe("shouldRetry override", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("returning false stops immediately, even for a retryable status", async () => {
      const shouldRetry = vi.fn().mockReturnValue(false);
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, new Error("500"), 500));

      await expect(callApi("testOp", fn, { shouldRetry })).rejects.toThrow();
      expect(fn).toHaveBeenCalledTimes(1);
      expect(shouldRetry).toHaveBeenCalledTimes(1);
    });

    it("returning true retries with default delay", async () => {
      const shouldRetry = vi.fn().mockReturnValue(true);
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("400"), 400),
        )
        .mockResolvedValueOnce(createApiResult({ ok: true }));

      const promise = callApi("testOp", fn, { shouldRetry });
      await vi.runAllTimersAsync();
      const result = await promise;

      expect(result).toEqual({ ok: true });
      expect(fn).toHaveBeenCalledTimes(2);
      expect(shouldRetry).toHaveBeenCalledTimes(1);
    });

    it("returning a number retries with that custom delay", async () => {
      const shouldRetry = vi.fn().mockReturnValue(1000);
      const onRetry = vi.fn();
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("500"), 500),
        )
        .mockResolvedValueOnce(createApiResult({ ok: true }));

      const promise = callApi("testOp", fn, { shouldRetry, onRetry });
      await vi.runAllTimersAsync();
      const result = await promise;

      expect(result).toEqual({ ok: true });
      expect(onRetry).toHaveBeenCalledWith(
        expect.objectContaining({ delay: 1000 }),
      );
    });

    it("is called with correct RetryContext shape: operation, attempt, status, error, delay", async () => {
      const shouldRetry = vi.fn().mockReturnValue(false);
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, new Error("503"), 503));

      await expect(callApi("myOp", fn, { shouldRetry })).rejects.toThrow();

      const ctx = shouldRetry.mock.calls[0][0] as RetryContext;
      expect(ctx).toHaveProperty("operation", "myOp");
      expect(ctx).toHaveProperty("attempt", 1);
      expect(ctx).toHaveProperty("status", 503);
      expect(ctx.error).toBeInstanceOf(HttpError);
      expect((ctx.error as HttpError).status).toBe(503);
      expect(typeof ctx.delay).toBe("number");
    });

    it("is called with correct attempt number (1-based)", async () => {
      const shouldRetry = vi
        .fn()
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(false);
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, new Error("500"), 500));

      const assertion = expect(
        callApi("testOp", fn, { shouldRetry, maxAttempts: 4 }),
      ).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;

      expect(shouldRetry).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ attempt: 1 }),
      );
      expect(shouldRetry).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ attempt: 2 }),
      );
      expect(shouldRetry).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({ attempt: 3 }),
      );
    });
  });

  // ─── onRetry Callback ─────────────────────────────────────────────────────

  describe("onRetry callback", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("is called once per failed attempt (not on the final rethrow)", async () => {
      const onRetry = vi.fn();
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, new Error("500"), 500));

      const assertion = expect(
        callApi("testOp", fn, { onRetry, maxAttempts: 3 }),
      ).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;

      // maxAttempts=3 means 3 calls to fn, 2 calls to onRetry (not on the last failure)
      expect(onRetry).toHaveBeenCalledTimes(2);
    });

    it("is called with correct attempt number (1-based)", async () => {
      const onRetry = vi.fn();
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, new Error("500"), 500));

      const assertion = expect(
        callApi("testOp", fn, { onRetry, maxAttempts: 3 }),
      ).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;

      expect(onRetry).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ attempt: 1 }),
      );
      expect(onRetry).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ attempt: 2 }),
      );
    });

    it("is called with the computed delay (exponential backoff)", async () => {
      const onRetry = vi.fn();
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, new Error("500"), 500));

      vi.spyOn(Math, "random").mockReturnValue(0); // Deterministic jitter

      const assertion = expect(
        callApi("testOp", fn, { onRetry, maxAttempts: 3 }),
      ).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;

      // BASE_DELAY = 500, JITTER = 250, random = 0
      // Attempt 1: 500 * 2^0 + 0 = 500
      // Attempt 2: 500 * 2^1 + 0 = 1000
      expect(onRetry).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ delay: 500 }),
      );
      expect(onRetry).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ delay: 1000 }),
      );
    });

    it("receives updated delay when shouldRetry returns a number", async () => {
      const shouldRetry = vi.fn().mockReturnValue(777);
      const onRetry = vi.fn();
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, new Error("500"), 500));

      const assertion = expect(
        callApi("testOp", fn, { shouldRetry, onRetry, maxAttempts: 2 }),
      ).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;

      expect(onRetry).toHaveBeenCalledWith(
        expect.objectContaining({ delay: 777 }),
      );
    });
  });

  // ─── Custom maxAttempts ──────────────────────────────────────────────────

  describe("custom maxAttempts", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("maxAttempts: 1 means no retries — throws on first failure", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, new Error("500"), 500));

      const assertion = expect(
        callApi("testOp", fn, { maxAttempts: 1 }),
      ).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it("maxAttempts: 5 retries up to 5 times", async () => {
      const fn = vi
        .fn()
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("500"), 500),
        )
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("500"), 500),
        )
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("500"), 500),
        )
        .mockResolvedValueOnce(
          createApiResult(undefined, new Error("500"), 500),
        )
        .mockResolvedValueOnce(createApiResult({ success: true }));

      const promise = callApi("testOp", fn, { maxAttempts: 5 });
      await vi.runAllTimersAsync();
      const result = await promise;

      expect(result).toEqual({ success: true });
      expect(fn).toHaveBeenCalledTimes(5);
    });
  });

  // ─── Error Messages ──────────────────────────────────────────────────────

  describe("error messages", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("includes operation name, message, and code for management-API-shaped errors", async () => {
      const fn = vi.fn().mockResolvedValue(
        createApiResult(
          undefined,
          {
            code: "INTERNAL_ERROR",
            message: "something went wrong",
            errors: [],
          },
          500,
        ),
      );

      const assertion = expect(callApi("startSandbox", fn)).rejects.toThrow(
        "Failed to startSandbox: something went wrong (code: INTERNAL_ERROR)",
      );
      await vi.runAllTimersAsync();
      await assertion;
    });

    it("preserves the original cause message when wrapping a network TypeError", async () => {
      const fn = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));

      const err = await callApi("listFiles", fn, { maxAttempts: 1 }).catch(
        (e) => e,
      );

      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).message).toContain("Failed to fetch");
    });
  });

  // ─── callApi typed error detection ───────────────────────────────────────────

  describe("callApi typed error detection", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("throws HttpError when result.error has management-API error shape", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(
          createApiResult(
            undefined,
            { code: "NOT_FOUND", message: "sandbox not found", errors: [] },
            404,
          ),
        );

      const err = await callApi("getSandbox", fn, { maxAttempts: 1 }).catch(
        (e) => e,
      );

      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(404);
      expect((err as HttpError).message).toBe(
        "Failed to getSandbox: sandbox not found (code: NOT_FOUND)\nHint: Sandbox does not exist. List active sandboxes with sdk.sandboxes.list().",
      );
    });

    it("throws HttpError when result.error has sandbox-API error shape (numeric code)", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(
          createApiResult(
            undefined,
            { code: 404, message: "file not found" },
            404,
          ),
        );

      const err = await callApi("files.read", fn, { maxAttempts: 1 }).catch(
        (e) => e,
      );

      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(404);
      expect((err as HttpError).message).toBe(
        "Failed to files.read: file not found (code: 404)\nHint: Resource not found. Verify the ID or alias and retry.",
      );
    });

    it("HttpError at a retryable status still retries, final throw is HttpError", async () => {
      const apiErrorShape = {
        code: "INTERNAL_ERROR",
        message: "server fault",
        errors: [],
      };
      const fn = vi
        .fn()
        .mockResolvedValueOnce(createApiResult(undefined, apiErrorShape, 500))
        .mockResolvedValueOnce(createApiResult(undefined, apiErrorShape, 500))
        .mockResolvedValueOnce(createApiResult(undefined, apiErrorShape, 500));

      const assertion = expect(
        callApi("startSandbox", fn),
      ).rejects.toBeInstanceOf(HttpError);
      await vi.runAllTimersAsync();
      await assertion;
      expect(fn).toHaveBeenCalledTimes(3);
    });

    it("wraps fetch TypeError into HttpError on the first attempt", async () => {
      const fn = vi.fn().mockRejectedValue(new TypeError("network error"));

      const err = await callApi("testOp", fn, { maxAttempts: 1 }).catch(
        (e) => e,
      );

      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(0);
      expect((err as HttpError).message).toContain("network error");
      expect(fn).toHaveBeenCalledTimes(1);
    });
  });

  // ─── context parameter ─────────────────────────────────────────────────────────

  describe("context parameter", () => {
    it("appends context to formatted message for management-API shape", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(
          createApiResult(
            undefined,
            { code: "NOT_FOUND", message: "not found", errors: [] },
            404,
          ),
        );

      const err = await callApi(
        "files.read",
        fn,
        { maxAttempts: 1 },
        "for sandbox 'abc123'",
      ).catch((e) => e);

      expect((err as HttpError).message).toBe(
        "Failed to files.read for sandbox 'abc123': not found (code: NOT_FOUND)\nHint: Resource not found. Verify the ID or alias and retry.",
      );
    });

    it("appends context to formatted message for sandbox-API shape", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(
          createApiResult(
            undefined,
            { code: 500, message: "exec failed" },
            500,
          ),
        );

      const err = await callApi(
        "execs.create",
        fn,
        { maxAttempts: 1 },
        "for sandbox 'abc123'",
      ).catch((e) => e);

      expect((err as HttpError).message).toBe(
        "Failed to execs.create for sandbox 'abc123': exec failed (code: 500)\nHint: Together backend error. Retry; if it persists, report the issue with the full request body.",
      );
    });

    it("does not include context in message when context is omitted", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(
          createApiResult(
            undefined,
            { code: "BAD_REQUEST", message: "invalid body", errors: [] },
            400,
          ),
        );

      const err = await callApi("createSandbox", fn, {
        maxAttempts: 1,
      }).catch((e) => e);

      expect((err as HttpError).message).toBe(
        "Failed to createSandbox: invalid body (code: BAD_REQUEST)",
      );
      expect((err as HttpError).message).not.toContain("for sandbox");
    });
  });

  // ─── Unknown error payload fallback ──────────────────────────────────────────

  describe("unknown error payload fallback", () => {
    it("extracts message from a plain object with a message field", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(
          createApiResult(undefined, { message: "quota exceeded" }, 402),
        );

      const err = await callApi("createSandbox", fn, {
        maxAttempts: 1,
      }).catch((e) => e);

      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(402);
      expect((err as HttpError).message).toContain("quota exceeded");
      expect((err as HttpError).message).not.toContain("[object Object]");
    });

    it("extracts message and code when both are present", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(
          createApiResult(
            undefined,
            { message: "quota exceeded", code: "QUOTA_EXCEEDED" },
            402,
          ),
        );

      const err = await callApi("createSandbox", fn, {
        maxAttempts: 1,
      }).catch((e) => e);

      expect((err as HttpError).message).toContain(
        "quota exceeded (code: QUOTA_EXCEEDED)",
      );
      expect((err as HttpError).code).toBe("QUOTA_EXCEEDED");
    });

    it("falls back to the error field when message is absent", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(
          createApiResult(undefined, { error: "service unavailable" }, 503),
        );

      const err = await callApi("createSandbox", fn, {
        maxAttempts: 1,
      }).catch((e) => e);

      expect((err as HttpError).message).toContain("service unavailable");
    });

    it("falls back to JSON dump when message field is whitespace-only", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(
          createApiResult(undefined, { message: "   " }, 500),
        );

      const err = await callApi("createSandbox", fn, {
        maxAttempts: 1,
      }).catch((e) => e);

      expect((err as HttpError).message).toContain('{"message":"   "}');
    });

    it("falls back to JSON dump when no message or error field is present", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(
          createApiResult(undefined, { unexpected: "shape" }, 500),
        );

      const err = await callApi("createSandbox", fn, {
        maxAttempts: 1,
      }).catch((e) => e);

      expect((err as HttpError).message).toContain('{"unexpected":"shape"}');
    });
  });

  // ─── 204 / no-body path ────────────────────────────────────────────────────────────

  describe("204 / no-body path", () => {
    it("returns undefined when data and error are both absent (204 No Content)", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, undefined, 204));

      const result = await callApi("deleteFile", fn);

      expect(result).toBeUndefined();
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it("returns undefined when data is absent on a 200 response", async () => {
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, undefined, 200));

      const result = await callApi("deleteFile", fn);

      expect(result).toBeUndefined();
    });

    it("does not call onRetry for a no-body success", async () => {
      const onRetry = vi.fn();
      const fn = vi
        .fn()
        .mockResolvedValue(createApiResult(undefined, undefined, 204));

      await callApi("deleteFile", fn, { onRetry });

      expect(onRetry).not.toHaveBeenCalled();
    });
  });
});

// ─── withRetry ──────────────────────────────────────────────────────────────

describe("withRetry", () => {
  describe("success path", () => {
    it("returns fn's resolved value on first attempt", async () => {
      const fn = vi.fn(async () => "ok");

      const result = await withRetry("op", fn);

      expect(result).toBe("ok");
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it("does not call onRetry when fn succeeds", async () => {
      const onRetry = vi.fn();
      const fn = vi.fn(async () => 42);

      await withRetry("op", fn, { onRetry });

      expect(onRetry).not.toHaveBeenCalled();
    });

    it("passes the 1-based attempt number to fn", async () => {
      const seen: number[] = [];
      const fn = vi.fn(async (attempt: number) => {
        seen.push(attempt);
        if (attempt < 3) throw new Error("boom");
        return "ok";
      });

      vi.useFakeTimers();
      const promise = withRetry("op", fn);
      await vi.runAllTimersAsync();
      const result = await promise;
      vi.useRealTimers();

      expect(result).toBe("ok");
      expect(seen).toEqual([1, 2, 3]);
    });
  });

  describe("retry behavior", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("retries on thrown error and returns on first success", async () => {
      const fn = vi
        .fn()
        .mockRejectedValueOnce(new Error("transient"))
        .mockResolvedValueOnce("ok");

      const promise = withRetry("op", fn);
      await vi.runAllTimersAsync();
      const result = await promise;

      expect(result).toBe("ok");
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("exhausts maxAttempts (default 3) and rethrows the last error", async () => {
      const lastErr = new Error("final failure");
      const fn = vi
        .fn()
        .mockRejectedValueOnce(new Error("first"))
        .mockRejectedValueOnce(new Error("second"))
        .mockRejectedValueOnce(lastErr);

      const assertion = expect(withRetry("op", fn)).rejects.toBe(lastErr);
      await vi.runAllTimersAsync();
      await assertion;

      expect(fn).toHaveBeenCalledTimes(3);
    });

    it("maxAttempts: 1 makes no retries — throws on first failure", async () => {
      const err = new Error("nope");
      const fn = vi.fn().mockRejectedValue(err);

      await expect(withRetry("op", fn, { maxAttempts: 1 })).rejects.toBe(err);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it("calls onRetry once per failed attempt (not on the final rethrow)", async () => {
      const onRetry = vi.fn();
      const fn = vi.fn().mockRejectedValue(new Error("boom"));

      const assertion = expect(
        withRetry("op", fn, { onRetry, maxAttempts: 3 }),
      ).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;

      expect(onRetry).toHaveBeenCalledTimes(2);
    });

    it("default isRetryable returns true so any thrown error retries", async () => {
      // This is the default — what `pushDockerImage` relies on.
      const fn = vi
        .fn()
        .mockRejectedValueOnce(new Error("docker push failed"))
        .mockResolvedValueOnce(undefined);

      const promise = withRetry("snapshots.pushDockerImage", fn);
      await vi.runAllTimersAsync();
      await promise;

      expect(fn).toHaveBeenCalledTimes(2);
    });
  });

  describe("isRetryable option", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("stops retrying when isRetryable returns false", async () => {
      const err = new Error("fatal");
      const fn = vi.fn().mockRejectedValue(err);
      const isRetryable = vi.fn().mockReturnValue(false);

      await expect(
        withRetry("op", fn, undefined, { isRetryable }),
      ).rejects.toBe(err);

      expect(fn).toHaveBeenCalledTimes(1);
      expect(isRetryable).toHaveBeenCalledTimes(1);
      expect(isRetryable).toHaveBeenCalledWith(err);
    });

    it("retries when isRetryable returns true", async () => {
      const fn = vi
        .fn()
        .mockRejectedValueOnce(new Error("transient"))
        .mockResolvedValueOnce("ok");

      const promise = withRetry("op", fn, undefined, {
        isRetryable: () => true,
      });
      await vi.runAllTimersAsync();

      expect(await promise).toBe("ok");
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("is ignored when shouldRetry is also provided (shouldRetry wins)", async () => {
      const isRetryable = vi.fn().mockReturnValue(false);
      const shouldRetry = vi.fn().mockReturnValue(true);
      const fn = vi
        .fn()
        .mockRejectedValueOnce(new Error("boom"))
        .mockResolvedValueOnce("ok");

      const promise = withRetry("op", fn, { shouldRetry }, { isRetryable });
      await vi.runAllTimersAsync();

      expect(await promise).toBe("ok");
      expect(shouldRetry).toHaveBeenCalledTimes(1);
      expect(isRetryable).not.toHaveBeenCalled();
    });
  });

  describe("shouldRetry override", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("returning false short-circuits the loop", async () => {
      const shouldRetry = vi.fn().mockReturnValue(false);
      const err = new Error("boom");
      const fn = vi.fn().mockRejectedValue(err);

      await expect(
        withRetry("op", fn, { shouldRetry, maxAttempts: 5 }),
      ).rejects.toBe(err);

      expect(fn).toHaveBeenCalledTimes(1);
      expect(shouldRetry).toHaveBeenCalledTimes(1);
    });

    it("returning a number uses it as the custom delay", async () => {
      const shouldRetry = vi.fn().mockReturnValue(2222);
      const onRetry = vi.fn();
      const fn = vi
        .fn()
        .mockRejectedValueOnce(new Error("transient"))
        .mockResolvedValueOnce("ok");

      const promise = withRetry("op", fn, { shouldRetry, onRetry });
      await vi.runAllTimersAsync();
      await promise;

      expect(onRetry).toHaveBeenCalledWith(
        expect.objectContaining({ delay: 2222 }),
      );
    });

    it("receives a RetryContext with undefined status for non-HTTP errors", async () => {
      const shouldRetry = vi.fn().mockReturnValue(false);
      const fn = vi.fn().mockRejectedValue(new Error("plain"));

      await expect(withRetry("myOp", fn, { shouldRetry })).rejects.toThrow();

      const ctx = shouldRetry.mock.calls[0][0] as RetryContext;
      expect(ctx.operation).toBe("myOp");
      expect(ctx.attempt).toBe(1);
      expect(ctx.status).toBeUndefined();
      expect(ctx.error).toBeInstanceOf(Error);
      expect(typeof ctx.delay).toBe("number");
    });

    it("returning true uses the default exponential-backoff delay", async () => {
      const shouldRetry = vi.fn().mockReturnValue(true);
      const onRetry = vi.fn();
      const fn = vi.fn().mockRejectedValue(new Error("boom"));

      vi.spyOn(Math, "random").mockReturnValue(0); // Deterministic jitter

      const assertion = expect(
        withRetry("op", fn, { shouldRetry, onRetry, maxAttempts: 3 }),
      ).rejects.toThrow();
      await vi.runAllTimersAsync();
      await assertion;

      // BASE_DELAY = 500, JITTER = 250, random = 0
      // Attempt 1 → 500, Attempt 2 → 1000
      expect(onRetry).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ delay: 500 }),
      );
      expect(onRetry).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ delay: 1000 }),
      );
    });
  });
});

// ─── Termination snapshot bodies ─────────────────────────────────────────────

describe("terminationSnapshotBody", () => {
  it("passes memory through with the other snapshot fields", () => {
    expect(
      terminationSnapshotBody({
        memory: true,
        aliases: ["my-app@v2"],
        ttl: 60,
        tags: { team: "platform" },
      }),
    ).toEqual({
      memory: true,
      aliases: ["my-app@v2"],
      ttl: 60,
      tags: { team: "platform" },
    });
  });

  it("leaves memory unset when it is omitted", () => {
    expect(terminationSnapshotBody({ aliases: ["a"] })?.memory).toBeUndefined();
  });

  it("passes null and undefined through unchanged", () => {
    expect(terminationSnapshotBody(null)).toBeNull();
    expect(terminationSnapshotBody(undefined)).toBeUndefined();
  });
});

describe("terminationPolicyBody", () => {
  it("nests memory under snapshot", () => {
    expect(
      terminationPolicyBody({ snapshot: { memory: true, aliases: ["a"] } }),
    ).toEqual({
      snapshot: { memory: true, aliases: ["a"], ttl: undefined, tags: undefined },
    });
  });
});

// ─── previewUrl ───────────────────────────────────────────────────────────

function vmInfoWithAgentUrl(url: string | null): SandboxInfo {
  return {
    agent: { version: "1.0.0", token: "tok", url },
  } as SandboxInfo;
}

describe("previewUrl", () => {
  it("swaps the agent route for a port-prefixed host", () => {
    const vmInfo = vmInfoWithAgentUrl(
      "https://agent.v2.codesandbox.dev/nodes/node01/sandboxes/abc-123",
    );

    expect(previewUrl(vmInfo, 8080)).toBe(
      "https://abc-123-8080-node01.v2.codesandbox.dev",
    );
  });

  it("preserves the scheme", () => {
    const vmInfo = vmInfoWithAgentUrl(
      "http://agent.v2.codesandbox.dev/nodes/node01/sandboxes/abc-123",
    );

    expect(previewUrl(vmInfo, 3000)).toBe(
      "http://abc-123-3000-node01.v2.codesandbox.dev",
    );
  });

  it("handles node IDs and sandbox IDs that contain dashes", () => {
    const vmInfo = vmInfoWithAgentUrl(
      "https://agent.v2.codesandbox.dev/nodes/na-us-ce-01-w7/sandboxes/4273a3f4-f07a-4693-9e16-9f82c83b80da",
    );

    expect(previewUrl(vmInfo, 3000)).toBe(
      "https://4273a3f4-f07a-4693-9e16-9f82c83b80da-3000-na-us-ce-01-w7.v2.codesandbox.dev",
    );
  });

  it("swaps the agent port in the current port-prefixed agent URL format", () => {
    const vmInfo = vmInfoWithAgentUrl(
      "https://4273a3f4-f07a-4693-9e16-9f82c83b80da-57468.na-us-ce-01.cluster.csb.app",
    );

    expect(previewUrl(vmInfo, 3000)).toBe(
      "https://4273a3f4-f07a-4693-9e16-9f82c83b80da-3000.na-us-ce-01.cluster.csb.app",
    );
  });

  it("handles a trailing slash in the current agent URL format", () => {
    const vmInfo = vmInfoWithAgentUrl("http://abc-123-57468.csb.app/");

    expect(previewUrl(vmInfo, 8080)).toBe("http://abc-123-8080.csb.app");
  });

  it("throws when the sandbox has no agent URL yet", () => {
    expect(() => previewUrl(vmInfoWithAgentUrl(null), 8080)).toThrow(
      "Sandbox has no agent URL yet",
    );
  });

  it("throws when the agent URL is not in the expected shape", () => {
    const vmInfo = vmInfoWithAgentUrl("https://example.com/not-an-agent-url");

    expect(() => previewUrl(vmInfo, 8080)).toThrow(
      "Unexpected agent URL shape",
    );
  });

  it.each([0, -1, 65536, 1.5, NaN])(
    "throws for an out-of-range or non-integer port (%s)",
    (port) => {
      const vmInfo = vmInfoWithAgentUrl(
        "https://agent.v2.codesandbox.dev/nodes/node01/sandboxes/abc-123",
      );

      expect(() => previewUrl(vmInfo, port)).toThrow("Invalid port");
    },
  );

  it.each([1, 65535])("accepts the boundary ports (%s)", (port) => {
    const vmInfo = vmInfoWithAgentUrl(
      "https://agent.v2.codesandbox.dev/nodes/node01/sandboxes/abc-123",
    );

    expect(previewUrl(vmInfo, port)).toBe(
      `https://abc-123-${port}-node01.v2.codesandbox.dev`,
    );
  });
});

describe("autoClosingStream", () => {
  // Mimics the generated SSE client: it only cancels its reader when the
  // signal aborts, and removes that listener in its own cleanup.
  function fakeSseStream(events: string[]) {
    const state = {
      signal: undefined as AbortSignal | undefined,
      abortedAtCleanup: false,
      cleanedUp: false,
    };
    const open = async (signal: AbortSignal) => {
      state.signal = signal;
      async function* stream() {
        try {
          for (const event of events) yield event;
        } finally {
          state.abortedAtCleanup = signal.aborted;
          state.cleanedUp = true;
        }
      }
      return { stream: stream() };
    };
    return { open, state };
  }

  it("yields every event and aborts after reading to the end", async () => {
    const { open, state } = fakeSseStream(["a", "b", "c"]);
    const seen: string[] = [];
    for await (const event of await autoClosingStream(open)) seen.push(event);
    expect(seen).toEqual(["a", "b", "c"]);
    expect(state.signal?.aborted).toBe(true);
    expect(state.cleanedUp).toBe(true);
  });

  it("aborts before the inner stream cleans up when the consumer breaks early", async () => {
    const { open, state } = fakeSseStream(["a", "b", "c"]);
    const seen: string[] = [];
    for await (const event of await autoClosingStream(open)) {
      seen.push(event);
      if (event === "b") break;
    }
    expect(seen).toEqual(["a", "b"]);
    expect(state.cleanedUp).toBe(true);
    expect(state.abortedAtCleanup).toBe(true);
  });

  it("aborts when the consumer throws", async () => {
    const { open, state } = fakeSseStream(["a", "b"]);
    await expect(
      (async () => {
        for await (const event of await autoClosingStream(open)) {
          if (event === "a") throw new Error("boom");
        }
      })(),
    ).rejects.toThrow("boom");
    expect(state.cleanedUp).toBe(true);
    expect(state.abortedAtCleanup).toBe(true);
  });

  it("is not aborted while the consumer is still reading", async () => {
    const { open, state } = fakeSseStream(["a", "b"]);
    const stream = await autoClosingStream(open);
    expect((await stream.next()).value).toBe("a");
    expect(state.signal?.aborted).toBe(false);
    await stream.return();
    expect(state.signal?.aborted).toBe(true);
  });
});
