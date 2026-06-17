import os
import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "http://127.0.0.1:8000").rstrip("/")


@pytest.fixture(scope="session")
def base_url():
    return BASE_URL


@pytest.fixture(scope="session")
def api():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


def _login(api, email, password):
    r = api.post(f"{BASE_URL}/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, f"login {email} failed: {r.status_code} {r.text}"
    return r.json()


@pytest.fixture(scope="session")
def max_session(api):
    return _login(api, "max@demo.app", "Demo@12345")


@pytest.fixture(scope="session")
def luna_session(api):
    return _login(api, "luna@demo.app", "Demo@12345")


@pytest.fixture(scope="session")
def sam_session(api):
    return _login(api, "sam@demo.app", "Demo@12345")


def auth_headers(token):
    return {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
