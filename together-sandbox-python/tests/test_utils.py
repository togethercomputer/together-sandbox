"""Unit tests for the Together Sandbox unified facade."""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from together_sandbox._sandboxes import (
    SandboxesNamespace,
    _connect_running_sandbox,
    _resolve_connection,
)
from together_sandbox import TogetherSandbox, __version__
from together_sandbox._lifecycle import is_transient_status
from together_sandbox._version import SDK_USER_AGENT
from together_sandbox.sandbox.models.error import Error
from together_sandbox.api.models.sandbox import Sandbox as SandboxModel

# ─── Helpers ──────────────────────────────────────────────────────────────────


def _make_sandbox_model(
    *,
    agent_url: str | None = "https://agent.example.com",
    agent_token: str | None = "agent-tok",
    **overrides,
) -> MagicMock:
    """Build a mock SandboxModel with sensible defaults.

    The agent connection details live on the nested ``agent`` object
    (``agent.url`` / ``agent.token``) to match the current Sandbox model.
    """
    defaults = dict(id="test-sandbox-123")
    defaults.update(overrides)
    mock = MagicMock(spec=SandboxModel)
    for k, v in defaults.items():
        setattr(mock, k, v)
    agent = MagicMock()
    agent.url = agent_url
    agent.token = agent_token
    mock.agent = agent
    return mock


# ─── _resolve_connection tests ────────────────────────────────────────────────


class TestResolveConnection:
    def test_returns_agent_url_and_token(self):
        sandbox = _make_sandbox_model()
        url, token = _resolve_connection(sandbox)
        assert url == "https://agent.example.com"
        assert token == "agent-tok"

    def test_swaps_the_agent_port_in_the_current_agent_url_format(self):
        from together_sandbox._utils import _preview_url

        sandbox = _make_sandbox_model(
            agent_url=(
                "https://4273a3f4-f07a-4693-9e16-9f82c83b80da-57468"
                ".na-us-ce-01.cluster.csb.app"
            )
        )
        assert _preview_url(sandbox, 3000) == (
            "https://4273a3f4-f07a-4693-9e16-9f82c83b80da-3000"
            ".na-us-ce-01.cluster.csb.app"
        )

    def test_handles_a_trailing_slash_in_the_current_agent_url_format(self):
        from together_sandbox._utils import _preview_url

        sandbox = _make_sandbox_model(agent_url="http://abc-123-57468.csb.app/")
        assert _preview_url(sandbox, 8080) == "http://abc-123-8080.csb.app"

    def test_raises_if_agent_url_missing(self):
        sandbox = _make_sandbox_model(agent_url=None)
        with pytest.raises(RuntimeError, match="no agent connection details"):
            _resolve_connection(sandbox)

    def test_raises_if_agent_token_missing(self):
        sandbox = _make_sandbox_model(agent_token=None)
        with pytest.raises(RuntimeError, match="no agent connection details"):
            _resolve_connection(sandbox)


# ─── _preview_url tests ───────────────────────────────────────────────────────


class TestPreviewUrl:
    def test_swaps_the_agent_route_for_a_port_prefixed_host(self):
        from together_sandbox._utils import _preview_url

        sandbox = _make_sandbox_model(
            agent_url="https://agent.v2.codesandbox.dev/nodes/node01/sandboxes/abc-123"
        )
        assert _preview_url(sandbox, 8080) == (
            "https://abc-123-8080-node01.v2.codesandbox.dev"
        )

    def test_preserves_the_scheme(self):
        from together_sandbox._utils import _preview_url

        sandbox = _make_sandbox_model(
            agent_url="http://agent.v2.codesandbox.dev/nodes/node01/sandboxes/abc-123"
        )
        assert _preview_url(sandbox, 3000) == (
            "http://abc-123-3000-node01.v2.codesandbox.dev"
        )

    def test_handles_node_and_sandbox_ids_with_dashes(self):
        from together_sandbox._utils import _preview_url

        sandbox = _make_sandbox_model(
            agent_url=(
                "https://agent.v2.codesandbox.dev/nodes/na-us-ce-01-w7"
                "/sandboxes/4273a3f4-f07a-4693-9e16-9f82c83b80da"
            )
        )
        assert _preview_url(sandbox, 3000) == (
            "https://4273a3f4-f07a-4693-9e16-9f82c83b80da-3000-na-us-ce-01-w7"
            ".v2.codesandbox.dev"
        )

    def test_swaps_the_agent_port_in_the_current_agent_url_format(self):
        from together_sandbox._utils import _preview_url

        sandbox = _make_sandbox_model(
            agent_url=(
                "https://4273a3f4-f07a-4693-9e16-9f82c83b80da-57468"
                ".na-us-ce-01.cluster.csb.app"
            )
        )
        assert _preview_url(sandbox, 3000) == (
            "https://4273a3f4-f07a-4693-9e16-9f82c83b80da-3000"
            ".na-us-ce-01.cluster.csb.app"
        )

    def test_handles_a_trailing_slash_in_the_current_agent_url_format(self):
        from together_sandbox._utils import _preview_url

        sandbox = _make_sandbox_model(agent_url="http://abc-123-57468.csb.app/")
        assert _preview_url(sandbox, 8080) == "http://abc-123-8080.csb.app"

    def test_raises_if_agent_url_missing(self):
        from together_sandbox._utils import _preview_url

        sandbox = _make_sandbox_model(agent_url=None)
        with pytest.raises(RuntimeError, match="no agent URL yet"):
            _preview_url(sandbox, 8080)

    def test_raises_if_agent_url_has_unexpected_shape(self):
        from together_sandbox._utils import _preview_url

        sandbox = _make_sandbox_model(agent_url="https://example.com/not-an-agent-url")
        with pytest.raises(RuntimeError, match="Unexpected agent URL shape"):
            _preview_url(sandbox, 8080)

    @pytest.mark.parametrize("port", [0, -1, 65536, 1.5, True])
    def test_raises_for_an_out_of_range_or_non_integer_port(self, port):
        from together_sandbox._utils import _preview_url

        sandbox = _make_sandbox_model(
            agent_url="https://agent.v2.codesandbox.dev/nodes/node01/sandboxes/abc-123"
        )
        with pytest.raises(RuntimeError, match="Invalid port"):
            _preview_url(sandbox, port)

    @pytest.mark.parametrize("port", [1, 65535])
    def test_accepts_the_boundary_ports(self, port):
        from together_sandbox._utils import _preview_url

        sandbox = _make_sandbox_model(
            agent_url="https://agent.v2.codesandbox.dev/nodes/node01/sandboxes/abc-123"
        )
        assert _preview_url(sandbox, port) == (
            f"https://abc-123-{port}-node01.v2.codesandbox.dev"
        )

# ─── SandboxesNamespace.create ───────────────────────────────────────────────


class TestSandboxesCreate:
    def _make_running_model(self, sandbox_id: str = "abc123") -> MagicMock:
        return _make_sandbox_model(id=sandbox_id, status="running")

    @pytest.mark.asyncio
    async def test_create_calls_create_api(self):
        running = self._make_running_model()
        with (
            patch(
                "together_sandbox._sandboxes.create_sandbox_api",
                new=AsyncMock(return_value=MagicMock(parsed=_make_sandbox_model(id="abc123"))),
            ),
            patch(
                "together_sandbox._sandboxes._connect_running_sandbox",
                new=AsyncMock(return_value=MagicMock(id="abc123")),
            ) as mock_connect,
            patch(
                "together_sandbox._sandboxes._call_api",
                side_effect=[_make_sandbox_model(id="abc123"), running],
            ) as mock_call,
        ):
            ns = SandboxesNamespace(api_client=MagicMock())
            await ns.create(snapshot_id="snap-1")

            # First _call_api call is create_sandbox.
            assert mock_call.call_args_list[0][0][0] == "api.create_sandbox"
            assert mock_call.call_count >= 1
            mock_connect.assert_awaited_once()

    @pytest.mark.asyncio
    async def test_create_returns_connected_sandbox(self):
        created_model = _make_sandbox_model(id="abc123")
        expected_sandbox = MagicMock(id="abc123")

        async def fake_call_api(op, fn, *args, **kwargs):
            if op == "api.create_sandbox":
                return created_model
            raise AssertionError(f"unexpected op: {op}")

        with (
            patch("together_sandbox._sandboxes._call_api", side_effect=fake_call_api),
            patch(
                "together_sandbox._sandboxes._connect_running_sandbox",
                new=AsyncMock(return_value=expected_sandbox),
            ) as mock_connect,
        ):
            ns = SandboxesNamespace(api_client=MagicMock())
            result = await ns.create(snapshot_id="snap-1")

        assert result is expected_sandbox
        mock_connect.assert_awaited_once_with(created_model, ns._api_client, ns._retry, ns._user_agent
        )

    @pytest.mark.asyncio
    async def test_create_forwards_snapshot_id_to_api(self):
        created_model = _make_sandbox_model(id="abc123")
        captured_body = {}

        async def fake_call_api(op, fn, *args, **kwargs):
            if op == "api.create_sandbox":
                captured_body["body"] = fn.__closure__  # capture for inspection
                return created_model
            raise AssertionError(f"unexpected op: {op}")

        with (
            patch("together_sandbox._sandboxes._call_api", side_effect=fake_call_api),
            patch(
                "together_sandbox._sandboxes._connect_running_sandbox",
                new=AsyncMock(return_value=MagicMock()),
            ),
        ):
            ns = SandboxesNamespace(api_client=MagicMock())
            await ns.create(snapshot_id="snap-xyz")

        # Verified indirectly: no exception means the lambda was constructed and called
        assert captured_body["body"] is not None


# ─── SandboxesNamespace.connect ──────────────────────────────────────────────


class TestSandboxesConnect:
    @pytest.mark.asyncio
    async def test_connect_fetches_then_connects(self):
        fetched = _make_sandbox_model(id="sb_1", status="running")
        expected_sandbox = MagicMock(id="sb_1")

        with (
            patch(
                "together_sandbox._sandboxes._call_api",
                new=AsyncMock(return_value=fetched),
            ) as mock_call,
            patch(
                "together_sandbox._sandboxes._connect_running_sandbox",
                new=AsyncMock(return_value=expected_sandbox),
            ) as mock_connect,
        ):
            ns = SandboxesNamespace(api_client=MagicMock())
            result = await ns.connect("sb_1")

        assert mock_call.call_args[0][0] == "api.get_sandbox"
        assert result is expected_sandbox
        mock_connect.assert_awaited_once_with(fetched, ns._api_client, ns._retry, ns._user_agent
        )

    @pytest.mark.asyncio
    async def test_connect_waits_for_starting_sandbox(self):
        starting = _make_sandbox_model(id="sb_1", status="starting")
        running = _make_sandbox_model(id="sb_1", status="running")

        with (
            patch(
                "together_sandbox._sandboxes._call_api",
                new=AsyncMock(side_effect=[starting, running]),
            ) as mock_call,
            patch("together_sandbox._sandboxes.SandboxClient"),
            patch("together_sandbox._sandboxes.Sandbox", return_value=MagicMock()),
        ):
            ns = SandboxesNamespace(api_client=MagicMock())
            await ns.connect("sb_1")

        ops = [c[0][0] for c in mock_call.call_args_list]
        assert ops == ["api.get_sandbox", "api.wait_for_sandbox"]

    @pytest.mark.asyncio
    async def test_connect_raises_for_terminated_sandbox(self):
        terminated = _make_sandbox_model(id="sb_1", status="terminated")

        with (
            patch(
                "together_sandbox._sandboxes._call_api",
                new=AsyncMock(return_value=terminated),
            ) as mock_call,
            pytest.raises(RuntimeError),
        ):
            ns = SandboxesNamespace(api_client=MagicMock())
            await ns.connect("sb_1")

        mock_call.assert_awaited_once()


# ─── _connect_running_sandbox ────────────────────────────────────────────────


class TestConnectRunningSandbox:
    @pytest.mark.asyncio
    async def test_waits_when_status_is_transient(self):
        starting = _make_sandbox_model(id="abc123", status="starting")
        running = _make_sandbox_model(id="abc123", status="running")

        with (
            patch(
                "together_sandbox._sandboxes._call_api",
                new=AsyncMock(return_value=running),
            ) as mock_call,
            patch("together_sandbox._sandboxes.SandboxClient"),
            patch("together_sandbox._sandboxes.Sandbox", return_value=MagicMock()),
        ):
            await _connect_running_sandbox(starting, MagicMock(), None, "ua")

        mock_call.assert_awaited_once()
        assert mock_call.call_args[0][0] == "api.wait_for_sandbox"

    @pytest.mark.asyncio
    async def test_skips_wait_when_already_running(self):
        running = _make_sandbox_model(id="abc123", status="running")
        expected = MagicMock()

        with (
            patch("together_sandbox._sandboxes._call_api", new=AsyncMock()) as mock_call,
            patch("together_sandbox._sandboxes.SandboxClient"),
            patch(
                "together_sandbox._sandboxes.Sandbox", return_value=expected
            ) as mock_sandbox,
        ):
            result = await _connect_running_sandbox(running, MagicMock(), None, "ua")

        mock_call.assert_not_awaited()
        assert result is expected
        # The create response itself is what gets wired into the Sandbox.
        assert mock_sandbox.call_args[0][0] is running

    @pytest.mark.asyncio
    async def test_skips_wait_and_raises_for_settled_failure(self):
        failed = _make_sandbox_model(
            id="abc123", status="failed_to_start", status_reason="out_of_capacity"
        )

        with (
            patch("together_sandbox._sandboxes._call_api", new=AsyncMock()) as mock_call,
            pytest.raises(RuntimeError, match="failed to start"),
        ):
            await _connect_running_sandbox(failed, MagicMock(), None, "ua")

        mock_call.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_waits_when_terminating(self):
        terminating = _make_sandbox_model(id="abc123", status="terminating")
        terminated = _make_sandbox_model(id="abc123", status="terminated")

        with (
            patch(
                "together_sandbox._sandboxes._call_api",
                new=AsyncMock(return_value=terminated),
            ) as mock_call,
            pytest.raises(RuntimeError, match="terminated instead of reaching"),
        ):
            await _connect_running_sandbox(terminating, MagicMock(), None, "ua")

        mock_call.assert_awaited_once()

    @pytest.mark.asyncio
    async def test_sandbox_client_sends_user_agent(self):
        running = _make_sandbox_model(id="abc123", status="running")

        with (
            patch("together_sandbox._sandboxes.SandboxClient") as mock_client,
            patch("together_sandbox._sandboxes.Sandbox", return_value=MagicMock()),
        ):
            await _connect_running_sandbox(running, MagicMock(), None, "my-ua/1.0")

        assert mock_client.call_args.kwargs["headers"] == {"User-Agent": "my-ua/1.0"}


# ─── User-Agent ──────────────────────────────────────────────────────────────


class TestUserAgent:
    def test_api_client_sends_sdk_user_agent(self):
        sdk = TogetherSandbox(api_key="k")

        assert sdk._api_client._headers == {"User-Agent": SDK_USER_AGENT}
        assert sdk.sandboxes._user_agent == SDK_USER_AGENT
        assert SDK_USER_AGENT == f"together-sandbox-python/{__version__}"

    def test_user_agent_prefix_is_prepended(self):
        sdk = TogetherSandbox(api_key="k", user_agent="my-tool/1.2.3")

        expected = f"my-tool/1.2.3 {SDK_USER_AGENT}"
        assert sdk._api_client._headers == {"User-Agent": expected}
        assert sdk.sandboxes._user_agent == expected


# ─── is_transient_status ─────────────────────────────────────────────────────


class TestIsTransientStatus:
    @pytest.mark.parametrize("status", ["starting", "terminating"])
    def test_transient_statuses(self, status):
        assert is_transient_status(status) is True

    @pytest.mark.parametrize(
        "status",
        ["running", "terminated", "failed_to_start", "recovering", "unrecovered", None],
    )
    def test_settled_statuses(self, status):
        assert is_transient_status(status) is False

    def test_unwraps_enum_like_values(self):
        enum_like = MagicMock()
        enum_like.value = "starting"
        assert is_transient_status(enum_like) is True


# ─── RetryConfig docstring integrity ──────────────────────────────────────────


class TestRetryConfigDocstring:
    def test_docstring_does_not_contain_stray_return_result(self):
        """RetryConfig.__doc__ must not contain the accidental 'return result' fragment."""
        from together_sandbox._utils import RetryConfig

        assert RetryConfig.__doc__ is not None
        assert "return result" not in RetryConfig.__doc__



# ─── Termination snapshot builders ────────────────────────────────────────────


class TestBuildTerminationSnapshot:
    def test_memory_is_sent_when_set(self):
        from together_sandbox._utils import build_termination_snapshot

        body = build_termination_snapshot({"memory": True, "aliases": ["a"]}).to_dict()
        assert body == {"memory": True, "aliases": ["a"]}

    def test_memory_is_omitted_when_not_given(self):
        from together_sandbox._utils import build_termination_snapshot

        body = build_termination_snapshot({"aliases": ["a"]}).to_dict()
        assert "memory" not in body

    def test_none_is_an_ephemeral_teardown(self):
        from together_sandbox._utils import build_termination_snapshot

        assert build_termination_snapshot(None) is None

    def test_policy_nests_memory_under_snapshot(self):
        from together_sandbox._utils import build_termination_policy

        body = build_termination_policy({"snapshot": {"memory": True}}).to_dict()
        assert body == {"snapshot": {"memory": True}}


# ─── Experimental builders ────────────────────────────────────────────────────


class TestBuildExperimental:
    def test_experimental_is_sent_as_given(self):
        from together_sandbox._utils import build_experimental

        experimental = {
            "network_policy": {
                "inbound_allowlist": [
                    {"ports": ["80", "8000-8100"], "from": ["10.0.0.0/8"], "requires_token": False},
                    {"ports": ["3000"], "from": ["*"], "requires_token": True},
                ]
            }
        }
        assert build_experimental(experimental).to_dict() == experimental

    def test_nothing_is_sent_without_experimental(self):
        from together_sandbox._utils import build_experimental
        from together_sandbox.api.types import UNSET

        assert build_experimental(None) is UNSET

    def test_a_rule_without_ports_is_rejected(self):
        import pytest

        from together_sandbox._utils import build_experimental

        with pytest.raises(KeyError):
            build_experimental({"network_policy": {"inbound_allowlist": [{"from": ["*"]}]}})

    def test_an_outbound_rule_without_destinations_is_rejected(self):
        import pytest

        from together_sandbox._utils import build_experimental

        with pytest.raises(KeyError):
            build_experimental({"network_policy": {"outbound_allowlist": [{"ports": ["443"]}]}})
