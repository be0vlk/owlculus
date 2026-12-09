"""Regression and hygiene contracts for the backend test suite."""

import ast
import subprocess
import sys
import textwrap
from pathlib import Path

from fastapi.testclient import TestClient

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
TESTS_ROOT = Path(__file__).resolve().parent


def _non_execution_test_files() -> list[Path]:
    self_path = Path(__file__).resolve()
    return sorted(
        path
        for path in TESTS_ROOT.rglob("*.py")
        if path.resolve() != self_path
        and "executions" not in path.relative_to(TESTS_ROOT).parts
    )


def _find_offenders(predicate, allowlist: set[str]) -> list[str]:
    offenders: list[str] = []
    for path in _non_execution_test_files():
        rel = str(path.relative_to(TESTS_ROOT))
        if rel in allowlist:
            continue
        tree = ast.parse(path.read_text(), filename=str(path))
        if predicate(tree):
            offenders.append(rel)
    return offenders


def test_make_test_uses_the_locked_local_environment():
    """The canonical backend suite cannot drift from the checked-in uv lockfile."""
    makefile = (REPOSITORY_ROOT / "Makefile").read_text()

    test_target = makefile.split("test:", maxsplit=1)[1].split(
        "test-browser:", maxsplit=1
    )[0]
    assert "cd backend && uv run --locked pytest tests/ -v" in test_target
    assert "-n auto" in test_target
    assert "--dist loadscope" in test_target
    assert "--durations=10" in test_target


def test_minimal_synchronous_testclient_request_has_a_bounded_runtime():
    """A standalone synchronous ASGI request cannot hang the test process."""
    probe = textwrap.dedent("""
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        app = FastAPI()

        @app.get("/")
        def root():
            return {"ok": True}

        with TestClient(app) as client:
            response = client.get("/")

        assert response.status_code == 200
        assert response.json() == {"ok": True}
        """)

    subprocess.run(
        [sys.executable, "-c", probe],
        check=True,
        capture_output=True,
        text=True,
        timeout=5,
    )


def test_shared_synchronous_client_owns_an_active_lifespan(client: TestClient):
    """The shared client fixture owns startup and shutdown for each test."""
    assert client.portal is not None


def test_non_execution_tests_do_not_call_time_sleep() -> None:
    """Keep arbitrary wall-clock sleeps out of unit, service, and API tests."""
    allowlist = {
        "test_runtime_database_role.py",
        "test_gateway_resource_limits.py",
        "services/test_invite_concurrency.py",
    }

    def calls_time_sleep(tree: ast.AST) -> bool:
        imports_bare_sleep = any(
            isinstance(node, ast.ImportFrom)
            and node.module == "time"
            and any(alias.name == "sleep" for alias in node.names)
            for node in ast.walk(tree)
        )
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            if (
                isinstance(node.func, ast.Attribute)
                and node.func.attr == "sleep"
                and isinstance(node.func.value, ast.Name)
                and node.func.value.id == "time"
            ):
                return True
            if (
                imports_bare_sleep
                and isinstance(node.func, ast.Name)
                and node.func.id == "sleep"
            ):
                return True
        return False

    assert _find_offenders(calls_time_sleep, allowlist) == []


def test_non_execution_tests_do_not_rebuild_schema_directly() -> None:
    """Tests should inherit the session-scoped template DB rather than calling create_all."""
    allowlist = {
        "conftest.py",
        "test_database_initialization.py",
        "services/test_invite_concurrency.py",
        "api/test_health_api.py",
    }

    def calls_create_all(tree: ast.AST) -> bool:
        return any(
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "create_all"
            for node in ast.walk(tree)
        )

    assert _find_offenders(calls_create_all, allowlist) == []


def test_non_execution_tests_use_cached_password_hash() -> None:
    """Fixture and setup users should use tests.passwords.cached_password_hash."""
    allowlist = {
        "passwords.py",
        "services/test_auth_service.py",
    }

    def calls_uncached_hash(tree: ast.AST) -> bool:
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            if (
                isinstance(node.func, ast.Name) and node.func.id == "get_password_hash"
            ) or (
                isinstance(node.func, ast.Attribute)
                and node.func.attr in {"get_password_hash", "hashpw"}
            ):
                return True
        return False

    assert _find_offenders(calls_uncached_hash, allowlist) == []
