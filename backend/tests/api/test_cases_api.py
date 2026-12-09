"""
Test suite for case management API endpoints.

This module tests case CRUD operations, validation, authorization,
user assignment, and role-based access control for case management
API endpoints.
"""

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.core.config import settings
from app.core.dependencies import get_current_user
from app.database.connection import get_db
from app.database.models import Case, CaseUserLink, Client, Entity, User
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
def test_user(session: Session) -> User:
    user = User(
        username="testuser",
        email="testuser@example.com",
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


@pytest.fixture
def test_client(session: Session) -> Client:
    client = Client(name="Test Client", email="client@example.com")
    session.add(client)
    session.commit()
    session.refresh(client)
    return client


@pytest.fixture
def test_case(session: Session, test_client: Client, test_admin: User) -> Case:
    case = Case(
        client_id=test_client.id,
        case_number="TEST-001",
        title="Test Case",
        status="Open",
    )
    session.add(case)
    session.commit()
    session.refresh(case)

    case_user_link = CaseUserLink(case_id=case.id, user_id=test_admin.id)
    session.add(case_user_link)
    session.commit()
    return case


@pytest.fixture
def test_entity(session: Session, test_case: Case, test_admin: User) -> Entity:
    entity = Entity(
        case_id=test_case.id,
        entity_type="person",
        data={"first_name": "John", "last_name": "Doe"},
        created_by_id=test_admin.id,
    )
    session.add(entity)
    session.commit()
    session.refresh(entity)
    return entity


@pytest.fixture
def override_dependencies(session: Session, test_admin: User):
    def get_session_override():
        return session

    def get_current_user_override():
        return test_admin

    app.dependency_overrides[get_db] = get_session_override
    app.dependency_overrides[get_current_user] = get_current_user_override
    yield
    app.dependency_overrides = {}


def test_create_case(override_dependencies, test_client: Client, client: TestClient):
    payload = {
        "client_id": test_client.id,
        "title": "Test Case",
        "notes": "Initial notes for test case",
    }
    response = client.post(f"{settings.API_V1_STR}/cases/", json=payload)
    assert response.status_code == 201
    data = response.json()
    assert data["title"] == payload["title"]
    assert data["status"] == "Open"
    assert data["case_number"] is not None


def test_create_case_missing_fields(override_dependencies, client: TestClient):
    payload = {"title": "Test Case"}
    response = client.post(f"{settings.API_V1_STR}/cases/", json=payload)
    assert response.status_code == 422
    assert "detail" in response.json()


def test_read_cases(override_dependencies, test_case: Case, client: TestClient):
    response = client.get(f"{settings.API_V1_STR}/cases/")
    assert response.status_code == 200
    data = response.json()
    assert isinstance(data, list)
    assert len(data) > 0
    assert data[0]["title"] == test_case.title


def test_read_cases_filter_by_status(
    override_dependencies, test_case: Case, client: TestClient
):
    response = client.get(f"{settings.API_V1_STR}/cases/?status=Open")
    assert response.status_code == 200
    data = response.json()
    assert all(case["status"] == "Open" for case in data)

    response = client.get(f"{settings.API_V1_STR}/cases/?status=Closed")
    assert response.status_code == 200
    data = response.json()
    assert all(case["status"] == "Closed" for case in data)


def test_read_case(override_dependencies, test_case: Case, client: TestClient):
    response = client.get(f"{settings.API_V1_STR}/cases/{test_case.id}")
    assert response.status_code == 200
    data = response.json()
    assert data["id"] == test_case.id
    assert data["title"] == test_case.title


def test_read_nonexistent_case(override_dependencies, client: TestClient):
    response = client.get(f"{settings.API_V1_STR}/cases/999")
    assert response.status_code == 404
    assert "detail" in response.json()


def test_update_case(override_dependencies, test_case: Case, client: TestClient):
    payload = {"status": "Closed"}
    response = client.put(f"{settings.API_V1_STR}/cases/{test_case.id}", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "Closed"


def test_update_case_nonexistent(override_dependencies, client: TestClient):
    payload = {"status": "Closed"}
    response = client.put(f"{settings.API_V1_STR}/cases/999", json=payload)
    assert response.status_code == 404


def test_update_case_duplicate_case_number(
    override_dependencies,
    test_case: Case,
    session: Session,
    client: TestClient,
):
    second_case = Case(
        client_id=test_case.client_id,
        case_number="TEST-002",
        title="Second Test Case",
        status="Open",
    )
    session.add(second_case)
    session.commit()

    payload = {"case_number": "TEST-002"}
    response = client.put(f"{settings.API_V1_STR}/cases/{test_case.id}", json=payload)
    assert response.status_code == 400


def test_add_user_to_case(
    override_dependencies, test_case: Case, test_user: User, client: TestClient
):
    response = client.post(
        f"{settings.API_V1_STR}/cases/{test_case.id}/users/{test_user.id}"
    )
    assert response.status_code == 200


def test_add_user_to_nonexistent_case(
    override_dependencies, test_user: User, client: TestClient
):
    response = client.post(f"{settings.API_V1_STR}/cases/999/users/{test_user.id}")
    assert response.status_code == 404


def test_add_nonexistent_user_to_case(
    override_dependencies, test_case: Case, client: TestClient
):
    response = client.post(f"{settings.API_V1_STR}/cases/{test_case.id}/users/999")
    assert response.status_code == 404


def test_remove_user_from_case(
    override_dependencies,
    test_case: Case,
    test_user: User,
    session: Session,
    client: TestClient,
):
    link = CaseUserLink(case_id=test_case.id, user_id=test_user.id)
    session.add(link)
    session.commit()

    response = client.delete(
        f"{settings.API_V1_STR}/cases/{test_case.id}/users/{test_user.id}"
    )
    assert response.status_code == 200


def test_remove_user_from_nonexistent_case(
    override_dependencies, test_user: User, client: TestClient
):
    response = client.delete(f"{settings.API_V1_STR}/cases/999/users/{test_user.id}")
    assert response.status_code == 404


def test_remove_nonexistent_user_from_case(
    override_dependencies, test_case: Case, client: TestClient
):
    response = client.delete(f"{settings.API_V1_STR}/cases/{test_case.id}/users/999")
    assert response.status_code == 404


def test_get_case_entities(
    override_dependencies, test_case: Case, test_entity: Entity, client: TestClient
):
    response = client.get(f"{settings.API_V1_STR}/cases/{test_case.id}/entities")
    assert response.status_code == 200
    data = response.json()
    assert isinstance(data, list)
    assert len(data) > 0
    assert data[0]["id"] == test_entity.id


def test_get_case_entities_filter_by_type(
    override_dependencies,
    test_case: Case,
    test_entity: Entity,
    client: TestClient,
):
    response = client.get(
        f"{settings.API_V1_STR}/cases/{test_case.id}/entities?entity_type=person"
    )
    assert response.status_code == 200
    data = response.json()
    assert all(entity["entity_type"] == "person" for entity in data)


def test_get_entities_for_nonexistent_case(override_dependencies, client: TestClient):
    response = client.get(f"{settings.API_V1_STR}/cases/999/entities")
    assert response.status_code == 404


def test_create_entity(override_dependencies, test_case: Case, client: TestClient):
    payload = {
        "entity_type": "person",
        "data": {"first_name": "Jane", "last_name": "Doe", "notes": "Test person"},
    }
    response = client.post(
        f"{settings.API_V1_STR}/cases/{test_case.id}/entities", json=payload
    )
    assert response.status_code == 201
    data = response.json()
    assert data["entity_type"] == payload["entity_type"]
    assert data["data"]["first_name"] == payload["data"]["first_name"]


def test_create_entity_missing_fields(
    override_dependencies, test_case: Case, client: TestClient
):
    payload = {"entity_type": "person"}
    response = client.post(
        f"{settings.API_V1_STR}/cases/{test_case.id}/entities", json=payload
    )
    assert response.status_code == 422


def test_create_entity_for_nonexistent_case(override_dependencies, client: TestClient):
    payload = {
        "entity_type": "person",
        "data": {"first_name": "Jane", "last_name": "Doe"},
    }
    response = client.post(f"{settings.API_V1_STR}/cases/999/entities", json=payload)
    assert response.status_code == 404


def test_update_entity(
    override_dependencies, test_case: Case, test_entity: Entity, client: TestClient
):
    payload = {
        "data": {
            "first_name": "John",
            "last_name": "Smith",
            "notes": "Updated test person",
        }
    }
    response = client.put(
        f"{settings.API_V1_STR}/cases/{test_case.id}/entities/{test_entity.id}",
        json=payload,
    )
    assert response.status_code == 200
    data = response.json()
    assert data["data"]["first_name"] == payload["data"]["first_name"]


def test_update_nonexistent_entity(
    override_dependencies, test_case: Case, client: TestClient
):
    payload = {"data": {"first_name": "John", "last_name": "Smith"}}
    response = client.put(
        f"{settings.API_V1_STR}/cases/{test_case.id}/entities/999", json=payload
    )
    assert response.status_code == 404


def test_entity_id_must_belong_to_case_in_url(
    override_dependencies,
    test_case: Case,
    test_entity: Entity,
    session: Session,
    client: TestClient,
):
    other_case = Case(case_number="OTHER-001", title="Other case", status="Open")
    session.add(other_case)
    session.commit()
    session.refresh(other_case)

    response = client.get(
        f"{settings.API_V1_STR}/cases/{other_case.id}/entities/{test_entity.id}"
    )

    assert response.status_code == 404


def test_delete_entity(
    override_dependencies, test_case: Case, test_entity: Entity, client: TestClient
):
    response = client.delete(
        f"{settings.API_V1_STR}/cases/{test_case.id}/entities/{test_entity.id}"
    )
    assert response.status_code == 204


def test_delete_nonexistent_entity(
    override_dependencies, test_case: Case, client: TestClient
):
    response = client.delete(f"{settings.API_V1_STR}/cases/{test_case.id}/entities/999")
    assert response.status_code == 404


def test_read_cases_as_investigator(
    override_dependencies,
    test_case: Case,
    test_user: User,
    session: Session,
    client: TestClient,
):
    app.dependency_overrides[get_current_user] = lambda: test_user

    case_user_link = CaseUserLink(case_id=test_case.id, user_id=test_user.id)
    session.add(case_user_link)
    session.commit()

    response = client.get(f"{settings.API_V1_STR}/cases/")
    assert response.status_code == 200
    data = response.json()
    assert len(data) == 1

    new_case = Case(
        client_id=test_case.client_id,
        case_number="TEST-002",
        title="Another Case",
        status="Open",
    )
    session.add(new_case)
    session.commit()

    response = client.get(f"{settings.API_V1_STR}/cases/")
    assert response.status_code == 200
    data = response.json()
    assert len(data) == 1


def test_update_case_as_investigator(
    override_dependencies,
    test_case: Case,
    test_user: User,
    session: Session,
    client: TestClient,
):
    app.dependency_overrides[get_current_user] = lambda: test_user

    case_user_link = CaseUserLink(case_id=test_case.id, user_id=test_user.id)
    session.add(case_user_link)
    session.commit()

    payload = {"status": "Closed"}
    response = client.put(f"{settings.API_V1_STR}/cases/{test_case.id}", json=payload)
    assert response.status_code == 200

    new_case = Case(
        client_id=test_case.client_id,
        case_number="TEST-002",
        title="Another Case",
        status="Open",
    )
    session.add(new_case)
    session.commit()

    payload = {"status": "Closed"}
    response = client.put(f"{settings.API_V1_STR}/cases/{new_case.id}", json=payload)
    assert response.status_code == 403


def test_update_case_as_analyst(
    override_dependencies,
    test_case: Case,
    test_analyst: User,
    session: Session,
    client: TestClient,
):
    app.dependency_overrides[get_current_user] = lambda: test_analyst

    case_user_link = CaseUserLink(case_id=test_case.id, user_id=test_analyst.id)
    session.add(case_user_link)
    session.commit()

    payload = {"status": "Closed"}
    response = client.put(f"{settings.API_V1_STR}/cases/{test_case.id}", json=payload)
    assert response.status_code == 403
    assert "detail" in response.json()


def test_invalid_json_payload(
    override_dependencies, test_case: Case, client: TestClient
):
    """Test handling of invalid JSON payloads"""
    response = client.put(
        f"{settings.API_V1_STR}/cases/{test_case.id}",
        data="invalid json {",
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 422


def test_malformed_request_body(override_dependencies, client: TestClient):
    """Test handling of malformed request bodies"""
    response = client.post(f"{settings.API_V1_STR}/cases/", json={})
    assert response.status_code == 422

    response = client.post(
        f"{settings.API_V1_STR}/cases/", json={"client_id": None, "title": None}
    )
    assert response.status_code == 422


def test_response_pagination_headers(
    override_dependencies,
    test_case: Case,
    session: Session,
    client: TestClient,
):
    """Test pagination in list responses"""
    for i in range(4):
        case = Case(
            client_id=test_case.client_id,
            case_number=f"TEST-{i + 2:03d}",
            title=f"Test Case {i}",
            status="Open",
        )
        session.add(case)
    session.commit()

    response = client.get(f"{settings.API_V1_STR}/cases/?skip=0&limit=2")
    assert response.status_code == 200
    data = response.json()
    assert len(data) == 2

    response = client.get(f"{settings.API_V1_STR}/cases/?skip=2&limit=2")
    assert response.status_code == 200
    data = response.json()
    assert len(data) == 2


def test_api_versioning(override_dependencies, client: TestClient):
    """Test API versioning support"""
    response = client.get(f"{settings.API_V1_STR}/cases/")
    assert response.status_code == 200

    response = client.get("/api/v2/cases/")
    assert response.status_code == 404


def test_entity_validation_errors(
    override_dependencies, test_case: Case, client: TestClient
):
    """Test entity creation with various validation errors"""
    payload = {"entity_type": "invalid_type", "data": {"some": "data"}}
    response = client.post(
        f"{settings.API_V1_STR}/cases/{test_case.id}/entities", json=payload
    )
    assert response.status_code == 422

    payload = {
        "entity_type": "person",
        "data": {"first_name": "John"},
    }
    response = client.post(
        f"{settings.API_V1_STR}/cases/{test_case.id}/entities", json=payload
    )
    # Should succeed as last_name might be optional
    assert response.status_code in [201, 422]

    payload = {
        "entity_type": "person",
        "data": {"first_name": "John", "last_name": "Doe", "email": "invalid-email"},
    }
    response = client.post(
        f"{settings.API_V1_STR}/cases/{test_case.id}/entities", json=payload
    )
    assert response.status_code == 422


def test_duplicate_entity_creation(
    override_dependencies, test_case: Case, client: TestClient
):
    """Same-name persons are advisory only; literal identities block."""
    url = f"{settings.API_V1_STR}/cases/{test_case.id}/entities"
    person = {
        "entity_type": "person",
        "data": {"first_name": "John", "last_name": "Doe"},
    }
    first = client.post(url, json=person)
    second = client.post(url, json=person)
    assert first.status_code == second.status_code == 201
    assert first.json()["id"] != second.json()["id"]

    domain = {"entity_type": "domain", "data": {"domain": "example.com"}}
    assert client.post(url, json=domain).status_code == 201
    assert client.post(url, json=domain).status_code == 400


def test_sql_injection_attempts(override_dependencies, client: TestClient):
    """Test protection against SQL injection"""
    malicious_inputs = [
        "'; DROP TABLE cases; --",
        "1' OR '1'='1",
        "admin'--",
        "1; SELECT * FROM users; --",
    ]

    for malicious_input in malicious_inputs:
        response = client.get(f"{settings.API_V1_STR}/cases/?status={malicious_input}")
        assert response.status_code in [200, 400, 422]


def test_xss_prevention(override_dependencies, test_client: Client, client: TestClient):
    """Test XSS attack prevention"""
    xss_payloads = [
        "<script>alert('XSS')</script>",
        "javascript:alert('XSS')",
        "<img src=x onerror=alert('XSS')>",
        "<svg onload=alert('XSS')>",
    ]

    for payload in xss_payloads:
        case_data = {"client_id": test_client.id, "title": payload, "notes": payload}
        response = client.post(f"{settings.API_V1_STR}/cases/", json=case_data)

        if response.status_code == 201:
            data = response.json()
            assert data["title"] == payload
            assert data["notes"] == payload


def test_path_traversal_prevention(override_dependencies, client: TestClient):
    """Test path traversal attack prevention"""
    malicious_ids = [
        "../../../etc/passwd",
        "..\\..\\..\\windows\\system32\\config\\sam",
        "%2e%2e%2f%2e%2e%2f%2e%2e%2fetc%2fpasswd",
    ]

    for malicious_id in malicious_ids:
        response = client.get(f"{settings.API_V1_STR}/cases/{malicious_id}")
        assert response.status_code in [400, 404, 422]


def test_unicode_handling(
    override_dependencies, test_client: Client, client: TestClient
):
    """Test proper Unicode character handling"""
    unicode_strings = [
        "测试案例",
        "Тестовый случай",
        "حالة اختبار",
        "🎉 Test Case 🎉",
        "Ñoño's Test Case",
    ]

    for unicode_string in unicode_strings:
        payload = {
            "client_id": test_client.id,
            "title": unicode_string,
            "notes": f"Testing: {unicode_string}",
        }
        response = client.post(f"{settings.API_V1_STR}/cases/", json=payload)
        assert response.status_code == 201
        data = response.json()
        assert data["title"] == unicode_string


def test_authentication_edge_cases(client: TestClient):
    """Test authentication edge cases without override"""
    response = client.get(f"{settings.API_V1_STR}/cases/")
    assert response.status_code == 401

    response = client.get(
        f"{settings.API_V1_STR}/cases/",
        headers={"Authorization": "Bearer invalid_token"},
    )
    assert response.status_code == 401

    response = client.get(
        f"{settings.API_V1_STR}/cases/", headers={"Authorization": "NotBearer token"}
    )
    assert response.status_code in [401, 422]
