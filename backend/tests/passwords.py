"""Shared cached password hashing helper for backend tests."""

import functools

from app.core.security import get_password_hash


@functools.lru_cache(maxsize=64)
def cached_password_hash(password: str) -> str:
    """Return a cached bcrypt password hash for deterministic test fixtures."""
    return get_password_hash(password)
