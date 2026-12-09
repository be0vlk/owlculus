"""Real isolated PostgreSQL/Redis and separately supervised process fixture."""

import json
import os
import signal
import socket
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from sqlmodel import Session, SQLModel, create_engine

from app.core.security import create_access_token, encrypt_api_key
from app.database.models import Case, CaseUserLink, Client, SystemConfiguration, User
from app.database.upgrade_executions import upgrade
from tests.passwords import cached_password_hash


def eventually(check, timeout=40):
    deadline = time.monotonic() + timeout
    interval = 0.02
    last = None
    while True:
        try:
            result = check()
            if result:
                return result
        except (OSError, httpx.HTTPError) as error:
            last = error
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        time.sleep(min(interval, remaining))
        interval = min(0.1, interval * 1.5)
    raise AssertionError(f"Readiness deadline exceeded: {last}")


_USED_PORTS: set[int] = set()
_PORT_LOCK = threading.Lock()


def free_port():
    with _PORT_LOCK:
        for _ in range(32):
            with socket.socket() as connection:
                connection.bind(("127.0.0.1", 0))
                port = connection.getsockname()[1]
            if port not in _USED_PORTS:
                _USED_PORTS.add(port)
                if len(_USED_PORTS) > 1024:
                    _USED_PORTS.clear()
                return port
    with socket.socket() as connection:
        connection.bind(("127.0.0.1", 0))
        return connection.getsockname()[1]


def _worker_prefix() -> str:
    worker = os.environ.get("PYTEST_XDIST_WORKER", "")
    return f"{worker}-" if worker else ""


class ExecutionSystem:
    def __init__(self, root, env):
        self.root, self.env = root, env
        self.processes = []
        self.logs = []
        self.containers = {}

    def start(self, *args):
        log = (self.root / f"process-{len(self.processes)}.log").open("w")
        self.logs.append(log)
        command = [sys.executable, *args]
        image = os.environ.get("EXECUTION_TEST_IMAGE")
        if image:
            name = f"owlculus-smoke-{_worker_prefix()}{uuid4().hex[:12]}"
            command = [
                "docker",
                "run",
                "--rm",
                "--name",
                name,
                "--network",
                "host",
                "--user",
                f"{os.getuid()}:{os.getgid()}",
                "-v",
                f"{self.root}:{self.root}",
                "-v",
                f"{Path(__file__).resolve().parents[1]}:/app/tests:ro",
                "-w",
                str(self.root),
            ]
            for key, value in {**self.env, "PYTHONPATH": "/app"}.items():
                if key.startswith(("POSTGRES_", "EXECUTION_", "OWLCULUS_")) or key in {
                    "SECRET_KEY",
                    "REDIS_URL",
                    "AUTH_REDIS_URL",
                    "PLUGIN_QUEUE",
                    "HUNT_QUEUE",
                    "PYTHONPATH",
                }:
                    command.extend(["-e", f"{key}={value}"])
            command.extend([image, "python", *args])
        process = subprocess.Popen(
            command,
            cwd=self.root,
            env=self.env,
            stdout=log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        if image:
            self.containers[process.pid] = name
        self.processes.append(process)
        return process

    def api(self):
        for attempt in range(3):
            port = free_port()
            process = self.start("-m", "tests.executions.runtime", "api", str(port))
            client = httpx.Client(
                base_url=f"http://127.0.0.1:{port}",
                headers={"Authorization": f"Bearer {self.token}"},
                timeout=5,
            )
            try:

                def ready():
                    if process.poll() is not None:
                        raise RuntimeError(
                            f"API process exited early ({process.returncode})"
                        )
                    return client.get("/health/ready").status_code == 200

                eventually(ready)
                return process, client
            except RuntimeError:
                client.close()
                self.stop(process)
                if attempt == 2:
                    raise

    def worker(self):
        return self.start("-m", "tests.executions.runtime", "worker")

    def stop(self, process):
        if process.pid in self.containers:
            subprocess.run(
                ["docker", "stop", "-t", "8", self.containers.pop(process.pid)],
                capture_output=True,
                check=False,
            )
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGTERM)
            try:
                process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait(timeout=5)

    def close(self):
        for process in reversed(self.processes):
            self.stop(process)
        for log in self.logs:
            log.close()


@pytest.fixture
def execution_system(tmp_path):
    if os.environ.get("RUN_EXECUTION_ACCEPTANCE") != "1":
        pytest.skip(
            "Set RUN_EXECUTION_ACCEPTANCE=1 to run isolated Docker PostgreSQL/Redis acceptance"
        )
    namespace = f"owlculus-execution-{_worker_prefix()}{uuid4().hex[:12]}"
    specs = [
        (
            "db",
            "postgres:15-alpine",
            5432,
            ["-e", "POSTGRES_PASSWORD=acceptance", "-e", "POSTGRES_DB=acceptance"],
            [],
        ),
        (
            "redis",
            "redis:7-alpine",
            6379,
            [],
            [
                "redis-server",
                "--appendonly",
                "yes",
                "--maxmemory",
                "256mb",
                "--maxmemory-policy",
                "noeviction",
            ],
        ),
        (
            "auth-redis",
            "redis:7-alpine",
            6379,
            [],
            [
                "redis-server",
                "--appendonly",
                "yes",
                "--maxmemory",
                "256mb",
                "--maxmemory-policy",
                "noeviction",
            ],
        ),
    ]
    names = [f"{namespace}-{suffix}" for suffix, *_ in specs]
    system = None
    engine = None
    try:

        def start_container(name, image, port, extra, command_args):
            subprocess.run(
                [
                    "docker",
                    "run",
                    "--rm",
                    "-d",
                    "--name",
                    name,
                    "-p",
                    f"127.0.0.1::{port}",
                    *extra,
                    image,
                    *command_args,
                ],
                check=True,
                capture_output=True,
            )
            info = json.loads(subprocess.check_output(["docker", "inspect", name]))[0]
            return info["NetworkSettings"]["Ports"][f"{port}/tcp"][0]["HostPort"]

        with ThreadPoolExecutor(max_workers=len(specs)) as executor:
            futures = [
                executor.submit(
                    start_container,
                    f"{namespace}-{suffix}",
                    image,
                    port,
                    extra,
                    command_args,
                )
                for suffix, image, port, extra, command_args in specs
            ]
            ports = [future.result() for future in futures]
        from app.core.config import settings

        env = {
            **os.environ,
            "POSTGRES_USER": "postgres",
            "POSTGRES_PASSWORD": "acceptance",
            "POSTGRES_DB": "acceptance",
            "POSTGRES_HOST": "127.0.0.1",
            "POSTGRES_PORT": ports[0],
            "SECRET_KEY": settings.SECRET_KEY.get_secret_value(),
            "REDIS_URL": f"redis://127.0.0.1:{ports[1]}/0",
            "EXECUTION_BROKER_URL": f"redis://127.0.0.1:{ports[1]}/0",
            "EXECUTION_EVENT_REDIS_URL": f"redis://127.0.0.1:{ports[1]}/0",
            "AUTH_REDIS_URL": f"redis://127.0.0.1:{ports[2]}/0",
            "PLUGIN_QUEUE": namespace,
            "HUNT_QUEUE": f"{namespace}-hunts",
            "CUSTOM_API_KEY": "",
            "EXECUTION_TEST_DIR": str(tmp_path),
            "PYTHONPATH": str(Path(__file__).resolve().parents[2]),
            "OWLCULUS_LOG_FILE": str(tmp_path / "api.log"),
        }
        engine = create_engine(
            f"postgresql://postgres:acceptance@127.0.0.1:{ports[0]}/acceptance"
        )

        def db_ready():
            return (
                subprocess.run(
                    [
                        "docker",
                        "exec",
                        names[0],
                        "pg_isready",
                        "-h",
                        "127.0.0.1",
                        "-U",
                        "postgres",
                    ],
                    capture_output=True,
                    check=False,
                ).returncode
                == 0
            )

        eventually(db_ready)
        SQLModel.metadata.create_all(engine)
        upgrade(engine)
        upgrade(engine)
        with Session(engine) as db:
            user = User(
                username="acceptance",
                email="acceptance@example.com",
                password_hash=cached_password_hash("acceptance-password"),
                role="Investigator",
                is_active=True,
            )
            client = Client(name="Acceptance")
            db.add_all([user, client])
            db.flush()
            case = Case(
                case_number="ACCEPT-1", title="Acceptance case", client_id=client.id
            )
            db.add(case)
            db.flush()
            db.add(CaseUserLink(case_id=case.id, user_id=user.id))
            db.add(
                SystemConfiguration(
                    api_keys={
                        "custom": {
                            "api_key": encrypt_api_key("acceptance-vault-secret"),
                            "is_active": True,
                        }
                    }
                )
            )
            db.commit()
            user_id, case_id = user.id, case.id
            claims = {
                "sub": user.auth_identity,
                "session_version": user.session_version,
            }
        from app.database.runtime_role import provision_runtime_role

        provision_runtime_role(engine, "acceptance_runtime", "acceptance-runtime")
        env.update(
            POSTGRES_USER="acceptance_runtime", POSTGRES_PASSWORD="acceptance-runtime"
        )
        env.pop("RUNTIME_POSTGRES_USER", None)
        env.pop("RUNTIME_POSTGRES_PASSWORD", None)
        system = ExecutionSystem(tmp_path, env)
        system.engine, system.user_id, system.case_id = engine, user_id, case_id
        system.db_container = names[0]
        system.redis_container = names[1]
        system.token = create_access_token(data=claims)
        yield system
    finally:
        if system:
            system.close()
        if engine:
            engine.dispose()
        subprocess.run(["docker", "rm", "-f", *names], capture_output=True, check=False)


_EXECUTIONS_DIR = Path(__file__).resolve().parent


def pytest_collection_modifyitems(items):
    for item in items:
        if _EXECUTIONS_DIR in Path(
            item.path
        ).resolve().parents and not item.get_closest_marker("timeout"):
            item.add_marker(pytest.mark.timeout(300))
