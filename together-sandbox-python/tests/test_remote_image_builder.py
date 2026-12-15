"""Unit tests for how RemoteImageBuilderClient applies .dockerignore.

Docker anchors every .dockerignore pattern to the context root, so a pattern
without a slash such as ``build`` or ``*.log`` must not match ``src/build`` or
``pkg/debug.log``. Only ``**/`` reaches into subdirectories.
"""

from __future__ import annotations

import io
import tarfile
from pathlib import Path

import pytest

from together_sandbox import _remote_image_builder
from together_sandbox._remote_image_builder import RemoteImageBuilderClient


class _FakeResponse:
    def raise_for_status(self) -> None:
        pass

    def json(self) -> dict:
        return {"build_id": "b1"}


def _install_fake_upload(monkeypatch: pytest.MonkeyPatch) -> dict[str, bytes]:
    """Capture the uploaded context tarball instead of calling the service."""
    captured: dict[str, bytes] = {}

    class _FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def post(self, url, headers=None, files=None, data=None):
            captured["tar"] = files["context"][1].read()
            return _FakeResponse()

    async def _fake_stream(self, build_id: str) -> str:
        return "registry/ns/img:latest"

    monkeypatch.setattr(_remote_image_builder.httpx, "AsyncClient", _FakeClient)
    monkeypatch.setattr(RemoteImageBuilderClient, "_stream_until_done", _fake_stream)
    return captured


async def _uploaded_files(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    dockerignore: str | None,
    files: list[str],
) -> set[str]:
    for rel in files:
        target = tmp_path / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("x")
    if dockerignore is not None:
        (tmp_path / ".dockerignore").write_text(dockerignore)
    captured = _install_fake_upload(monkeypatch)
    await RemoteImageBuilderClient("http://x", "tok").build(tmp_path, "img")
    with tarfile.open(fileobj=io.BytesIO(captured["tar"]), mode="r:gz") as tar:
        names = {m.name.removeprefix("./") for m in tar.getmembers()}
    return names - {".dockerignore"}


CASES = [
    pytest.param(
        "build\n*.log\n",
        {
            "build/out.txt": False,
            "app.log": False,
            "src/build/keep.txt": True,
            "pkg/debug.log": True,
            "builder/foo.txt": True,
        },
        id="slashless-patterns-anchor-to-root",
    ),
    pytest.param(
        "**/node_modules\n**/*.tmp\na/**/b\n",
        {
            "node_modules/x": False,
            "a/node_modules/x": False,
            "x.tmp": False,
            "a/b/y.tmp": False,
            "src/keep.txt": True,
        },
        id="double-star-reaches-nested-depths",
    ),
    pytest.param(
        "a/**/b\n",
        {"a/b": False, "a/x/b": False, "a/x/y/b": False, "b": True, "c/a/b": True},
        id="double-star-in-the-middle",
    ),
    pytest.param(
        "build\n",
        {"build": False, "builder": True},
        id="slashless-pattern-matches-root-file",
    ),
    pytest.param(
        "./build\n/dist\n",
        {
            "build/a": False,
            "dist/a": False,
            "src/build/a": True,
            "src/dist/a": True,
        },
        id="leading-dot-slash-and-slash-normalized",
    ),
    pytest.param(
        "*.md\n!README.md\n",
        {
            "README.md": True,
            "NOTES.md": False,
            "docs/README.md": True,
            "docs/guide.md": True,
        },
        id="negation-of-root-file",
    ),
    pytest.param(
        "*.log\n!./keep.log\n*.txt\n!/a.txt\n",
        {
            "keep.log": True,
            "other.log": False,
            "a.txt": True,
            "b.txt": False,
        },
        id="negation-with-dot-slash-and-slash-prefix",
    ),
    pytest.param(
        "build\n!build/keep.txt\n",
        {
            "build/keep.txt": True,
            "build/out.txt": False,
            "src/build/out.txt": True,
        },
        id="exception-inside-excluded-directory",
    ),
    pytest.param(
        "\n# comment\n   \n!\nbuild\n",
        {"build/out.txt": False, "src/a.txt": True, "#": True},
        id="blank-comment-and-bare-bang-ignored",
    ),
    pytest.param(
        "build/\n",
        {"build/out.txt": False, "src/build/out.txt": True},
        id="trailing-slash",
    ),
    pytest.param(
        "docs/*.md\n",
        {"docs/a.md": False, "docs/sub/b.md": True, "x/docs/a.md": True},
        id="single-star-does-not-cross-slash",
    ),
    pytest.param(
        "build\r\n*.log\r\n",
        {"build/a": False, "app.log": False, "src/app.log": True},
        id="crlf-line-endings",
    ),
]


@pytest.mark.parametrize("dockerignore,expectations", CASES)
async def test_dockerignore_follows_docker_semantics(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    dockerignore: str,
    expectations: dict[str, bool],
):
    uploaded = await _uploaded_files(
        tmp_path, monkeypatch, dockerignore, list(expectations)
    )
    for rel, kept in expectations.items():
        assert (rel in uploaded) == kept, f"{rel}: expected kept={kept}"


async def test_without_dockerignore_everything_is_uploaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    uploaded = await _uploaded_files(
        tmp_path, monkeypatch, None, ["build/a", "src/build/b", "x.log"]
    )
    assert uploaded == {"build/a", "src/build/b", "x.log"}
