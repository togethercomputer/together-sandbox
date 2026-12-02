from __future__ import annotations

# Bumped by release-please (see `extra-files` in release-please-config.json).
__version__ = "4.2.0"  # x-release-please-version

# Sent as the User-Agent header so the API can tell which SDK version made a request.
SDK_USER_AGENT = f"together-sandbox-python/{__version__}"


def build_user_agent(prefix: str | None = None) -> str:
    """Prefix the SDK's User-Agent with a caller-supplied product token, if any."""
    return f"{prefix} {SDK_USER_AGENT}" if prefix else SDK_USER_AGENT
