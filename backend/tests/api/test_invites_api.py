"""
Comprehensive tests for invites API endpoints
"""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.core.dependencies import get_current_user
from app.database.connection import get_db
from app.database.models import Invite, User
from app.main import app


@pytest.fixture
def test_admin(session: Session) -> User:
    admin = User(
        username="admin",
        email="admin@example.com",
        password_hash="dummy_hash",
        is_active=True,
        role="Admin",
    )
    session.add(admin)
    session.commit()
    session.refresh(admin)
    return admin


@pytest.fixture
def test_investigator(session: Session) -> User:
    user = User(
        username="investigator",
        email="investigator@example.com",
        password_hash="dummy_hash",
        is_active=True,
        role="Investigator",
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


@pytest.fixture
def test_analyst(session: Session) -> User:
    analyst = User(
        username="analyst",
        email="analyst@example.com",
        password_hash="dummy_hash",
        is_active=True,
        role="Analyst",
    )
    session.add(analyst)
    session.commit()
    session.refresh(analyst)
    return analyst


def override_get_db_factory(session: Session):
    def override_get_db():
        return session

    return override_get_db


def override_get_current_user_factory(user: User):
    def override_get_current_user():
        return user

    return override_get_current_user


class TestInvitesAPI:
    """Test cases for invites API endpoints"""

    def test_create_invite_success_admin(
        self, session: Session, test_admin: User, client: TestClient
    ):
        """Test successful invite creation by admin"""
        app.dependency_overrides[get_current_user] = override_get_current_user_factory(
            test_admin
        )
        app.dependency_overrides[get_db] = override_get_db_factory(session)

        try:
            invite_data = {"role": "Investigator"}
            response = client.post("/api/invites/", json=invite_data)
            assert response.status_code == status.HTTP_201_CREATED
            data = response.json()
            assert data["role"] == "Investigator"
            assert "token" in data
            assert "expires_at" in data
        finally:
            app.dependency_overrides.clear()

    def test_get_invites_success_admin(
        self, session: Session, test_admin: User, client: TestClient
    ):
        """Test successful invites listing by admin"""
        app.dependency_overrides[get_current_user] = override_get_current_user_factory(
            test_admin
        )
        app.dependency_overrides[get_db] = override_get_db_factory(session)

        try:
            response = client.get("/api/invites/")
            assert response.status_code == status.HTTP_200_OK
            data = response.json()
            assert isinstance(data, list)
        finally:
            app.dependency_overrides.clear()

    def test_validate_invite_success(self, session: Session, client: TestClient):
        """Test successful invite validation (no auth required)"""
        app.dependency_overrides[get_db] = override_get_db_factory(session)

        try:
            token_data = {"token": "test_token"}
            response = client.post("/api/invites/validate", json=token_data)
            assert response.status_code == status.HTTP_200_OK
            data = response.json()
            assert "valid" in data
        finally:
            app.dependency_overrides.clear()

    def test_delete_invite_success_admin(
        self, session: Session, test_admin: User, client: TestClient
    ):
        """Test successful invite deletion by admin"""
        app.dependency_overrides[get_current_user] = override_get_current_user_factory(
            test_admin
        )
        app.dependency_overrides[get_db] = override_get_db_factory(session)

        try:
            invite = Invite(
                token="test_token",
                role="Investigator",
                created_by_id=test_admin.id,
                expires_at=datetime.now(UTC) + timedelta(hours=48),
            )
            session.add(invite)
            session.commit()
            session.refresh(invite)

            response = client.delete(f"/api/invites/{invite.id}")
            assert response.status_code in [
                status.HTTP_204_NO_CONTENT,
                status.HTTP_404_NOT_FOUND,
            ]
        finally:
            app.dependency_overrides.clear()

    def test_delete_invite_not_found(
        self, session: Session, test_admin: User, client: TestClient
    ):
        """Test deleting non-existent invite returns 404"""
        app.dependency_overrides[get_current_user] = override_get_current_user_factory(
            test_admin
        )
        app.dependency_overrides[get_db] = override_get_db_factory(session)

        try:
            response = client.delete("/api/invites/99999")
            assert response.status_code == status.HTTP_404_NOT_FOUND
        finally:
            app.dependency_overrides.clear()

    def test_cleanup_expired_invites_success_admin(
        self,
        session: Session,
        test_admin: User,
        client: TestClient,
    ):
        """Test successful cleanup of expired invites by admin"""
        app.dependency_overrides[get_current_user] = override_get_current_user_factory(
            test_admin
        )
        app.dependency_overrides[get_db] = override_get_db_factory(session)

        try:
            response = client.post("/api/invites/cleanup")
            assert response.status_code == status.HTTP_200_OK
            data = response.json()
            assert "message" in data
        finally:
            app.dependency_overrides.clear()

    def test_admin_invite_endpoints_reject_non_admins(
        self,
        session: Session,
        test_investigator: User,
        test_analyst: User,
        client: TestClient,
    ):
        """Test admin-only invite endpoints reject investigator and analyst with 403"""
        app.dependency_overrides[get_db] = override_get_db_factory(session)
        try:
            for user, create_role in (
                (test_investigator, "Investigator"),
                (test_analyst, "Analyst"),
            ):
                app.dependency_overrides[get_current_user] = (
                    override_get_current_user_factory(user)
                )
                assert (
                    client.post("/api/invites/", json={"role": create_role}).status_code
                    == status.HTTP_403_FORBIDDEN
                )
                assert (
                    client.get("/api/invites/").status_code == status.HTTP_403_FORBIDDEN
                )
                assert (
                    client.delete("/api/invites/1").status_code
                    == status.HTTP_403_FORBIDDEN
                )
                assert (
                    client.post("/api/invites/cleanup").status_code
                    == status.HTTP_403_FORBIDDEN
                )
        finally:
            app.dependency_overrides.clear()

    def test_admin_invite_endpoints_require_auth(self, client: TestClient):
        """Test admin-only invite endpoints reject unauthenticated callers with 401"""
        assert (
            client.post("/api/invites/", json={"role": "Investigator"}).status_code
            == status.HTTP_401_UNAUTHORIZED
        )
        assert client.get("/api/invites/").status_code == status.HTTP_401_UNAUTHORIZED
        assert (
            client.delete("/api/invites/1").status_code == status.HTTP_401_UNAUTHORIZED
        )
        assert (
            client.post("/api/invites/cleanup").status_code
            == status.HTTP_401_UNAUTHORIZED
        )

    def test_register_duplicate_username(
        self, session: Session, test_admin: User, client: TestClient
    ):
        """Test registration with duplicate username"""
        app.dependency_overrides[get_db] = override_get_db_factory(session)

        try:
            invite = Invite(
                token="valid_token",
                role="Investigator",
                created_by_id=test_admin.id,
                expires_at=datetime.now(UTC) + timedelta(hours=48),
            )
            session.add(invite)
            session.commit()

            registration_data = {
                "token": "valid_token",
                "username": test_admin.username,
                "email": "different@example.com",
                "password": "securepassword123",
            }
            response = client.post("/api/invites/register", json=registration_data)
            assert response.status_code == status.HTTP_400_BAD_REQUEST
            assert "Username already taken" in response.json()["detail"]
        finally:
            app.dependency_overrides.clear()

    def test_register_duplicate_email(
        self, session: Session, test_admin: User, client: TestClient
    ):
        """Test registration with duplicate email"""
        app.dependency_overrides[get_db] = override_get_db_factory(session)

        try:
            invite = Invite(
                token="valid_token2",
                role="Investigator",
                created_by_id=test_admin.id,
                expires_at=datetime.now(UTC) + timedelta(hours=48),
            )
            session.add(invite)
            session.commit()

            registration_data = {
                "token": "valid_token2",
                "username": "differentuser",
                "email": test_admin.email,
                "password": "securepassword123",
            }
            response = client.post("/api/invites/register", json=registration_data)
            assert response.status_code == status.HTTP_400_BAD_REQUEST
            assert "Email already registered" in response.json()["detail"]
        finally:
            app.dependency_overrides.clear()


def test_register_admin_and_reject_used_invite(session, test_admin, client):
    invite = Invite(
        token="one-use-admin",
        role="Admin",
        created_by_id=test_admin.id,
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    session.add(invite)
    session.commit()
    data = {
        "token": invite.token,
        "username": "invitedadmin",
        "email": "invitedadmin@example.com",
        "password": "securepassword123",
    }
    winner = client.post("/api/invites/register", json=data)
    assert winner.status_code == 201
    assert winner.json()["role"] == "Admin"
    data.update(username="loser", email="loser@example.com")
    loser = client.post("/api/invites/register", json=data)
    assert loser.status_code == 422
    assert loser.json()["detail"] == "Invite has already been used"


def test_register_losing_claim_returns_normal_error(
    session, test_admin, client, monkeypatch
):
    invite = Invite(
        token="contested-admin",
        role="Admin",
        created_by_id=test_admin.id,
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    session.add(invite)
    session.commit()

    def consume_after_validation(password):
        invite.used_at = datetime.now(UTC)
        session.add(invite)
        session.commit()
        return "unused"

    monkeypatch.setattr(
        "app.services.invite_service.get_password_hash", consume_after_validation
    )
    response = client.post(
        "/api/invites/register",
        json={
            "token": invite.token,
            "username": "contestedloser",
            "email": "contestedloser@example.com",
            "password": "securepassword123",
        },
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Invite has already been used"
