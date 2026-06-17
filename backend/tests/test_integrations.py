"""Tests for new integrations: Push tokens, Razorpay, Cloudinary, Agora.

These integrations use placeholder env keys except push tokens (pure DB).
Expectations:
- /api/notifications/register-token -> {ok: true}
- /api/notifications/unregister-token -> {ok: true}
- /api/agora/token -> 503 (placeholders)
- /api/cloudinary/sign -> 503 (placeholders)
- /api/payments/order non-existent plan -> 404
- /api/payments/order valid plan -> 503 (Razorpay placeholders)
- /api/trainer/plans as trainer (luna) -> 200
- /api/trainer/plans as non-trainer (max) -> 403
- GET /api/trainer/{id}/plans -> 200 list
"""
import time
from conftest import BASE_URL, auth_headers
import pytest


# --- Push token registration (backend-only DB ops) ---
class TestPushTokens:
    def test_register_token_ok(self, api, max_session):
        r = api.post(
            f"{BASE_URL}/api/notifications/register-token",
            json={"expo_push_token": "ExponentPushToken[TEST_max_token_abc123]"},
            headers=auth_headers(max_session["token"]),
        )
        assert r.status_code == 200, r.text
        assert r.json() == {"ok": True}

    def test_register_token_unauth(self, api):
        r = api.post(
            f"{BASE_URL}/api/notifications/register-token",
            json={"expo_push_token": "ExponentPushToken[xyz]"},
        )
        assert r.status_code == 401

    def test_register_idempotent(self, api, max_session):
        body = {"expo_push_token": "ExponentPushToken[TEST_max_token_abc123]"}
        h = auth_headers(max_session["token"])
        r1 = api.post(f"{BASE_URL}/api/notifications/register-token", json=body, headers=h)
        r2 = api.post(f"{BASE_URL}/api/notifications/register-token", json=body, headers=h)
        assert r1.status_code == 200 and r2.status_code == 200

    def test_unregister_token_ok(self, api, max_session):
        r = api.post(
            f"{BASE_URL}/api/notifications/unregister-token",
            json={"expo_push_token": "ExponentPushToken[TEST_max_token_abc123]"},
            headers=auth_headers(max_session["token"]),
        )
        assert r.status_code == 200, r.text
        assert r.json() == {"ok": True}


# --- Agora token (placeholders -> 503) ---
class TestAgora:
    def test_agora_token_503_placeholder(self, api, max_session):
        r = api.post(
            f"{BASE_URL}/api/agora/token",
            json={"channel": "test", "role": "host"},
            headers=auth_headers(max_session["token"]),
        )
        assert r.status_code == 503, r.text
        detail = r.json().get("detail", "")
        assert "Agora" in detail and "not configured" in detail.lower()

    def test_agora_token_unauth(self, api):
        r = api.post(
            f"{BASE_URL}/api/agora/token",
            json={"channel": "test", "role": "host"},
        )
        assert r.status_code == 401


# --- Cloudinary sign (placeholders -> 503) ---
class TestCloudinary:
    def test_cloudinary_sign_503_placeholder(self, api, max_session):
        r = api.post(
            f"{BASE_URL}/api/cloudinary/sign",
            json={"folder": "posts", "resource_type": "image"},
            headers=auth_headers(max_session["token"]),
        )
        assert r.status_code == 503, r.text
        detail = r.json().get("detail", "")
        assert "Cloudinary" in detail and "not configured" in detail.lower()

    def test_cloudinary_sign_unauth(self, api):
        r = api.post(f"{BASE_URL}/api/cloudinary/sign", json={"folder": "posts"})
        assert r.status_code == 401


# --- Trainer plans + Payments/order ---
class TestTrainerPlansAndOrders:
    def test_create_plan_as_trainer(self, api, luna_session):
        h = auth_headers(luna_session["token"])
        body = {
            "title": "TEST_luna_starter",
            "description": "TEST plan",
            "price_inr": 999,
            "period_days": 30,
        }
        r = api.post(f"{BASE_URL}/api/trainer/plans", json=body, headers=h)
        assert r.status_code == 200, r.text
        plan = r.json()
        assert plan["title"] == "TEST_luna_starter"
        assert plan["price_inr"] == 999
        assert plan["trainer_id"] == luna_session["user"]["user_id"]
        assert "plan_id" in plan
        # stash for later tests
        pytest.luna_plan_id = plan["plan_id"]
        pytest.luna_id = luna_session["user"]["user_id"]

    def test_create_plan_as_non_trainer_forbidden(self, api, max_session):
        h = auth_headers(max_session["token"])
        body = {"title": "TEST_max_plan", "price_inr": 100, "period_days": 30}
        r = api.post(f"{BASE_URL}/api/trainer/plans", json=body, headers=h)
        assert r.status_code == 403, r.text

    def test_list_trainer_plans(self, api, luna_session):
        luna_id = luna_session["user"]["user_id"]
        r = api.get(f"{BASE_URL}/api/trainer/{luna_id}/plans")
        assert r.status_code == 200, r.text
        plans = r.json()
        assert isinstance(plans, list)
        # our created plan should be present
        assert any(p.get("title") == "TEST_luna_starter" for p in plans)

    def test_payments_order_nonexistent_plan_404(self, api, max_session):
        r = api.post(
            f"{BASE_URL}/api/payments/order",
            json={"plan_id": "plan_does_not_exist_123"},
            headers=auth_headers(max_session["token"]),
        )
        assert r.status_code == 404, r.text
        assert "not found" in r.json().get("detail", "").lower()

    def test_payments_order_valid_plan_razorpay_503(self, api, max_session, luna_session):
        # Ensure plan exists (re-fetch by listing trainer plans)
        luna_id = luna_session["user"]["user_id"]
        plans = api.get(f"{BASE_URL}/api/trainer/{luna_id}/plans").json()
        assert plans, "Expected a trainer plan to exist"
        plan_id = plans[0]["plan_id"]
        r = api.post(
            f"{BASE_URL}/api/payments/order",
            json={"plan_id": plan_id},
            headers=auth_headers(max_session["token"]),
        )
        assert r.status_code == 503, r.text
        detail = r.json().get("detail", "")
        assert "Razorpay" in detail and "not configured" in detail.lower()


# --- Ensure push fan-out does not break stage flows when no real tokens exist ---
class TestPushFanoutNoOp:
    def test_stage_invite_still_works_without_real_tokens(self, api, max_session, sam_session):
        """Creating a stage invite should not fail even though recipient has no Expo token."""
        from datetime import datetime, timezone, timedelta
        scheduled = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()
        r = api.post(
            f"{BASE_URL}/api/stage/invite",
            json={
                "opponent_id": sam_session["user"]["user_id"],
                "scheduled_at": scheduled,
                "category": "Posing",
                "duration_min": 5,
            },
            headers=auth_headers(max_session["token"]),
        )
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "pending"

    def test_chat_send_still_works(self, api, max_session, luna_session):
        h_max = auth_headers(max_session["token"])
        r = api.post(
            f"{BASE_URL}/api/chats",
            json={"type": "dm", "participant_ids": [luna_session["user"]["user_id"]]},
            headers=h_max,
        )
        assert r.status_code == 200
        chat_id = r.json()["chat_id"]
        r2 = api.post(
            f"{BASE_URL}/api/chats/{chat_id}/messages",
            json={"text": "TEST_push_noop_msg"},
            headers=h_max,
        )
        assert r2.status_code == 200
