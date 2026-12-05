from __future__ import annotations

import base64
from http import HTTPStatus
from typing import Any, AsyncIterator, TypedDict
from types import TracebackType
from urllib.parse import quote

# ── Management API client ─────────────────────────────────────────────────────
from .api.client import AuthenticatedClient as ApiClient

# ── Management API endpoint functions (detailed variants) ─────────────────────
from .api.api.default.terminate_sandbox import asyncio_detailed as terminate_sandbox_api
from .api.api.default.wait_for_sandbox import asyncio_detailed as wait_for_sandbox_api

# ── Management API models ─────────────────────────────────────────────────────
from .api.models.sandbox import Sandbox as SandboxModel
from .api.models.terminate_sandbox_body import TerminateSandboxBody

# ── Sandbox API client ────────────────────────────────────────────────────────
from .sandbox.client import AuthenticatedClient as SandboxClient

# ── Sandbox API endpoint functions (detailed variants) ───────────────────────
from .sandbox.api.files.read_file import asyncio_detailed as read_file_api
from .sandbox.api.files.read_file import (
    _get_kwargs as read_file_kwargs,
    _parse_response as read_file_parse_response,
)
from .sandbox.api.files.create_file import asyncio_detailed as create_file_api
from .sandbox.api.files.delete_file import asyncio_detailed as delete_file_api
from .sandbox.api.files.get_file_stat import asyncio_detailed as get_file_stat_api
from .sandbox.api.files.perform_file_action import (
    asyncio_detailed as perform_file_action_api,
)
from .sandbox.api.execs.list_execs import asyncio_detailed as list_execs_api
from .sandbox.api.execs.create_exec import asyncio_detailed as create_exec_api
from .sandbox.api.execs.get_exec import asyncio_detailed as get_exec_api
from .sandbox.api.execs.get_exec_output import asyncio_detailed as get_exec_output_api
from .sandbox.api.execs.start_exec import asyncio_detailed as start_exec_api
from .sandbox.api.execs.delete_exec import asyncio_detailed as delete_exec_api
from .sandbox.api.execs.exec_exec_stdin import asyncio_detailed as exec_exec_stdin_api
from .sandbox.api.ports.list_ports import asyncio_detailed as list_ports_api
from .sandbox.api.directories.list_directory import (
    asyncio_detailed as list_directory_api,
)
from .sandbox.api.directories.create_directory import (
    asyncio_detailed as create_directory_api,
)
from .sandbox.api.directories.delete_directory import (
    asyncio_detailed as delete_directory_api,
)

# ── Sandbox API models ────────────────────────────────────────────────────────
from .sandbox.models.create_exec_request import CreateExecRequest
from .sandbox.models.create_exec_request_env import CreateExecRequestEnv
from .sandbox.models.file_action_request import FileActionRequest
from .sandbox.models.file_action_request_action import FileActionRequestAction
from .sandbox.models.file_info import FileInfo
from .sandbox.models.file_read_response import FileReadResponse
from .sandbox.models.file_read_response_encoding import FileReadResponseEncoding
from .sandbox.models.exec_stdin_type import ExecStdinType
from .sandbox.models.exec_stdin import ExecStdin
from .sandbox.models.exec_stdout import ExecStdout
from .sandbox.models.exec_start import ExecStart
from .sandbox.types import UNSET, File, Response, Unset

# The management API and the in-VM sandbox API are generated as separate
# clients, each with its own Unset sentinel class. Methods on this class mostly
# talk to the in-VM API (above), but `terminate` hits the management API and
# must use its sentinel — passing the wrong one makes the isinstance guard in
# `build_termination_snapshot` miss.
from .api.types import UNSET as API_UNSET, Unset as ApiUnset

# ── SSE streaming helper ─────────────────────────────────────────────────────
from ._streaming import stream_sse_json

# ── Utils ─────────────────────────────────────────────────────
from ._utils import RetryConfig, _call_api, _preview_url, build_termination_snapshot
from ._lifecycle import describe_lifecycle_failure


def _decode_file_read_response(result: FileReadResponse) -> bytes:
    if result.encoding == FileReadResponseEncoding.BASE64:
        return base64.b64decode(result.content)
    return result.content.encode("utf-8")


class Files:
    def __init__(
        self,
        sandbox_client: SandboxClient,
        *,
        retry: RetryConfig | None = None,
    ) -> None:
        self._client = sandbox_client
        self._retry = retry

    async def read(self, path: str) -> str:
        """Read file content at the specified path."""
        result = await _call_api(
            "sandbox.read_file",
            lambda: read_file_api(path, client=self._client),
            self._retry,
            context=f"for path {path!r}",
        )
        return result.content

    async def read_raw(self, path: str) -> bytes:
        """
        Read a file's raw bytes, without JSON/base64 wrapping.

        Use this for binary files (images, archives, etc.) instead of `read`,
        which returns text content and base64-encodes non-UTF-8 bytes.
        """
        return await _call_api(
            "sandbox.read_file_raw",
            lambda: self._read_file_raw(path),
            self._retry,
            context=f"for path {path!r}",
        )

    async def _read_file_raw(self, path: str) -> Response[Any]:
        # Same endpoint as `read`, but `Accept: application/octet-stream` asks
        # the agent for the raw bytes instead of the JSON FileReadResponse.
        kwargs = read_file_kwargs(path)
        kwargs["headers"] = {"Accept": "application/octet-stream"}
        response = await self._client.get_async_httpx_client().request(**kwargs)

        parsed: Any
        if response.status_code != 200:
            parsed = read_file_parse_response(client=self._client, response=response)
        elif response.headers.get("content-type", "").startswith("application/json"):
            # Older agents ignore the Accept header and always return JSON
            parsed = _decode_file_read_response(
                FileReadResponse.from_dict(response.json())
            )
        else:
            parsed = response.content

        return Response(
            status_code=HTTPStatus(response.status_code),
            content=response.content,
            headers=response.headers,
            parsed=parsed,
        )

    async def create(self, path: str, content: bytes | str) -> str:
        """
        Create a file at the specified path with binary content.

        Args:
            path: File path to create
            content: File content as bytes or string (will be encoded as UTF-8)

        Returns:
            The created file content
        """
        if isinstance(content, str):
            content_bytes = content.encode("utf-8")
        else:
            content_bytes = content

        # Create a File object with binary content
        file_obj = File(payload=content_bytes)
        result = await _call_api(
            "sandbox.create_file",
            lambda: create_file_api(path, client=self._client, body=file_obj),
            self._retry,
            context=f"for path {path!r}",
        )
        return result.content

    async def delete(self, path: str) -> None:
        """Delete a file at the specified path."""
        await _call_api(
            "sandbox.delete_file",
            lambda: delete_file_api(path, client=self._client),
            self._retry,
            context=f"for path {path!r}",
        )

    async def move(self, from_path: str, to_path: str) -> None:
        """Move a file from one path to another."""
        await _call_api(
            "sandbox.move_file",
            lambda: perform_file_action_api(
                from_path,
                client=self._client,
                body=FileActionRequest(
                    action=FileActionRequestAction.MOVE,
                    destination=to_path,
                ),
            ),
            self._retry,
            context=f"from {from_path!r} to {to_path!r}",
        )

    async def copy(self, from_path: str, to_path: str) -> None:
        """Copy a file from one path to another."""
        await _call_api(
            "sandbox.copy_file",
            lambda: perform_file_action_api(
                from_path,
                client=self._client,
                body=FileActionRequest(
                    action=FileActionRequestAction.COPY,
                    destination=to_path,
                ),
            ),
            self._retry,
            context=f"from {from_path!r} to {to_path!r}",
        )

    async def stat(self, path: str) -> FileInfo:
        """Get file metadata at the specified path."""
        return await _call_api(
            "sandbox.get_file_stat",
            lambda: get_file_stat_api(path, client=self._client),
            self._retry,
            context=f"for path {path!r}",
        )

    def watch(
        self,
        path: str,
        recursive: bool | None = None,
        ignore_patterns: list[str] | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        """
        Watch a directory for file system changes via SSE.

        Renamed from ``create_watcher`` for consistency.
        """
        params: dict[str, Any] = {}
        if recursive is not None:
            params["recursive"] = recursive
        if ignore_patterns is not None:
            params["ignorePatterns"] = ignore_patterns
        return stream_sse_json(
            self._client.get_async_httpx_client(),
            f"/api/v1/stream/directories/watcher/{quote(path, safe='')}",
            params=params,
        )


# ─── Execs facade ─────────────────────────────────────────────────────────────


class ExecOutputResult(TypedDict):
    """Result of polling an exec's output buffer.

    ``exit_code`` is ``None`` if the process is still running when polled.
    """

    exit_code: int | None
    output: str


class Execs:
    def __init__(
        self,
        sandbox_client: SandboxClient,
        *,
        retry: RetryConfig | None = None,
    ) -> None:
        self._client = sandbox_client
        self._retry = retry

    async def list(self):
        """List all active execs."""
        result = await _call_api(
            "sandbox.list_execs",
            lambda: list_execs_api(client=self._client),
            self._retry,
        )
        return result.execs

    async def create(
        self,
        command: str,
        args: list[str],
        *,
        autostart: bool | None = None,
        pty: bool | None = None,
        cwd: str | None = None,
        env: dict[str, str] | None = None,
        user: str | None = None,
    ):
        """Create a new exec.

        Args:
            command: Command to execute (e.g. ``"npm"``).
            args: Command line arguments (e.g. ``["start"]``).
            autostart: Whether to automatically start the exec (defaults to true).
            pty: Whether to start a PTY shell session.
            cwd: Working directory for the command.
            env: Environment variables as a plain dict (e.g. ``{"NODE_ENV": "production"}``).
            user: $USER:$GROUP to run the command as (defaults to 1000:1000).
        """
        env_obj: CreateExecRequestEnv | Unset = UNSET
        if env is not None:
            env_obj = CreateExecRequestEnv()
            for k, v in env.items():
                env_obj[k] = v

        body = CreateExecRequest(
            command=command,
            args=args,
            autostart=autostart if autostart is not None else UNSET,
            pty=pty if pty is not None else UNSET,
            cwd=cwd if cwd is not None else UNSET,
            env=env_obj,
            user=user if user is not None else UNSET,
        )
        return await _call_api(
            "sandbox.create_exec",
            lambda: create_exec_api(client=self._client, body=body),
            self._retry,
        )

    async def get(self, id_: str):
        """Get exec by ID."""
        return await _call_api(
            "sandbox.get_exec",
            lambda: get_exec_api(id_, client=self._client),
            self._retry,
            context=f"for id {id_!r}",
        )

    async def exec(
        self,
        command: str,
        args: list[str],
        *,
        pty: bool | None = None,
        cwd: str | None = None,
        env: dict[str, str] | None = None,
        user: str | None = None,
    ) -> dict[str, Any]:
        """Run a command to completion and return its result.

        Creates an exec with ``autostart=True``,
        streams its output via SSE, and waits for the process to exit. Returns
        a dict with the final exit code and the joined output stream.

        Args:
            command: Command to execute (e.g. ``"npm"``).
            args: Command line arguments (e.g. ``["start"]``).
            pty: Whether to start a PTY shell session.
            cwd: Working directory for the command.
            env: Environment variables as a plain dict (e.g. ``{"NODE_ENV": "production"}``).
            user: ``$USER:$GROUP`` to run the command as (defaults to 1000:1000).

        Returns:
            A dict with keys ``exit_code`` (``int``) and ``output`` (``str``).
            ``output`` is the concatenation of all stdout and stderr chunks in
            arrival order — if you need per-chunk metadata (type, sequence,
            timestamp), use ``stream_output()`` or ``get_output()`` instead.

        Raises:
            RuntimeError: If the stream ends without delivering an exit code
                (e.g. the process was killed externally or the sandbox was
                shut down mid-run).
        """
        exec_item = await self.create(
            command=command,
            args=args,
            autostart=True,
            pty=pty,
            cwd=cwd,
            env=env,
            user=user,
        )

        chunks: list[str] = []
        exit_code: int | None = None
        async for event in self.stream_output(exec_item.id):
            chunks.append(event.get("output", ""))
            if isinstance(event.get("exitCode"), int):
                exit_code = event["exitCode"]
                break

        if exit_code is None:
            raise RuntimeError(
                f"exec({command!r}) stream ended without an exit code — "
                "the process may have been killed externally or the sandbox shut down"
            )

        return {"exit_code": exit_code, "output": "".join(chunks)}

    async def start(self, id_: str):
        """Start a stopped exec (sets its status to ``running``)."""
        return await _call_api(
            "sandbox.start_exec",
            lambda: start_exec_api(
                id_,
                client=self._client,
                body=ExecStart(),
            ),
            self._retry,
            context=f"for id {id_!r}",
        )

    async def delete(self, id_: str) -> None:
        """Delete an exec."""
        await _call_api(
            "sandbox.delete_exec",
            lambda: delete_exec_api(id_, client=self._client),
            self._retry,
            context=f"for id {id_!r}",
        )

    def stream_output(
        self, id_: str, last_sequence: int | None = None
    ) -> AsyncIterator[dict[str, Any]]:
        """Stream exec output via SSE (renamed from get_exec_output)."""
        params: dict[str, Any] = {}
        if last_sequence is not None:
            params["lastSequence"] = last_sequence
        return stream_sse_json(
            self._client.get_async_httpx_client(),
            f"/api/v1/stream/execs/{quote(id_, safe='')}/io",
            params=params,
        )

    async def get_output(
        self,
        id_: str,
        last_sequence: int | None = None,
    ) -> ExecOutputResult:
        """Fetch the exec output buffer (one-shot poll).

        Returns the same ``{exit_code, output}`` shape as ``exec()`` — the
        only difference is that ``exit_code`` may be ``None`` here because
        the process may still be running when polled. Use ``stream_output()``
        if you want individual events with per-chunk metadata.

        Args:
            id_: Exec ID.
            last_sequence: If provided, only return events with a sequence
                number greater than this (or before if negative).

        Returns:
            A dict with keys ``exit_code`` (``int | None``) and ``output``
            (``str``). ``output`` is the concatenation of all stdout and
            stderr chunks received so far, in arrival order.
        """
        events: list[ExecStdout] = await _call_api(
            "sandbox.get_exec_output",
            lambda: get_exec_output_api(
                id_, client=self._client, last_sequence=last_sequence
            ),
            self._retry,
            context=f"for id {id_!r}",
        )
        exit_code = next(
            (e.exit_code for e in events if isinstance(e.exit_code, int)),
            None,
        )
        return {"exit_code": exit_code, "output": "".join(e.output for e in events)}

    async def send_stdin(self, id_: str, data: str):
        """Send stdin data to an exec.

        Args:
            id_: Exec ID.
            data: Raw stdin data to send (e.g. ``"ls -la\\n"``).
        """
        return await _call_api(
            "sandbox.exec_stdin",
            lambda: exec_exec_stdin_api(
                id_,
                client=self._client,
                body=ExecStdin(type_=ExecStdinType.STDIN, input_=data),
            ),
            self._retry,
            context=f"for id {id_!r}",
        )

    async def resize(self, id_: str, cols: int, rows: int):
        """Resize the PTY for an exec.

        Args:
            id_: Exec ID.
            cols: New terminal width in columns.
            rows: New terminal height in rows.

        .. note::
            The wire format encodes the size as ``"{cols}x{rows}"``. This
            encoding has not been verified end-to-end against the agent
            yet — if your terminal does not resize correctly, check the
            agent's expected format and adjust here.
        """
        return await _call_api(
            "sandbox.exec_stdin",
            lambda: exec_exec_stdin_api(
                id_,
                client=self._client,
                body=ExecStdin(
                    type_=ExecStdinType.RESIZE,
                    input_=f"{cols}x{rows}",
                ),
            ),
            self._retry,
            context=f"for id {id_!r}",
        )

    def stream_list(self) -> AsyncIterator[dict[str, Any]]:
        """Stream list of all active execs via SSE (renamed from stream_execs_list)."""
        return stream_sse_json(
            self._client.get_async_httpx_client(),
            "/api/v1/stream/execs",
        )


# ─── Ports facade ─────────────────────────────────────────────────────────────


class Ports:
    def __init__(
        self,
        sandbox_client: SandboxClient,
        vm_info: SandboxModel,
        *,
        retry: RetryConfig | None = None,
    ) -> None:
        self._client = sandbox_client
        self._vm_info = vm_info
        self._retry = retry

    async def list(self):
        """List open ports."""
        result = await _call_api(
            "sandbox.list_ports",
            lambda: list_ports_api(client=self._client),
            self._retry,
        )
        return result.ports

    def stream_list(self) -> AsyncIterator[dict[str, Any]]:
        """Stream port changes via SSE (renamed from stream_ports_list)."""
        return stream_sse_json(
            self._client.get_async_httpx_client(),
            "/api/v1/stream/ports",
        )

    def get_url(self, port: int) -> str:
        """
        The URL a client should use to reach ``port`` inside this sandbox,
        derived from its agent URL.

        Raises:
            RuntimeError: the sandbox is not running, or its agent URL is not
                in the expected shape.
        """
        return _preview_url(self._vm_info, port)


# ─── Directories facade ──────────────────────────────────────────────────────


class Directories:
    def __init__(
        self,
        sandbox_client: SandboxClient,
        *,
        retry: RetryConfig | None = None,
    ) -> None:
        self._client = sandbox_client
        self._retry = retry

    async def list(self, path: str) -> list[FileInfo]:
        """List directory contents."""
        result = await _call_api(
            "sandbox.list_directory",
            lambda: list_directory_api(path, client=self._client),
            self._retry,
            context=f"for path {path!r}",
        )
        return result.files

    async def create(self, path: str) -> None:
        """Create a directory."""
        await _call_api(
            "sandbox.create_directory",
            lambda: create_directory_api(path, client=self._client),
            self._retry,
            context=f"for path {path!r}",
        )

    async def delete(self, path: str) -> None:
        """Delete a directory."""
        await _call_api(
            "sandbox.delete_directory",
            lambda: delete_directory_api(path, client=self._client),
            self._retry,
            context=f"for path {path!r}",
        )


# ─── Sandbox (connected sandbox) ─────────────────────────────────────────────


class Sandbox:
    """
    A running VM with a fully-initialized sandbox client attached.

    Access sandbox operations through the sub-namespaces::

        await sandbox.files.read("/path")
        await sandbox.files.move("/src", "/dest")
        await sandbox.files.copy("/src", "/dest")
        await sandbox.execs.create(command="npm", args=["start"])
        await sandbox.execs.send_stdin(id_, "ls -la\n")
        await sandbox.execs.resize(id_, cols=80, rows=24)
        async for event in sandbox.execs.stream_output(id_):
            ...
        await sandbox.ports.list()

    Lifecycle methods call back to the management API::

        await sandbox.terminate()
        await sandbox.terminate(snapshot={"aliases": ["prod"]})
        await sandbox.terminate(snapshot={"memory": True})

    Can be used as an async context manager::

        async with await sdk.sandboxes.create(snapshot_id="snapshot-id") as sandbox:
            await sandbox.files.read("/path")
        # Closes the sandbox HTTP connection on exit.
        # Does NOT automatically terminate the VM — call terminate() explicitly.
    """

    def __init__(
        self,
        vm_info: SandboxModel,
        sandbox_client: SandboxClient,
        api_client: ApiClient,
        *,
        retry: RetryConfig | None = None,
    ) -> None:
        self._vm_info = vm_info
        self._sandbox_client = sandbox_client
        self._api_client = api_client
        self._retry = retry

    # ── Properties ────────────────────────────────────────────────────────────

    @property
    def id(self) -> str:
        """The VM/sandbox ID."""
        if not self._vm_info.id:
            raise RuntimeError("Sandbox has no ID")
        return str(self._vm_info.id)

    @property
    def vm_info(self) -> SandboxModel:
        """Raw sandbox model (id, agent, etc.)."""
        return self._vm_info

    # ── Sandbox sub-namespace delegation ──────────────────────────────────────

    @property
    def files(self) -> Files:
        """File system operations (read, create, delete, move, copy, stat, watch)."""
        return Files(self._sandbox_client, retry=self._retry)

    @property
    def directories(self) -> Directories:
        """Directory operations (list, create, delete)."""
        return Directories(self._sandbox_client, retry=self._retry)

    @property
    def execs(self) -> Execs:
        """Shell exec operations (create, get, start, stream_output, send_stdin, resize, stream_list)."""
        return Execs(self._sandbox_client, retry=self._retry)

    @property
    def ports(self) -> Ports:
        """Port discovery (list, stream_list, get_url)."""
        return Ports(self._sandbox_client, self._vm_info, retry=self._retry)

    # ── Lifecycle methods ─────────────────────────────────────────────────────

    async def terminate(
        self, *, snapshot: dict | None | ApiUnset = API_UNSET
    ) -> None:
        """Terminate this VM. After this the sandbox is terminal and cannot be used again.

        Args:
            snapshot: What this teardown snapshots, overriding the snapshot the
                sandbox's stored termination policy would take, e.g.
                ``{"aliases": ["prod"]}`` snapshots only the filesystem, while
                ``{"memory": True, "aliases": ["prod"]}`` snapshots memory as
                well. Omit (the default) to keep the stored policy; pass
                ``None`` to make the teardown ephemeral (no snapshot).
        """
        await _call_api(
            "api.terminate_sandbox",
            lambda: terminate_sandbox_api(
                self.id,
                client=self._api_client,
                body=TerminateSandboxBody(
                    snapshot=build_termination_snapshot(snapshot),
                ),
            ),
            self._retry,
            context=f"for sandbox {self.id!r}",
        )
        vm_info: SandboxModel = await _call_api(
            "api.wait_for_sandbox",
            lambda: wait_for_sandbox_api(self.id, client=self._api_client),
            self._retry,
            context=f"for sandbox {self.id!r}",
        )
        if vm_info.status != "terminated":
            raise RuntimeError(describe_lifecycle_failure(vm_info, "terminated"))

    async def close(self) -> None:
        """Close the underlying sandbox client connection."""
        await self._sandbox_client.get_async_httpx_client().aclose()

    # ── Async context manager ─────────────────────────────────────────────────

    async def __aenter__(self) -> "Sandbox":
        await self._sandbox_client.__aenter__()
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc_val: BaseException | None,
        exc_tb: TracebackType | None,
    ) -> None:
        await self._sandbox_client.__aexit__(exc_type, exc_val, exc_tb)

    # ── Static factory methods ────────────────────────────────────────────────

    @classmethod
    async def create(
        cls,
        *,
        api_key: str | None = None,
        base_url: str | None = None,
        snapshot_id: str | None = None,
        snapshot_alias: str | None = None,
        termination_policy: dict | None = None,
    ) -> "Sandbox":
        """
        Create a sandbox in a single call (classmethod factory).

        Example::

            sandbox = await Sandbox.create(snapshot_id="snapshot-id", api_key="your-key")
        """
        from ._together_sandbox import TogetherSandbox

        sdk = TogetherSandbox(api_key=api_key, base_url=base_url)
        return await sdk.sandboxes.create(
            snapshot_id=snapshot_id,
            snapshot_alias=snapshot_alias,
            termination_policy=termination_policy,
        )

